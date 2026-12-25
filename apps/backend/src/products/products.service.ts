import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { Prisma, ProductStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CategoryMarginsService } from '../categories/category-margins.service';
import { readUploadedWorkbook } from '../common/bulk-csv';
import { ARCHIVED_VARIANT_PREFIX, LIVE_VARIANTS_WHERE, syncProductFromVariants } from './variant-sync';

const MAX_OPTIONS = 5;
const MAX_VALUES_PER_OPTION = 50;
const MAX_VARIANTS = 500;
const MAX_VARIANT_IMAGES = 10;

interface VariantPlan {
  options: { name: string; values: string[] }[];
  variants: {
    id?: string;
    options: Record<string, string>;
    optionsKey: string;
    sku: string;
    price: number;
    costPrice: number | null;
    inventoryQuantity: number;
    images: string[];
    isActive: boolean;
    position: number;
  }[];
}
import { fuzzyScore } from './fuzzy-search';
import * as fs from 'fs';
import * as path from 'path';
import * as https from 'https';
import * as http from 'http';
import sharp from 'sharp';

@Injectable()
export class ProductsService {
  constructor(private prisma: PrismaService, private margins: CategoryMarginsService) {}

  async findAll(filters?: any) {
    const where: any = {};
    if (filters?.status) {
      const statuses = filters.status.split(',').map((s: string) => s.trim());
      where.status = statuses.length === 1 ? statuses[0] : { in: statuses };
    } else {
      where.status = 'PUBLISHED';
    }

    // Forgiving search (case and one-letter typos ignored): rank matching products, then load them below.
    let searchRank: Map<string, number> | null = null;
    if (filters?.search) {
      searchRank = await this.fuzzyMatchIds(filters.search, { status: where.status });
      where.id = { in: [...searchRank.keys()] };
    }
    if (filters?.categoryId) {
      // A category shows its subcategories' products too.
      const ids = await this.categorySubtree(filters.categoryId);
      (where.AND ||= []).push({ OR: [{ categories: { some: { id: { in: ids } } } }, { categoryId: { in: ids } }] });
    }
    if (filters?.vendorId) where.vendorId = filters.vendorId;
    if (filters?.minPrice !== undefined || filters?.maxPrice !== undefined) {
      where.unitPrice = {};
      if (filters.minPrice !== undefined) where.unitPrice.gte = filters.minPrice;
      if (filters.maxPrice !== undefined) where.unitPrice.lte = filters.maxPrice;
    }
    if (filters?.inStock) where.inventoryQuantity = { gt: 0 };
    if (filters?.tags?.length) where.tags = { hasSome: filters.tags };

    // If specific IDs are requested, fetch only those (preserving order)
    if (filters?.ids?.length) {
      where.id = { in: filters.ids };
      const products = await this.prisma.product.findMany({
        where,
        include: {
          category: { select: { id: true, name: true, handle: true } },
        categories: { select: { id: true, name: true, handle: true } },
          tierPrices: { orderBy: { minQty: 'asc' } },
          _count: { select: { reviews: true } },
        },
      });
      // Preserve the requested order
      const orderMap = new Map<string, number>(filters.ids.map((id: string, i: number) => [id, i]));
      return products.sort((a: any, b: any) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0));
    }

    // "Best selling": most units sold first (cancelled/refunded orders don't count). Products
    // with no sales yet are appended by rating, so a brand-new store still gets a sensible list.
    if (filters?.sort === 'bestselling') {
      const take = filters?.limit || 100;
      const include = {
        category: { select: { id: true, name: true, handle: true } },
        categories: { select: { id: true, name: true, handle: true } },
        tierPrices: { orderBy: { minQty: 'asc' as const } },
        _count: { select: { reviews: true } },
      };
      const sales = await this.prisma.orderItem.groupBy({
        by: ['productId'],
        where: { product: where, order: { status: { notIn: ['CANCELLED', 'REFUNDED'] } } },
        _sum: { quantity: true },
        orderBy: { _sum: { quantity: 'desc' } },
        take,
      });
      const soldIds = sales.map((s) => s.productId);
      const sold = soldIds.length
        ? await this.prisma.product.findMany({ where: { ...where, id: { in: soldIds } }, include })
        : [];
      const rank = new Map<string, number>(soldIds.map((id, i) => [id, i]));
      sold.sort((a: any, b: any) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
      if (sold.length >= take) return sold.slice(0, take);
      const rest = await this.prisma.product.findMany({
        where: { ...where, id: { notIn: soldIds } },
        include,
        orderBy: [{ rating: 'desc' }, { createdAt: 'desc' }],
        take: take - sold.length,
      });
      return [...sold, ...rest];
    }

    // Sort order
    let orderBy: any = { createdAt: 'desc' };
    if (filters?.sort === 'popularity') orderBy = { rating: 'desc' };
    else if (filters?.sort === 'newest') orderBy = { createdAt: 'desc' };
    else if (filters?.sort === 'price_asc') orderBy = { unitPrice: 'asc' };
    else if (filters?.sort === 'price_desc') orderBy = { unitPrice: 'desc' };

    const take = filters?.limit || 100;
    const listInclude = {
      category: { select: { id: true, name: true, handle: true } },
      categories: { select: { id: true, name: true, handle: true } },
      tierPrices: { orderBy: { minQty: 'asc' as const } },
      _count: { select: { reviews: true } },
    };

    // A search without a chosen sort lists the best matches first.
    if (searchRank && !filters?.sort) {
      const rows = await this.prisma.product.findMany({ where, include: listInclude });
      return rows.sort((a, b) => (searchRank!.get(b.id) ?? 0) - (searchRank!.get(a.id) ?? 0)).slice(0, take);
    }

    return this.prisma.product.findMany({
      where,
      include: listInclude,
      orderBy,
      take,
    });
  }

  /**
   * Products matching the search text, with a score (higher is better). Title, SKU, company, tags and
   * category names are matched forgivingly (see fuzzy-search.ts); the description by plain text.
   */
  async fuzzyMatchIds(search: string, where: any = {}): Promise<Map<string, number>> {
    const q = String(search || '').trim();
    const rank = new Map<string, number>();
    if (!q) return rank;
    const [rows, inDescription] = await Promise.all([
      this.prisma.product.findMany({
        where,
        select: { id: true, title: true, sku: true, companyName: true, tags: true, category: { select: { name: true } }, categories: { select: { name: true } } },
      }),
      this.prisma.product.findMany({ where: { ...where, description: { contains: q, mode: 'insensitive' } }, select: { id: true } }),
    ]);
    for (const r of rows) {
      const score = fuzzyScore(q, [r.title, r.sku, r.companyName, ...(r.tags || []), r.category?.name, ...r.categories.map((c) => c.name)]);
      // The title counts double, so a product named for the search ranks above one that only shares a category.
      if (score > 0) rank.set(r.id, score + fuzzyScore(q, [r.title]));
    }
    for (const r of inDescription) if (!rank.has(r.id)) rank.set(r.id, 0.5);
    return rank;
  }

  /** Up to `limit` published products for the search box's suggestions, best match first. */
  async suggest(search: string, limit = 8) {
    const rank = await this.fuzzyMatchIds(search, { status: 'PUBLISHED' });
    if (rank.size === 0) return [];
    const ids = [...rank.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id]) => id);
    const rows = await this.prisma.product.findMany({
      where: { id: { in: ids } },
      select: { id: true, title: true, handle: true, thumbnail: true, images: true, companyName: true, inventoryQuantity: true, category: { select: { name: true } } },
    });
    const order = new Map(ids.map((id, i) => [id, i]));
    return rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)).map((r) => ({
      id: r.id, title: r.title, handle: r.handle, thumbnail: r.thumbnail || r.images?.[0] || null,
      companyName: r.companyName, category: r.category?.name || null, inStock: r.inventoryQuantity > 0,
    }));
  }

  /** The category id plus every subcategory id under it. */
  private async categorySubtree(rootId: string) {
    const cats = await this.prisma.category.findMany({ select: { id: true, parentId: true } });
    const kids = new Map<string, string[]>();
    for (const c of cats) if (c.parentId) kids.set(c.parentId, [...(kids.get(c.parentId) || []), c.id]);
    const out: string[] = [];
    const stack = [rootId];
    while (stack.length) {
      const id = stack.pop()!;
      if (out.includes(id)) continue;
      out.push(id);
      stack.push(...(kids.get(id) || []));
    }
    return out;
  }

  async findByHandle(handle: string) {
    const product = await this.prisma.product.findUnique({
      where: { handle },
      include: {
        category: { select: { id: true, name: true, handle: true } },
        categories: { select: { id: true, name: true, handle: true } },
        tierPrices: { orderBy: { minQty: 'asc' } },
        variants: { where: LIVE_VARIANTS_WHERE, orderBy: { position: 'asc' } },
        reviews: {
          where: { isVerified: true },
          orderBy: { createdAt: 'desc' },
          take: 10,
          include: { user: { select: { firstName: true, lastName: true } } },
        },
      },
    });
    if (!product) throw new NotFoundException('Product not found');
    // The storefront shows what can still be bought: stock on hand minus what open orders have already reserved
    // (variants keep their raw numbers; the variant picker subtracts the reservation itself).
    return {
      ...product,
      inventoryQuantity: Math.max(0, product.inventoryQuantity - product.reservedQuantity),
    };
  }

  async findById(id: string) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: {
        category: true,
        categories: { select: { id: true, name: true, handle: true } },
        tierPrices: true,
        variants: { where: LIVE_VARIANTS_WHERE, orderBy: { position: 'asc' } },
      },
    });
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  /**
   * Turns the admin's `categoryIds` list (or a legacy single `categoryId`) into the relation data:
   * the first id is the primary category, and every id is linked in the many-to-many list.
   */
  private withCategories(data: any, isUpdate: boolean) {
    const { categoryIds, ...rest } = data;
    let ids: string[] | undefined;
    if (Array.isArray(categoryIds)) ids = [...new Set<string>(categoryIds.filter(Boolean))];
    else if (rest.categoryId !== undefined) ids = rest.categoryId ? [rest.categoryId] : [];
    if (ids === undefined) return rest;
    const refs = ids.map((id) => ({ id }));
    return { ...rest, categoryId: ids[0] ?? null, categories: isUpdate ? { set: refs } : { connect: refs } };
  }

  private readonly writeInclude = {
    category: true,
    categories: { select: { id: true, name: true, handle: true } },
    tierPrices: true,
    variants: { where: LIVE_VARIANTS_WHERE, orderBy: { position: 'asc' as const } },
  };

  /** Rejects values that can never be right for a product (negative price/stock, MOQ < 1, a handle that isn't URL-safe). */
  private assertProductInput(d: any, isUpdate: boolean) {
    const bad = (m: string) => { throw new BadRequestException(m); };
    const num = (v: any) => (v === '' || v === null || v === undefined ? undefined : Number(v));
    const price = num(d.unitPrice);
    if (price !== undefined && (!Number.isFinite(price) || price < 0 || price >= 1e10)) bad('Price must be 0 or more.');
    const cost = num(d.costPrice);
    if (cost !== undefined && (!Number.isFinite(cost) || cost < 0 || cost >= 1e10)) bad('Cost price must be 0 or more.');
    const cmp = num(d.compareAtPrice);
    if (cmp !== undefined && (!Number.isFinite(cmp) || cmp < 0 || cmp >= 1e10)) bad('Compare-at price must be 0 or more.');
    const stock = num(d.inventoryQuantity);
    if (stock !== undefined && (!Number.isInteger(stock) || stock < 0 || stock > 1e9)) bad('Stock must be a whole number of 0 or more.');
    const moq = num(d.moq);
    if (moq !== undefined && (!Number.isInteger(moq) || moq < 1 || moq > 1e7)) bad('Minimum order quantity must be a whole number of 1 or more.');
    if (d.handle !== undefined && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(d.handle))) bad('Handle may only contain lowercase letters, numbers and single hyphens.');
    if (!isUpdate && (!d.title || !String(d.title).trim())) bad('Product title is required.');
    if (d.title !== undefined && String(d.title).length > 300) bad('Product title is too long (max 300 characters).');
  }

  async create(data: any) {
    this.assertProductInput(data, false);
    const { tierPrices, hasVariants, variantOptions, variants, ...rest } = this.withCategories(data, false);
    const plan = hasVariants ? await this.validateVariants(undefined, variantOptions, variants) : null;
    const created = await this.prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          ...rest,
          hasVariants: !!plan,
          variantOptions: plan ? plan.options : Prisma.JsonNull,
          tierPrices: tierPrices ? { create: tierPrices } : undefined,
        },
      });
      if (plan) await this.applyVariants(tx, product.id, plan);
      return tx.product.findUnique({ where: { id: product.id }, include: this.writeInclude });
    });
    // A new product follows its category's margins straight away.
    if (created && created.categoryId) {
      const r = await this.margins.repriceProducts([created.id]);
      if (r.repriced) return this.prisma.product.findUnique({ where: { id: created.id }, include: this.writeInclude });
    }
    return created;
  }

  async update(id: string, data: any) {
    this.assertProductInput(data, true);
    const { tierPrices, hasVariants, variantOptions, variants, ...rest } = this.withCategories(data, true);
    // hasVariants left out (e.g. a status-only update) means: leave the variants as they are.
    const plan = hasVariants === true ? await this.validateVariants(id, variantOptions, variants) : null;
    const before = await this.prisma.product.findUnique({
      where: { id },
      select: { costPrice: true, categoryId: true, unitPrice: true, hasVariants: true, variants: { select: { id: true, costPrice: true, price: true } } },
    });
    const updated = await this.prisma.$transaction(async (tx) => {
      if (tierPrices) await tx.tierPrice.deleteMany({ where: { productId: id } });
      const variantData =
        hasVariants === true ? { hasVariants: true, variantOptions: plan!.options }
        : hasVariants === false ? { hasVariants: false, variantOptions: Prisma.JsonNull }
        : {};
      await tx.product.update({
        where: { id },
        data: {
          ...rest,
          ...variantData,
          tierPrices: tierPrices ? { create: tierPrices } : undefined,
        },
      });
      if (plan) await this.applyVariants(tx, id, plan);
      else if (hasVariants === false) await this.applyVariants(tx, id, { options: [], variants: [] }, false);
      return tx.product.findUnique({ where: { id }, include: this.writeInclude });
    });
    // A selling price the admin changed here is their own: margin changes ask before replacing it.
    if (before && updated) {
      const n = (v: any) => (v === null || v === undefined ? null : Number(v));
      if (!(updated as any).hasVariants && rest.unitPrice !== undefined && n(before.unitPrice) !== n(updated.unitPrice)) {
        await this.prisma.product.update({ where: { id }, data: { priceManual: true } });
      }
      const oldPrices = new Map(before.variants.map((v) => [v.id, n(v.price)]));
      const typed = ((updated as any).variants || []).filter((v: any) => oldPrices.has(v.id) && oldPrices.get(v.id) !== n(v.price)).map((v: any) => v.id);
      if (typed.length) await this.prisma.productVariant.updateMany({ where: { id: { in: typed } }, data: { priceManual: true } });
    }
    // Cost price or main category changed: the product follows its category margins again. Prices typed
    // by hand are kept and returned as marginKept, so the form can ask whether to replace them.
    if (before && updated && this.costOrCategoryChanged(before, updated)) {
      const r = await this.margins.repriceProducts([id]);
      const fresh = r.repriced ? await this.prisma.product.findUnique({ where: { id }, include: this.writeInclude }) : updated;
      return { ...fresh, marginKept: r.kept };
    }
    return updated;
  }

  private costOrCategoryChanged(
    before: { costPrice: any; categoryId: string | null; variants: { id: string; costPrice: any }[] },
    after: { costPrice: any; categoryId: string | null; variants?: { id: string; costPrice: any }[] },
  ) {
    const n = (v: any) => (v === null || v === undefined ? null : Number(v));
    if (n(before.costPrice) !== n(after.costPrice) || before.categoryId !== after.categoryId) return true;
    const old = new Map(before.variants.map((v) => [v.id, n(v.costPrice)]));
    return (after.variants || []).some((v) => !old.has(v.id) || old.get(v.id) !== n(v.costPrice));
  }

  /**
   * Validates the admin's option list and variant rows and normalises them. Rejects missing or
   * duplicate option names/values, variants whose options don't match the option list, duplicate
   * combinations, duplicate SKUs (within the product, against other products' variants and against
   * product SKUs), and bad prices / stock.
   */
  private async validateVariants(productId: string | undefined, rawOptions: any, rawVariants: any): Promise<VariantPlan> {
    const bad = (msg: string): never => { throw new BadRequestException(msg); };
    if (!Array.isArray(rawOptions) || rawOptions.length === 0) bad('Add at least one variant option (e.g. Color)');
    if (rawOptions.length > MAX_OPTIONS) bad(`A product can have at most ${MAX_OPTIONS} variant options`);

    const options: VariantPlan['options'] = [];
    const seenNames = new Set<string>();
    for (const o of rawOptions) {
      const name = typeof o?.name === 'string' ? o.name.trim() : '';
      if (!name) bad('Every variant option needs a name');
      if (name.length > 50) bad(`Option name "${name}" is too long`);
      if (seenNames.has(name.toLowerCase())) bad(`Option "${name}" is listed twice`);
      seenNames.add(name.toLowerCase());
      if (!Array.isArray(o.values) || o.values.length === 0) bad(`Add at least one value for "${name}"`);
      if (o.values.length > MAX_VALUES_PER_OPTION) bad(`"${name}" can have at most ${MAX_VALUES_PER_OPTION} values`);
      const values: string[] = [];
      const seenValues = new Set<string>();
      for (const v of o.values) {
        const value = typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
        if (!value) bad(`"${name}" has an empty value`);
        if (value.length > 50) bad(`Value "${value}" is too long`);
        if (seenValues.has(value.toLowerCase())) bad(`"${name}" has the value "${value}" twice`);
        seenValues.add(value.toLowerCase());
        values.push(value);
      }
      options.push({ name, values });
    }

    if (!Array.isArray(rawVariants) || rawVariants.length === 0) bad('Add at least one variant');
    if (rawVariants.length > MAX_VARIANTS) bad(`A product can have at most ${MAX_VARIANTS} variants`);

    const existing = productId
      ? await this.prisma.productVariant.findMany({ where: { productId }, select: { id: true } })
      : [];
    const ownIds = new Set(existing.map((v) => v.id));

    const variants: VariantPlan['variants'] = [];
    const seenKeys = new Set<string>();
    const seenSkus = new Set<string>();
    const seenIds = new Set<string>();
    rawVariants.forEach((v: any, index: number) => {
      const given = v?.options && typeof v.options === 'object' ? v.options : null;
      if (!given) bad(`Variant ${index + 1} has no option values`);
      const givenKeys = Object.keys(given);
      const normalised: Record<string, string> = {};
      for (const opt of options) {
        const key = givenKeys.find((k) => k.trim().toLowerCase() === opt.name.toLowerCase());
        const raw = key !== undefined ? String(given[key] ?? '').trim() : '';
        const value = opt.values.find((x) => x.toLowerCase() === raw.toLowerCase());
        if (!value) bad(`Variant ${index + 1}: choose a valid ${opt.name}`);
        normalised[opt.name] = value!;
      }
      if (givenKeys.length !== options.length) bad(`Variant ${index + 1} has options that are not in the option list`);
      const label = options.map((o) => normalised[o.name]).join(' / ');
      const optionsKey = options.map((o) => `${o.name.toLowerCase()}=${normalised[o.name].toLowerCase()}`).join('|');
      if (seenKeys.has(optionsKey)) bad(`The combination "${label}" is listed twice`);
      seenKeys.add(optionsKey);

      const sku = typeof v.sku === 'string' ? v.sku.trim() : '';
      if (!sku) bad(`Variant "${label}" needs a SKU`);
      if (sku.length > 100) bad(`SKU "${sku}" is too long`);
      if (seenSkus.has(sku.toLowerCase())) bad(`SKU "${sku}" is used by more than one variant`);
      seenSkus.add(sku.toLowerCase());

      const price = Number(v.price);
      if (v.price === '' || v.price === null || v.price === undefined || !Number.isFinite(price) || price < 0) bad(`Variant "${label}" needs a valid price`);
      // Own cost price; blank = use the product's cost price.
      const costPrice = v.costPrice === '' || v.costPrice === null || v.costPrice === undefined ? null : Number(v.costPrice);
      if (costPrice !== null && (!Number.isFinite(costPrice) || costPrice < 0)) bad(`Variant "${label}" has an invalid cost price`);
      const stock = Number(v.inventoryQuantity);
      if (v.inventoryQuantity === '' || !Number.isInteger(stock) || stock < 0) bad(`Variant "${label}" needs a whole-number stock of 0 or more`);

      let id: string | undefined;
      if (v.id) {
        if (!ownIds.has(v.id)) bad(`Variant "${label}" does not belong to this product`);
        if (seenIds.has(v.id)) bad(`Variant "${label}" is listed twice`);
        seenIds.add(v.id);
        id = v.id;
      }
      // A variant's own gallery. `image` (a single URL) from older clients is read as a one-image gallery.
      const rawImages: unknown[] = Array.isArray(v.images) ? v.images : typeof v.image === 'string' && v.image.trim() ? [v.image] : [];
      if (rawImages.length > MAX_VARIANT_IMAGES) bad(`Variant "${label}" can have at most ${MAX_VARIANT_IMAGES} images`);
      const images = [...new Set(rawImages.map((u) => (typeof u === 'string' ? u.trim() : '')).filter(Boolean))];
      if (images.some((u) => u.length > 1000)) bad(`Variant "${label}" has an image address that is too long`);
      variants.push({
        id,
        options: normalised,
        optionsKey,
        sku,
        price: Math.round(price * 100) / 100,
        costPrice: costPrice === null ? null : Math.round(costPrice * 100) / 100,
        inventoryQuantity: stock,
        images,
        isActive: v.isActive !== false,
        position: index,
      });
    });

    const skus = variants.map((v) => v.sku);
    const skuMatch = skus.map((sku) => ({ sku: { equals: sku, mode: 'insensitive' as const } }));
    const takenByVariant = await this.prisma.productVariant.findFirst({
      where: { OR: skuMatch, ...(productId ? { productId: { not: productId } } : {}) },
      select: { sku: true },
    });
    if (takenByVariant) bad(`SKU "${takenByVariant.sku}" is already used by another product's variant`);
    const takenByProduct = await this.prisma.product.findFirst({
      where: { OR: skuMatch },
      select: { sku: true, title: true },
    });
    if (takenByProduct) bad(`SKU "${takenByProduct.sku}" is already the SKU of product "${takenByProduct.title}"`);

    return { options, variants };
  }

  /**
   * Writes the validated variants. Variants that are no longer listed are deleted, unless an order
   * references them: those are archived (hidden, inactive) so order history keeps its link.
   */
  private async applyVariants(tx: Prisma.TransactionClient, productId: string, plan: VariantPlan, sync = true) {
    const existing = await tx.productVariant.findMany({
      where: { productId },
      select: { id: true, sku: true, optionsKey: true, _count: { select: { orderItems: true } } },
    });
    const keep = new Set(plan.variants.filter((v) => v.id).map((v) => v.id!));

    for (const v of existing) {
      if (keep.has(v.id) || v.optionsKey.startsWith(ARCHIVED_VARIANT_PREFIX)) continue;
      if (v._count.orderItems > 0) {
        await tx.productVariant.update({
          where: { id: v.id },
          data: {
            isActive: false,
            optionsKey: `${ARCHIVED_VARIANT_PREFIX}${v.id}`,
            // Frees the SKU for reuse; orders keep the original SKU in their own snapshot.
            sku: `${v.sku}~archived-${v.id.slice(0, 8)}`,
          },
        });
      } else {
        await tx.productVariant.delete({ where: { id: v.id } });
      }
    }

    // Two kept variants may swap SKUs or combinations; park them on temporary keys first so the
    // unique constraints never see a transient clash.
    for (const id of keep) {
      await tx.productVariant.update({ where: { id }, data: { sku: `__tmp__${id}`, optionsKey: `__tmp__${id}` } });
    }

    for (const v of plan.variants) {
      const data = {
        options: v.options,
        optionsKey: v.optionsKey,
        sku: v.sku,
        price: v.price,
        costPrice: v.costPrice,
        inventoryQuantity: v.inventoryQuantity,
        images: v.images,
        image: v.images[0] ?? null,
        isActive: v.isActive,
        position: v.position,
      };
      if (v.id) await tx.productVariant.update({ where: { id: v.id }, data });
      else await tx.productVariant.create({ data: { ...data, productId } });
    }

    if (sync && plan.variants.length > 0) await syncProductFromVariants(tx, productId);
  }

  async remove(id: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.cartItem.deleteMany({ where: { productId: id } });
      await tx.orderItem.deleteMany({ where: { productId: id } });
      await tx.review.deleteMany({ where: { productId: id } });
      await tx.rfqItem.deleteMany({ where: { productId: id } });
      await tx.stockAdjustment.deleteMany({ where: { productId: id } });
      await tx.inventoryLog.deleteMany({ where: { productId: id } });
      await tx.contractPrice.deleteMany({ where: { productId: id } });
      await tx.seasonalDiscount.deleteMany({ where: { productId: id } });
      await tx.tierPrice.deleteMany({ where: { productId: id } });
      return tx.product.delete({ where: { id } });
    });
  }

  async addImages(id: string, urls: string[], replacedSourceUrls: string[] = []) {
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) throw new NotFoundException('Product not found');
    const existing = (product.images as string[]) || [];
    // A failed import may temporarily retain an external image URL. Once that
    // image is successfully re-hosted, replace (rather than duplicate) it.
    const retained = existing.filter((url) => !replacedSourceUrls.includes(url));
    const updated = [...new Set([...retained, ...urls])];
    const data: any = { images: updated };
    if (!product.thumbnail && updated.length > 0) {
      data.thumbnail = updated[0];
    }
    return this.prisma.product.update({
      where: { id },
      data,
      include: this.writeInclude,
    });
  }

  private async downloadImageToDisk(url: string, redirectsLeft = 5): Promise<string | null> {
    return new Promise((resolve) => {
      const client = url.startsWith('https') ? https : http;
      const timeout = 10000;
      let chunks: Buffer[] = [];
      let totalSize = 0;
      const MAX_SIZE = 5 * 1024 * 1024; // 5MB

      // Many image hosts/CDNs reject requests with no User-Agent (or Node's
      // default one) with a 403, which otherwise silently drops the image.
      const headers = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'image/*,*/*;q=0.8',
      };

      const req = client.get(url, { timeout, headers }, (res) => {
        // Follow redirects (resolving relative Location headers against the current URL)
        if (res.statusCode === 301 || res.statusCode === 302 || res.statusCode === 303 || res.statusCode === 307 || res.statusCode === 308) {
          const location = res.headers.location;
          res.resume();
          if (location && redirectsLeft > 0) {
            try {
              const redirectUrl = new URL(location, url).toString();
              this.downloadImageToDisk(redirectUrl, redirectsLeft - 1).then(resolve);
            } catch {
              resolve(null);
            }
            return;
          }
          resolve(null);
          return;
        }
        if (res.statusCode !== 200) { res.resume(); resolve(null); return; }
        // Many real-world hosts mis-set or omit Content-Type for image files (most
        // commonly newer formats like .avif on servers whose MIME map predates them —
        // e.g. serving genuine image bytes as "text/plain"). Content-Type alone is
        // therefore not trustworthy; we only use it here to reject the one case it's
        // reliable for — an actual HTML page (a soft-404/error page, or a redirect
        // target that isn't really an image). Everything else is let through to the
        // byte-signature check below, which verifies the real file content.
        const contentType = (res.headers['content-type'] || '').toLowerCase();
        const looksLikeImageExt = /\.(jpe?g|png|gif|webp|avif|bmp|svg)(\?|#|$)/i.test(url);
        if (contentType.startsWith('text/html') || (!contentType.startsWith('image/') && !looksLikeImageExt)) {
          res.resume();
          resolve(null);
          return;
        }

        res.on('data', (chunk: Buffer) => {
          totalSize += chunk.length;
          if (totalSize > MAX_SIZE) { req.destroy(); resolve(null); return; }
          chunks.push(chunk);
        });
        res.on('end', async () => {
          const buffer = Buffer.concat(chunks);
          // Authoritative check: does the downloaded content actually start with a
          // known image file signature? This catches soft-404 pages and other
          // non-image responses that slipped past the Content-Type check above.
          if (!this.looksLikeImageBytes(buffer)) { resolve(null); return; }
          const dir = path.join(process.cwd(), 'uploads', 'products');
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
          const base = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
          try {
            const filename = `${base}.webp`;
            // Resize and convert to WebP
            await sharp(buffer)
              .resize(1200, null, { withoutEnlargement: true, fit: 'inside' })
              .webp({ quality: 80 })
              .toFile(path.join(dir, filename));
            resolve(`/uploads/products/${filename}`);
          } catch {
            // Fallback: if sharp can't process this image, save the downloaded bytes
            // as-is instead of dropping the image — mirrors the fallback already used
            // for locally-uploaded bulk-import files and the manual single-upload path.
            try {
              const extMatch = /\.(jpe?g|png|gif|webp|avif|bmp|svg)(?:\?|#|$)/i.exec(url);
              const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
              const filename = `${base}.${ext}`;
              fs.writeFileSync(path.join(dir, filename), buffer);
              resolve(`/uploads/products/${filename}`);
            } catch {
              resolve(null);
            }
          }
        });
        res.on('error', () => resolve(null));
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
    });
  }

  /**
   * Resolves a category by name (case-insensitive, trimmed), creating it if it
   * doesn't exist yet. `cache` and `createdNames` are shared across rows in a
   * single import so the same new category name is only created once.
   */
  private async resolveCategoryIdByName(
    rawName: string,
    cache: Map<string, string>,
    createdNames: string[],
  ): Promise<string> {
    const name = rawName.trim();
    const key = name.toLowerCase();
    const cached = cache.get(key);
    if (cached) return cached;

    let category = await this.prisma.category.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
    });

    if (!category) {
      const baseHandle = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'category';
      let handle = baseHandle;
      let suffix = 1;
      while (await this.prisma.category.findUnique({ where: { handle } })) {
        handle = `${baseHandle}-${suffix++}`;
      }
      category = await this.prisma.category.create({ data: { name, handle } });
      createdNames.push(category.name);
    }

    cache.set(key, category.id);
    return category.id;
  }

  // Collapses a header string down to just its letters/digits (lowercased) so that
  // casing, spacing, underscores, hyphens, and other punctuation differences between
  // a user's own Excel export and our expected column names ("Unit Price" vs
  // "unitPrice" vs "unit_price" vs " UNITPRICE ") all resolve to the same key.
  private normalizeHeaderKey(key: string): string {
    return key.toString().trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  // Re-keys a parsed Excel row by normalized header name, so callers can look a
  // value up by any casing/spacing variant of a column name without needing an
  // ever-growing list of exact `row.foo || row.Foo || row['Foo Bar']` fallbacks.
  private normalizeRowKeys(row: Record<string, any>): Record<string, any> {
    const normalized: Record<string, any> = {};
    for (const [key, value] of Object.entries(row)) {
      normalized[this.normalizeHeaderKey(key)] = value;
    }
    return normalized;
  }

  // Looks up the first non-empty value among candidate column names (any of which
  // may use different casing/spacing) in an already-normalized row.
  private getField(normalizedRow: Record<string, any>, ...candidates: string[]): string {
    for (const candidate of candidates) {
      const value = normalizedRow[this.normalizeHeaderKey(candidate)];
      if (value !== undefined && value !== null && String(value).trim() !== '') {
        return String(value).trim();
      }
    }
    return '';
  }

  // Real-world Excel exports often store prices/quantities as text with currency
  // symbols and thousands separators ("₹1,299.00", "Rs. 499") rather than plain
  // numbers. `parseFloat` gives up at the first non-numeric character, so "₹499"
  // becomes NaN (wrongly read as "missing") and "1,299" becomes 1 (silently
  // wrong). Rather than stripping non-numeric characters (which would misread the
  // "." in an abbreviation like "Rs." as a decimal point — "Rs. 899" -> "0.899"),
  // this extracts the first proper number-shaped substring after removing
  // thousands-separator commas, so stray currency text around it is ignored.
  private parseNumericField(raw: string): number {
    if (!raw) return NaN;
    const match = raw.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
    return match ? parseFloat(match[0]) : NaN;
  }

  private normalizeImportIdentity(value: string): string {
    return value.trim().toLocaleLowerCase();
  }

  // Sniffs the actual downloaded bytes for a known image file signature, rather
  // than trusting the HTTP Content-Type header (which real-world hosts frequently
  // get wrong — e.g. serving genuine .avif files as "text/plain" when the server's
  // MIME map doesn't know that extension). This is the authoritative check for
  // "is this actually image data", independent of what the server claimed.
  private looksLikeImageBytes(buffer: Buffer): boolean {
    if (buffer.length < 12) return false;
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true; // JPEG
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return true; // PNG
    if (buffer.subarray(0, 3).toString('ascii') === 'GIF') return true; // GIF
    if (buffer[0] === 0x42 && buffer[1] === 0x4d) return true; // BMP
    if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return true; // WEBP
    if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') return true; // AVIF/HEIC/ISO-BMFF family
    const head = buffer.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
    if (head.startsWith('<svg') || head.startsWith('<?xml')) return true; // SVG
    return false;
  }

  /** Reject reports such as customer exports before any rows can be imported as products. */
  private assertProductImportHeaders(rows: Record<string, any>[]): void {
    const headers = new Set(
      Object.keys(rows[0] || {}).map((header) => this.normalizeHeaderKey(header)),
    );
    const productSpecificHeaders = [
      'sku', 'skucode', 'itemcode', 'productcode', 'regularprice', 'saleprice',
      'unitprice', 'sellingprice', 'description', 'shortdescription', 'images',
      'categories', 'stock', 'instock', 'parent', 'type',
    ];

    if (!productSpecificHeaders.some((header) => headers.has(header))) {
      throw new BadRequestException(
        'This file does not contain product columns (such as SKU, price, description, stock, category, or images). It appears to be a non-product report and was not imported.',
      );
    }
  }

  /** Converts WooCommerce HTML and escaped markup into readable plain text. */
  private cleanProductDescription(fullDescription: string, shortDescription: string): string {
    const clean = (value: string) => {
      if (!value) return '';
      const withBreaks = value
        .replace(/\\r\\n|\\n|\\r/g, '\n')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<\s*br\s*\/?>/gi, '\n')
        .replace(/<\/?(?:p|div|section|article|header|footer|h[1-6])\b[^>]*>/gi, '\n')
        .replace(/<\s*li\b[^>]*>/gi, '\n• ')
        .replace(/<\s*\/\s*li\s*>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;|&#34;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&#(x[\da-f]+|\d+);/gi, (_, code) => String.fromCodePoint(
          code.toLowerCase().startsWith('x') ? parseInt(code.slice(1), 16) : parseInt(code, 10),
        ));

      return withBreaks
        .split('\n')
        .map((line) => line.replace(/[ \t]+/g, ' ').trim())
        .filter(Boolean)
        .join('\n\n');
    };

    const full = clean(fullDescription);
    const short = clean(shortDescription);
    if (!full) return short;
    if (!short || full.toLowerCase().includes(short.toLowerCase())) return full;
    return `${short}\n\n${full}`;
  }

  private descriptionNeedsCleaning(description: string): boolean {
    return /<[^>]+>|\\r\\n|\\n|\\r|&(?:nbsp|amp|quot|lt|gt|#\d+|#x[\da-f]+);/i.test(description);
  }

  // ---- Role pricing columns ("Min Quantity - <Role>" / "Wholesale Price - <Role>") ----

  /** Roles that can have role-based prices — the same buyer-side roles the Role Pricing module lists. */
  private async loadRolePricingRoles(): Promise<{ id: string; name: string; label: string }[]> {
    const roles = await this.prisma.role.findMany({ orderBy: { name: 'asc' } });
    return roles
      .filter((role) => role.name.toUpperCase() !== 'ADMIN')
      .map((role) => ({ id: role.id, name: role.name, label: role.label }));
  }

  /** Header cells that look like role pricing columns but match no role, so a typo is not silently dropped. */
  private findUnmatchedRolePriceHeaders(
    rawHeaders: string[],
    roles: { name: string; label: string }[],
  ): string[] {
    const known = new Set<string>();
    for (const role of roles) {
      for (const prefix of ['Min Quantity', 'Wholesale Price']) {
        known.add(this.normalizeHeaderKey(`${prefix} ${role.label}`));
        known.add(this.normalizeHeaderKey(`${prefix} ${role.name}`));
      }
    }
    return rawHeaders.filter((header) => {
      const key = this.normalizeHeaderKey(header);
      const isRoleColumn =
        (key.startsWith('minquantity') && key.length > 'minquantity'.length) ||
        (key.startsWith('wholesaleprice') && key.length > 'wholesaleprice'.length);
      return isRoleColumn && !known.has(key);
    });
  }

  /**
   * Saves the role price tiers found in one import row. A role is only touched when both its
   * minimum quantity and price cells are filled; that role's tiers for this product are then
   * replaced by the single tier from the sheet (so re-uploading with a different minimum
   * quantity cannot leave a stale tier behind). Returns how many role prices were saved.
   */
  private async applyRolePricesFromRow(
    productId: string,
    normalizedRow: Record<string, any>,
    roles: { id: string; name: string; label: string }[],
    rowNumber: number,
    warnings: string[],
  ): Promise<number> {
    let saved = 0;
    for (const role of roles) {
      const qtyStr = this.getField(normalizedRow, `Min Quantity ${role.label}`, `Min Quantity ${role.name}`);
      const priceStr = this.getField(normalizedRow, `Wholesale Price ${role.label}`, `Wholesale Price ${role.name}`);
      if (!qtyStr && !priceStr) continue;

      if (!qtyStr || !priceStr) {
        warnings.push(
          `Row ${rowNumber}: ${role.label} needs both Min Quantity and Wholesale Price — role price not saved`,
        );
        continue;
      }
      const minQty = this.parseNumericField(qtyStr);
      const price = this.parseNumericField(priceStr);
      if (!Number.isInteger(minQty) || minQty < 1) {
        warnings.push(`Row ${rowNumber}: ${role.label} Min Quantity "${qtyStr}" must be a whole number of at least 1 — role price not saved`);
        continue;
      }
      if (!Number.isFinite(price) || price <= 0) {
        warnings.push(`Row ${rowNumber}: ${role.label} Wholesale Price "${priceStr}" must be a number greater than 0 — role price not saved`);
        continue;
      }

      await this.prisma.$transaction([
        this.prisma.rolePrice.deleteMany({ where: { productId, roleId: role.id } }),
        this.prisma.rolePrice.create({
          data: { productId, roleId: role.id, price, minQty, isActive: true },
        }),
      ]);
      saved++;
    }
    return saved;
  }

  async bulkUploadFromExcel(
    buffer: Buffer,
    imageFiles: Express.Multer.File[] = [],
    imageMapping: Record<string, string> = {},
  ) {
    const XLSX = await import('xlsx');
    const workbook = readUploadedWorkbook(XLSX, buffer);
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const rows: any[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });

    if (rows.length === 0) {
      throw new BadRequestException('Excel file is empty or has no data rows');
    }
    const repriceIds = new Set<string>();
    this.assertProductImportHeaders(rows);

    const results = {
      totalRows: rows.length,
      created: 0,
      updated: 0,
      skipped: 0,
      skippedDuplicates: 0,
      existingUnchanged: 0,
      uniqueProductsAffected: 0,
      actualUniqueProducts: 0,
      categoriesCreated: [] as string[],
      errors: [] as string[],
      imageErrors: [] as string[],
      imagesDownloaded: 0,
      imagesUploaded: 0,
      rolePricesSet: 0,
      rolePriceWarnings: [] as string[],
      variantsCreated: 0,
      variantsUpdated: 0,
    };
    // WooCommerce "variation" rows (they name their product in Parent) become variants of that product once
    // every product row has been imported.
    const variationRows: { r: Record<string, any>; rowNumber: number; parentSku: string }[] = [];
    const priceRoles = await this.loadRolePricingRoles();
    for (const header of this.findUnmatchedRolePriceHeaders(Object.keys(rows[0] || {}), priceRoles)) {
      results.rolePriceWarnings.push(
        `Column "${header}" does not match any role and was ignored. Roles: ${priceRoles.map((r) => r.label).join(', ') || 'none'}`,
      );
    }
    const categoryCache = new Map<string, string>(); // lowercase, trimmed name -> category id
    const variationPrices = new Map<string, { sale: number; regular: number }[]>();
    const imageDownloadCache = new Map<string, Promise<string | null>>();
    // Do exact normalized comparisons in memory. Prisma's case-insensitive
    // equality uses ILIKE on PostgreSQL, where '_' and '%' are wildcards; that
    // can incorrectly merge distinct SKUs such as ZEB_OPERA and ZEB OPERA.
    const existingProducts = await this.prisma.product.findMany();
    const productsBySku = new Map<string, any>();
    const productsByTitle = new Map<string, any>();
    for (const product of existingProducts) {
      if (product.sku) productsBySku.set(this.normalizeImportIdentity(product.sku), product);
      productsByTitle.set(this.normalizeImportIdentity(product.title), product);
    }
    const createdProductIds = new Set<string>();
    const updatedProductIds = new Set<string>();
    const seenProductIds = new Set<string>();

    // WooCommerce variable parents commonly have no price of their own. Collect child
    // variation prices first so the parent can use its lowest available child price.
    for (const rawRow of rows) {
      const normalized = this.normalizeRowKeys(rawRow);
      const parentSku = this.getField(normalized, 'Parent');
      if (!parentSku) continue;
      const sale = this.parseNumericField(this.getField(normalized, 'Sale price'));
      const regular = this.parseNumericField(this.getField(normalized, 'Regular price'));
      if (!Number.isFinite(sale) && !Number.isFinite(regular)) continue;
      variationPrices.set(parentSku, [
        ...(variationPrices.get(parentSku) || []),
        { sale, regular },
      ]);
    }

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];

      // Ignore completely empty rows instead of reporting them as failures
      const isEmptyRow = Object.values(row).every(
        (v) => v === undefined || v === null || String(v).trim() === '',
      );
      if (isEmptyRow) {
        results.skipped++;
        continue;
      }

      try {
        const r = this.normalizeRowKeys(row);
        const parentRef = this.getField(r, 'Parent');
        if (parentRef) {
          variationRows.push({ r, rowNumber: i + 2, parentSku: parentRef.replace(/^id:/i, '') });
          continue;
        }
        if (this.getField(r, 'Type').toLowerCase() === 'variation') {
          results.errors.push(`Row ${i + 2}: a variation row needs the parent product's SKU in the Parent column`);
          continue;
        }
        const sku = this.getField(r, 'sku', 'skuCode', 'itemCode', 'productCode');
        const title = this.getField(r, 'title', 'name', 'productTitle', 'productName', 'itemName');
        const salePriceStr = this.getField(r, 'Sale price');
        const regularPriceStr = this.getField(r, 'Regular price');
        const childPrices = variationPrices.get(sku) || [];
        const childUnitPrice = childPrices
          .map((price) => Number.isFinite(price.sale) ? price.sale : price.regular)
          .filter(Number.isFinite)
          .sort((a, b) => a - b)[0];
        const unitPriceStr = this.getField(r, 'unitPrice', 'Sale price', 'Regular price', 'price', 'sellingPrice', 'unitCost')
          || (Number.isFinite(childUnitPrice) ? String(childUnitPrice) : '');
        const parsedUnitPrice = unitPriceStr ? this.parseNumericField(unitPriceStr) : NaN;
        const hasUnitPrice = Number.isFinite(parsedUnitPrice) && parsedUnitPrice >= 0;
        const unitPrice = hasUnitPrice ? parsedUnitPrice : 0;
        const moqStr = this.getField(r, 'moq', 'minQty', 'minimumOrderQuantity');
        const moq = moqStr ? Math.round(this.parseNumericField(moqStr)) : 1;
        const inventoryQuantityStr = this.getField(r, 'inventoryQuantity', 'Stock', 'qty', 'quantity');
        const inStock = this.getField(r, 'In stock?');
        const hasInventoryQuantity = inventoryQuantityStr !== '';
        const inventoryQuantity = inventoryQuantityStr
          ? Math.round(this.parseNumericField(inventoryQuantityStr))
          : ['1', 'true', 'yes'].includes(inStock.toLowerCase()) ? 1 : 0;
        const description = this.cleanProductDescription(
          this.getField(r, 'Description'),
          this.getField(r, 'Short description'),
        );
        const explicitStatus = this.getField(r, 'status');
        const published = this.getField(r, 'Published');
        const status = explicitStatus
          ? explicitStatus.toUpperCase()
          : published ? (['1', 'true', 'yes'].includes(published.toLowerCase()) ? 'PUBLISHED' : 'DRAFT') : 'PUBLISHED';
        const vendorName = this.getField(r, 'vendorName', 'Brands');
        // HSN/SAC code printed against the product on invoices.
        const hsnCode = this.getField(r, 'HSN Code', 'HSN', 'HSN/SAC', 'HSN SAC Code', 'hsnCode').slice(0, 20);
        const categories = this.getField(r, 'Categories', 'category', 'categoryName');
        const categoryName = categories.split(',')[0]?.split('>').pop()?.trim() || '';
        const tagsStr = this.getField(r, 'tags');
        const tags = tagsStr ? tagsStr.split(',').map((t: string) => t.trim()).filter(Boolean) : [];
        const childRegularPrice = childPrices.map((price) => price.regular).filter(Number.isFinite).sort((a, b) => a - b)[0];
        const compareAtPriceStr = this.getField(r, 'compareAtPrice')
          || (salePriceStr ? regularPriceStr : '')
          || (Number.isFinite(childRegularPrice) ? String(childRegularPrice) : '');
        const compareAtPrice = compareAtPriceStr ? this.parseNumericField(compareAtPriceStr) || null : null;
        // Purchase cost per unit (optional); category margins price the product from it.
        const costPriceStr = this.getField(r, 'Cost Price', 'costPrice', 'Cost of goods', 'Purchase Price', 'Cost');
        const costParsed = costPriceStr ? this.parseNumericField(costPriceStr) : NaN;
        const costPrice = Number.isFinite(costParsed) && costParsed >= 0 ? Math.round(costParsed * 100) / 100 : null;
        const imagesStr = this.getField(r, 'images', 'imageUrls', 'imageUrl', 'image', 'imageLink', 'imageLinks', 'productImage', 'productImages');
        const imageUrlList = imagesStr ? imagesStr.split(',').map((u: string) => u.trim()).filter(Boolean) : [];
        const backorders = this.getField(r, 'Backorders allowed?').toLowerCase();
        const allowBackorder = ['1', 'yes', 'true', 'notify'].includes(backorders);

        if (!sku && !title) {
          results.errors.push(`Row ${i + 2}: Missing both product name and SKU, so the row cannot be identified safely`);
          continue;
        }
        const effectiveTitle = title || sku;

        const categoryId = categoryName
          ? await this.resolveCategoryIdByName(categoryName, categoryCache, results.categoriesCreated)
          : '';

        // SKU is the primary key. Imports without SKU still safely match an
        // existing product by title instead of creating a duplicate.
        const existing = sku
          ? productsBySku.get(this.normalizeImportIdentity(sku))
          : productsByTitle.get(this.normalizeImportIdentity(effectiveTitle));
        const imageSourceMap: Record<string, string> =
          existing?.metadata && typeof existing.metadata === 'object' && !Array.isArray(existing.metadata)
            ? ((existing.metadata as any).importedImageSources || {})
            : {};
        let productId: string;
        let skippedDuplicate = false;

        if (existing) {
          if (seenProductIds.has(existing.id)) {
            results.skippedDuplicates++;
            continue;
          }
          // Keep existing populated fields intact. The import fills gaps and
          // synchronizes explicit stock values without clobbering catalog data.
          const updateData: any = {};
          if (!existing.title && effectiveTitle) updateData.title = effectiveTitle;
          if ((!existing.unitPrice || Number(existing.unitPrice) <= 0) && hasUnitPrice) updateData.unitPrice = unitPrice;
          if ((!existing.moq || existing.moq < 1) && moq > 0) updateData.moq = moq;
          if (hasInventoryQuantity && Number.isFinite(inventoryQuantity)) updateData.inventoryQuantity = inventoryQuantity;
          if (backorders) updateData.allowBackorder = allowBackorder;
          if (description && (!existing.description || this.descriptionNeedsCleaning(existing.description))) updateData.description = description;
          // Publishing needs a price: a product without one stays a draft instead of going live for ₹0.
          const priceAfter = updateData.unitPrice ?? Number(existing.unitPrice);
          if (existing.status === 'DRAFT' && status === 'PUBLISHED' && Number(priceAfter) > 0) updateData.status = 'PUBLISHED';
          if (!existing.vendorName && vendorName) updateData.vendorName = vendorName;
          // An HSN code in the sheet is taken as the correct one, even over a code already saved.
          if (hsnCode && existing.hsnCode !== hsnCode) updateData.hsnCode = hsnCode;
          if (!existing.categoryId && categoryId) { updateData.categoryId = categoryId; updateData.categories = { connect: { id: categoryId } }; }
          if ((!existing.tags || existing.tags.length === 0) && tags.length > 0) updateData.tags = tags;
          if (!existing.compareAtPrice && compareAtPrice) updateData.compareAtPrice = compareAtPrice;
          // A cost price in the sheet is taken as the current one.
          if (costPrice !== null && Number(existing.costPrice ?? NaN) !== costPrice) { updateData.costPrice = costPrice; repriceIds.add(existing.id); }

          if (Object.keys(updateData).length > 0) {
            await this.prisma.product.update({ where: { id: existing.id }, data: updateData });
            updatedProductIds.add(existing.id);
          } else {
            results.existingUnchanged++;
            skippedDuplicate = true;
          }
          productId = existing.id;
        } else {
          // Create new product — generate handle from title
          const handle = effectiveTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') + '-' + Date.now().toString(36);

          const newProduct = await this.prisma.product.create({
            data: {
              title: effectiveTitle,
              handle,
              sku: sku || null,
              unitPrice,
              compareAtPrice,
              costPrice,
              moq: moq > 0 ? moq : 1,
              inventoryQuantity: inventoryQuantity || 0,
              allowBackorder,
              description: description || null,
              // A missing price is safely imported as zero-value draft data, not
              // accidentally published as a free product.
              status: (!hasUnitPrice || unitPrice <= 0 ? 'DRAFT' : ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(status) ? status : 'PUBLISHED') as ProductStatus,
              vendorName: vendorName || null,
              hsnCode: hsnCode || null,
              categoryId: categoryId || null,
              categories: categoryId ? { connect: { id: categoryId } } : undefined,
              tags,
              metadata: { woocommerce: row },
            },
          });
          productId = newProduct.id;
          createdProductIds.add(productId);
          if (costPrice !== null && newProduct.categoryId) repriceIds.add(productId);
          if (newProduct.sku) productsBySku.set(this.normalizeImportIdentity(newProduct.sku), newProduct);
          productsByTitle.set(this.normalizeImportIdentity(newProduct.title), newProduct);
        }
        seenProductIds.add(productId);

        // Role pricing columns. A failure here must not fail the product row itself.
        try {
          const rolePricesSaved = await this.applyRolePricesFromRow(
            productId, r, priceRoles, i + 2, results.rolePriceWarnings,
          );
          if (rolePricesSaved > 0) {
            results.rolePricesSet += rolePricesSaved;
            if (skippedDuplicate) {
              results.existingUnchanged--;
              skippedDuplicate = false;
            }
            if (!createdProductIds.has(productId)) updatedProductIds.add(productId);
          }
        } catch (err) {
          results.rolePriceWarnings.push(`Row ${i + 2}: role prices could not be saved — ${err.message}`);
        }

        // Process images for this product
        const localImageUrls: string[] = [];
        const rehostedSourceUrls: string[] = [];

        // 1) Download image URLs from Excel column
        // Existing products with attached images are not downloaded again just
        // because a source file is re-uploaded. New products and products with
        // a saved source-to-local map are synchronized normally.
        const imagesToProcess = !existing || existing.images.length === 0 || Object.keys(imageSourceMap).length > 0
          ? imageUrlList
          : [];
        const imageUrlBatches: string[][] = [];
        for (let imageIndex = 0; imageIndex < imagesToProcess.length; imageIndex += 5) {
          imageUrlBatches.push(imagesToProcess.slice(imageIndex, imageIndex + 5));
        }
        for (const imageUrlBatch of imageUrlBatches) {
          const downloadedImages = await Promise.all(imageUrlBatch.map(async (url) => {
            if (!url.startsWith('http://') && !url.startsWith('https://')) return { url, localUrl: null };
            if (imageSourceMap[url]) return { url, localUrl: imageSourceMap[url] };
            let download = imageDownloadCache.get(url);
            if (!download) {
              download = this.downloadImageToDisk(url);
              imageDownloadCache.set(url, download);
            }
            return { url, localUrl: await download };
          }));
          for (const { url, localUrl } of downloadedImages) {
          if (url.startsWith('http://') || url.startsWith('https://')) {
            if (localUrl) {
              localImageUrls.push(localUrl);
              rehostedSourceUrls.push(url);
              imageSourceMap[url] = localUrl;
              results.imagesDownloaded++;
            } else {
              // Re-hosting locally isn't required for the product to have an image —
              // fall back to the original URL so the product still displays something
              // instead of silently ending up with none, while still surfacing the
              // warning so the download failure isn't hidden.
              localImageUrls.push(url);
              results.imageErrors.push(`Row ${i + 2}: Could not download/re-host image (used original URL instead): ${url}`);
            }
          } else if (url.startsWith('/uploads/')) {
            localImageUrls.push(url);
          }
          }
        }

        // 2) Save locally-uploaded image files matched by SKU (resize to max 1200px, convert to WebP)
        const skuMatchedFiles = imageFiles.filter(
          (f) => imageMapping[f.originalname] === sku,
        );
        for (const f of skuMatchedFiles) {
          const dir = path.join(process.cwd(), 'uploads', 'products');
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
          const filename = `${Date.now()}-${Math.round(Math.random() * 1e9)}.webp`;
          const filePath = path.join(dir, filename);
          try {
            await sharp(f.buffer)
              .resize(1200, null, { withoutEnlargement: true, fit: 'inside' })
              .webp({ quality: 80 })
              .toFile(filePath);
          } catch {
            // Fallback: save original if resize fails
            fs.writeFileSync(filePath, f.buffer);
          }
          localImageUrls.push(`/uploads/products/${filename}`);
          results.imagesUploaded++;
        }

        // Attach every usable image referenced by the import.
        if (localImageUrls.length > 0) {
          await this.addImages(productId, localImageUrls, rehostedSourceUrls);
          await this.prisma.product.update({
            where: { id: productId },
            data: {
              metadata: {
                ...((existing?.metadata && typeof existing.metadata === 'object' && !Array.isArray(existing.metadata)) ? existing.metadata as object : {}),
                woocommerce: row,
                importedImageSources: imageSourceMap,
              },
            },
          });
          if (skippedDuplicate) {
            results.existingUnchanged--;
            updatedProductIds.add(productId);
          }
        }
      } catch (err) {
        results.errors.push(`Row ${i + 2}: ${err.message}`);
      }
    }

    await this.importVariationRows(variationRows, productsBySku, results, imageDownloadCache, updatedProductIds, createdProductIds);

    // Report unmatched local image files
    const matchedFilenames = new Set(
      imageFiles.filter((f) => imageMapping[f.originalname]).map((f) => f.originalname),
    );
    for (const f of imageFiles) {
      if (!matchedFilenames.has(f.originalname)) {
        results.imageErrors.push(`Unmatched image file: ${f.originalname} — no matching SKU found in Excel`);
      }
    }

    if (repriceIds.size) await this.margins.repriceProducts([...repriceIds]);
    results.created = createdProductIds.size;
    results.updated = updatedProductIds.size;
    results.uniqueProductsAffected = new Set([...createdProductIds, ...updatedProductIds]).size;
    results.actualUniqueProducts = await this.prisma.product.count();
    return results;
  }

  /**
   * Turns WooCommerce variation rows into variants of their parent product: each row's "Attribute N name / value(s)"
   * cells are its options (e.g. Color = Red), and it brings its own SKU, price, stock and image. The parent is switched
   * to "has variants" and its price / stock follow the variants. A variant that already exists (same SKU) gets its stock
   * updated, and its price only if it has none, the same rule ordinary product rows follow.
   */
  private async importVariationRows(
    rows: { r: Record<string, any>; rowNumber: number; parentSku: string }[],
    productsBySku: Map<string, any>,
    results: { errors: string[]; imageErrors: string[]; variantsCreated: number; variantsUpdated: number; imagesDownloaded: number },
    imageDownloadCache: Map<string, Promise<string | null>>,
    updatedProductIds: Set<string>,
    createdProductIds: Set<string>,
  ) {
    const byParent = new Map<string, typeof rows>();
    for (const row of rows) {
      const key = this.normalizeImportIdentity(row.parentSku);
      byParent.set(key, [...(byParent.get(key) || []), row]);
    }

    for (const [parentKey, group] of byParent) {
      const parent = productsBySku.get(parentKey);
      if (!parent) {
        for (const g of group) results.errors.push(`Row ${g.rowNumber}: parent product "${g.parentSku}" was not found — add its row (Type "variable") to the sheet`);
        continue;
      }
      const fresh = await this.prisma.product.findUnique({ where: { id: parent.id }, include: { variants: { where: LIVE_VARIANTS_WHERE } } });
      if (!fresh) continue;

      // Option list: what the product already has, plus any new names / values from these rows.
      const options: { name: string; values: string[] }[] = Array.isArray(fresh.variantOptions)
        ? (fresh.variantOptions as any[]).map((o) => ({ name: String(o.name), values: [...(o.values || [])].map(String) }))
        : [];
      const planned: { rowNumber: number; sku: string; picked: Record<string, string>; price: number; stock: number | null; image: string }[] = [];
      for (const g of group) {
        const picked: Record<string, string> = {};
        for (let n = 1; n <= 5; n++) {
          const name = this.getField(g.r, `Attribute ${n} name`);
          const value = this.getField(g.r, `Attribute ${n} value(s)`).split(',')[0]?.trim();
          if (!name || !value) continue;
          let opt = options.find((o) => o.name.toLowerCase() === name.toLowerCase());
          if (!opt) options.push((opt = { name, values: [] }));
          let v = opt.values.find((x) => x.toLowerCase() === value.toLowerCase());
          if (!v) opt.values.push((v = value));
          picked[opt.name] = v;
        }
        const sku = this.getField(g.r, 'sku', 'skuCode', 'itemCode', 'productCode');
        if (!sku) { results.errors.push(`Row ${g.rowNumber}: variation needs its own SKU`); continue; }
        if (Object.keys(picked).length === 0) { results.errors.push(`Row ${g.rowNumber}: variation ${sku} needs its option in "Attribute 1 name" / "Attribute 1 value(s)" (e.g. Color / Red)`); continue; }
        const sale = this.parseNumericField(this.getField(g.r, 'Sale price'));
        const regular = this.parseNumericField(this.getField(g.r, 'Regular price', 'unitPrice', 'price'));
        const price = Number.isFinite(sale) ? sale : regular;
        const stockStr = this.getField(g.r, 'Stock', 'inventoryQuantity', 'qty', 'quantity');
        const stock = stockStr ? Math.round(this.parseNumericField(stockStr)) : null;
        if (stock !== null && (!Number.isFinite(stock) || stock < 0)) { results.errors.push(`Row ${g.rowNumber}: variation ${sku} has an invalid Stock`); continue; }
        if (!Number.isFinite(price) || price < 0) { results.errors.push(`Row ${g.rowNumber}: variation ${sku} needs a price (Sale price or Regular price)`); continue; }
        const image = this.getField(g.r, 'Images', 'image', 'imageUrl').split(',')[0]?.trim() || '';
        planned.push({ rowNumber: g.rowNumber, sku, picked, price: Math.round(price * 100) / 100, stock, image });
      }
      if (planned.length === 0) continue;

      let changed = false;
      for (const p of planned) {
        try {
          // Every variant names a value for every option; one the row didn't give gets the option's first value.
          const full: Record<string, string> = {};
          for (const o of options) full[o.name] = p.picked[o.name] ?? o.values[0];
          const optionsKey = options.map((o) => `${o.name.toLowerCase()}=${full[o.name].toLowerCase()}`).join('|');

          let imageUrl: string | null = null;
          if (/^https?:\/\//.test(p.image)) {
            let dl = imageDownloadCache.get(p.image);
            if (!dl) { dl = this.downloadImageToDisk(p.image); imageDownloadCache.set(p.image, dl); }
            imageUrl = (await dl) || p.image;
            if (imageUrl !== p.image) results.imagesDownloaded++;
          } else if (p.image.startsWith('/uploads/')) imageUrl = p.image;

          const bySku = await this.prisma.productVariant.findUnique({ where: { sku: p.sku } });
          if (bySku && bySku.productId !== parent.id) { results.errors.push(`Row ${p.rowNumber}: variant SKU ${p.sku} already belongs to another product`); continue; }
          const current = bySku || fresh.variants.find((v) => v.optionsKey === optionsKey);
          if (current) {
            const data: any = { options: full, optionsKey };
            if (p.stock !== null) data.inventoryQuantity = p.stock;
            if (!Number(current.price)) data.price = p.price;
            if (imageUrl && (!current.images || current.images.length === 0)) { data.images = [imageUrl]; data.image = imageUrl; }
            await this.prisma.productVariant.update({ where: { id: current.id }, data });
            results.variantsUpdated++;
          } else {
            await this.prisma.productVariant.create({
              data: {
                productId: parent.id, sku: p.sku, options: full, optionsKey, price: p.price,
                inventoryQuantity: p.stock ?? 0, images: imageUrl ? [imageUrl] : [], image: imageUrl,
                position: fresh.variants.length + results.variantsCreated,
              },
            });
            results.variantsCreated++;
          }
          changed = true;
        } catch (err: any) {
          results.errors.push(`Row ${p.rowNumber}: variant ${p.sku} could not be saved — ${String(err?.message || err).split('\n').pop()}`);
        }
      }
      if (!changed) continue;
      await this.prisma.product.update({ where: { id: parent.id }, data: { hasVariants: true, variantOptions: options } });
      await syncProductFromVariants(this.prisma, parent.id);
      if (!createdProductIds.has(parent.id)) updatedProductIds.add(parent.id);
    }
  }

  async bulkUpdateFromExcel(buffer: Buffer): Promise<{ updated: number; errors: string[] }> {
    const XLSX = await import('xlsx');
    const workbook = readUploadedWorkbook(XLSX, buffer);
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows: any[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });

    const repriceIds = new Set<string>();
    if (rows.length === 0) {
      throw new BadRequestException('File is empty or has no data rows');
    }

    let updated = 0;
    const errors: string[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        const id = String(row.id || row.ID || '').trim();
        const sku = String(row.sku || row.SKU || '').trim();

        if (!id && !sku) {
          errors.push(`Row ${i + 2}: No id or sku provided`);
          continue;
        }

        // Find existing product by id (preferred) or sku
        let product: any;
        if (id) {
          product = await this.prisma.product.findUnique({ where: { id } });
        }
        if (!product && sku) {
          product = await this.prisma.product.findUnique({ where: { sku } });
        }

        if (!product) {
          errors.push(`Row ${i + 2}: Product not found (${id || sku})`);
          continue;
        }

        const data: Record<string, any> = {};
        const unitPrice = row.unitPrice !== undefined && row.unitPrice !== '' ? Number(row.unitPrice) : undefined;
        const compareAtPrice = row.compareAtPrice !== undefined && row.compareAtPrice !== '' ? Number(row.compareAtPrice) : undefined;
        const costRaw = row.costPrice ?? row['Cost Price'];
        const costPrice = costRaw !== undefined && costRaw !== '' ? Number(costRaw) : undefined;
        const moq = row.moq !== undefined && row.moq !== '' ? Number(row.moq) : undefined;
        const inventoryQuantity = row.inventoryQuantity !== undefined && row.inventoryQuantity !== '' ? Number(row.inventoryQuantity) : undefined;
        const status = (row.status || row.Status || '').toString().trim().toUpperCase();

        if (unitPrice !== undefined && !isNaN(unitPrice)) {
          data.unitPrice = unitPrice;
          if (Number((product as any).unitPrice) !== unitPrice) data.priceManual = true;
        }
        if (compareAtPrice !== undefined && !isNaN(compareAtPrice)) data.compareAtPrice = compareAtPrice;
        if (costPrice !== undefined && !isNaN(costPrice) && costPrice >= 0) data.costPrice = costPrice;
        if (moq !== undefined && !isNaN(moq) && moq > 0) data.moq = moq;
        if (inventoryQuantity !== undefined && !isNaN(inventoryQuantity)) data.inventoryQuantity = inventoryQuantity;
        if (status && ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(status)) data.status = status;

        if (Object.keys(data).length === 0) continue; // No changes for this row

        await this.prisma.product.update({ where: { id: product.id }, data });
        if ('costPrice' in data) repriceIds.add(product.id);
        updated++;
      } catch (err: any) {
        errors.push(`Row ${i + 2}: ${err.message || 'Unknown error'}`);
      }
    }

    if (repriceIds.size) await this.margins.repriceProducts([...repriceIds]);
    return { updated, errors };
  }
}
