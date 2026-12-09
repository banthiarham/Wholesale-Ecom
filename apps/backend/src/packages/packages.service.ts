import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { ProductStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PricingService } from '../pricing/pricing.service';
import { CartService } from '../cart/cart.service';
import {
  CreatePackageTemplateDto,
  UpdatePackageTemplateDto,
  AddPackageToCartDto,
} from './dto/package.dto';

@Injectable()
export class PackagesService {
  constructor(
    private prisma: PrismaService,
    private pricingService: PricingService,
    private cartService: CartService,
  ) {}

  /** A group's limits must make sense together. */
  private assertGroups(groups: { name?: string; minSelect?: number; maxSelect?: number; maxQuantity?: number | null; allowQuantity?: boolean }[] = []) {
    for (const g of groups) {
      const min = g.minSelect ?? 1;
      const max = g.maxSelect ?? 1;
      if (!g.allowQuantity && min > max) throw new BadRequestException(`"${g.name || 'Group'}": minimum products (${min}) cannot be more than maximum (${max})`);
      if (g.maxQuantity != null && g.maxQuantity < min) throw new BadRequestException(`"${g.name || 'Group'}": maximum units (${g.maxQuantity}) cannot be less than the minimum (${min})`);
    }
  }

  async create(dto: CreatePackageTemplateDto) {
    const { groups, ...templateData } = dto;
    this.assertGroups(groups);

    const template = await this.prisma.packageTemplate.create({
      data: {
        ...templateData,
        basePrice: templateData.basePrice ?? 0,
        status: (templateData.status as ProductStatus) || ProductStatus.DRAFT,
        groups: {
          create: groups.map((g, i) => ({
            name: g.name,
            description: g.description,
            required: g.required ?? true,
            minSelect: g.minSelect ?? 1,
            maxSelect: g.maxSelect ?? 1,
            allowQuantity: g.allowQuantity ?? false,
            maxQuantity: g.maxQuantity ?? null,
            sortOrder: g.sortOrder ?? i,
            discountType: g.discountType,
            discountValue: g.discountValue,
            maxDiscount: g.maxDiscount,
            categoryId: g.categoryId,
            products: g.productIds
              ? {
                  create: g.productIds.map((pid, j) => ({
                    productId: pid,
                    sortOrder: j,
                    isDefault: pid === g.defaultProductId,
                    variantIds: cleanVariantIds(g.productVariantIds?.[pid]),
                  })),
                }
              : undefined,
          })),
        },
      },
      include: { groups: { include: { products: { include: { product: true } } } } },
    });

    return template;
  }

  async findAll(status?: string) {
    const where = status ? { status: status as ProductStatus } : {};
    return this.prisma.packageTemplate.findMany({
      where,
      include: { groups: { include: { products: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findById(id: string) {
    const template = await this.prisma.packageTemplate.findUnique({
      where: { id },
      include: { groups: { include: { products: { include: { product: true } }, category: true }, orderBy: { sortOrder: 'asc' } } },
    });
    if (!template) throw new NotFoundException('Package template not found');
    return template;
  }

  async findByHandle(handle: string) {
    const template = await this.prisma.packageTemplate.findUnique({
      where: { handle },
      include: { groups: { include: { products: { include: { product: true } }, category: true }, orderBy: { sortOrder: 'asc' } } },
    });
    if (!template) throw new NotFoundException('Package template not found');
    return template;
  }

  async update(id: string, dto: UpdatePackageTemplateDto) {
    const existing = await this.prisma.packageTemplate.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Package template not found');

    const { groups, ...templateData } = dto;
    this.assertGroups(groups as any);

    // Cast status string to ProductStatus enum for Prisma
    const data: any = { ...templateData };
    if (data.status) {
      data.status = data.status as ProductStatus;
    }

    // If groups are provided, replace all groups
    if (groups && groups.length > 0) {
      // Delete existing groups (cascades to products)
      await this.prisma.packageGroupProduct.deleteMany({
        where: { group: { packageId: id } },
      });
      await this.prisma.packageGroup.deleteMany({
        where: { packageId: id },
      });
    }

    const template = await this.prisma.packageTemplate.update({
      where: { id },
      data: {
        ...data,
        ...(groups && groups.length > 0
          ? {
              groups: {
                create: groups.map((g, i) => ({
                  name: g.name!,
                  description: g.description,
                  required: g.required ?? true,
                  minSelect: g.minSelect ?? 1,
                  maxSelect: g.maxSelect ?? 1,
                  allowQuantity: g.allowQuantity ?? false,
                  maxQuantity: g.maxQuantity ?? null,
                  sortOrder: g.sortOrder ?? i,
                  discountType: g.discountType,
                  discountValue: g.discountValue,
                  maxDiscount: g.maxDiscount,
                  categoryId: g.categoryId,
                  products: g.productIds
                    ? {
                        create: g.productIds.map((pid, j) => ({
                          productId: pid,
                          sortOrder: j,
                          isDefault: pid === g.defaultProductId,
                    variantIds: cleanVariantIds(g.productVariantIds?.[pid]),
                        })),
                      }
                    : undefined,
                })),
              },
            }
          : {}),
      },
      include: { groups: { include: { products: { include: { product: true } } } } },
    });

    return template;
  }

  async remove(id: string) {
    const existing = await this.prisma.packageTemplate.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Package template not found');

    // Delete in order: group products → groups → template
    await this.prisma.packageGroupProduct.deleteMany({
      where: { group: { packageId: id } },
    });
    await this.prisma.packageGroup.deleteMany({ where: { packageId: id } });
    await this.prisma.packageTemplate.delete({ where: { id } });

    return { success: true };
  }

  /**
   * The products a customer can pick in a group: the group's own list plus, when the group is linked
   * to a category, every published product in that category. Unpublished products are left out.
   * A product with variants comes with its active variants: the customer picks a variant, not the product.
   */
  private async groupOptions(group: { id: string; categoryId: string | null; products: { productId: string; isDefault: boolean; sortOrder: number; variantIds?: string[]; product: any }[] }) {
    const explicit: { product: any; isDefault: boolean; variants: any[]; variantIds?: string[] }[] = group.products
      .filter((gp) => gp.product && gp.product.status === 'PUBLISHED')
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((gp) => ({ product: gp.product, isDefault: gp.isDefault, variants: [], variantIds: gp.variantIds }));
    const seen = new Set(explicit.map((e) => e.product.id));
    if (group.categoryId) {
      const fromCategory = await this.prisma.product.findMany({
        // Same products the category's count shows: listed there as main or extra category.
        where: { status: 'PUBLISHED', OR: [{ categoryId: group.categoryId }, { categories: { some: { id: group.categoryId } } }] },
        orderBy: { title: 'asc' },
      });
      for (const p of fromCategory) if (!seen.has(p.id)) { seen.add(p.id); explicit.push({ product: p, isDefault: false, variants: [] }); }
    }
    const withVariants = explicit.filter((o) => o.product.hasVariants).map((o) => o.product.id);
    if (withVariants.length) {
      const variants = await this.prisma.productVariant.findMany({
        where: { productId: { in: withVariants }, isActive: true },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      });
      // Only the variants the admin picked for this group (none picked = all of them).
      for (const o of explicit) o.variants = variants.filter((v) => v.productId === o.product.id && (!o.variantIds?.length || o.variantIds.includes(v.id)));
    }
    // A product with variants but none active can't be bought.
    return explicit.filter((o) => !o.product.hasVariants || o.variants.length > 0);
  }

  /** The buyer's price for one unit of a product (or one of its variants), and a label saying why. */
  private async priceForBuyer(productId: string, listPrice: number, userId?: string, variantId?: string) {
    try {
      const pr = await this.pricingService.calculateEffectivePrice(productId, 1, userId, variantId);
      const priceLabel = pr.appliedRule === 'role' && pr.appliedRoleName ? `${pr.appliedRoleName} price` : pr.appliedRule === 'contract' ? 'Your contract price' : null;
      return { yourPrice: pr.finalPrice, priceLabel };
    } catch {
      return { yourPrice: listPrice, priceLabel: null as string | null };
    }
  }

  /** Storefront shape of one option, priced for this buyer (role / contract / tier price at 1 unit). */
  private async presentOption(o: { product: any; isDefault: boolean; variants: any[] }, userId?: string) {
    const p = o.product;
    const variants = [];
    for (const v of o.variants) {
      const vAvailable = p.manageInventory ? Math.max(0, v.inventoryQuantity - v.reservedQuantity) : null;
      variants.push({
        id: v.id,
        label: variantLabel(v.options),
        sku: v.sku,
        image: v.image || v.images?.[0] || null,
        unitPrice: Number(v.price),
        ...(await this.priceForBuyer(p.id, Number(v.price), userId, v.id)),
        available: vAvailable,
        inStock: vAvailable === null || vAvailable > 0,
      });
    }
    // A product with variants shows its cheapest variant ("from") and is in stock if any variant is.
    const cheapest = variants.length ? variants.reduce((a, b) => (b.yourPrice < a.yourPrice ? b : a)) : null;
    const { yourPrice, priceLabel } = cheapest
      ? { yourPrice: cheapest.yourPrice, priceLabel: cheapest.priceLabel }
      : await this.priceForBuyer(p.id, Number(p.unitPrice), userId);
    const available = variants.length
      ? (p.manageInventory ? variants.reduce((s, v) => s + (v.available || 0), 0) : null)
      : p.manageInventory ? Math.max(0, p.inventoryQuantity - p.reservedQuantity) : null;
    return {
      id: p.id,
      title: p.title,
      handle: p.handle,
      sku: p.sku,
      thumbnail: p.thumbnail,
      images: p.images,
      unitPrice: cheapest ? cheapest.unitPrice : Number(p.unitPrice),
      compareAtPrice: p.compareAtPrice != null ? Number(p.compareAtPrice) : null,
      yourPrice,
      priceLabel,
      available,
      inStock: available === null || available > 0,
      isDefault: o.isDefault,
      /** Empty for a product without variants. Otherwise the customer must pick one of these. */
      variants,
    };
  }

  /** A package as the storefront shows it: each group with every product the buyer can pick, at the buyer's price. */
  async findForStorefront(handle: string, userId?: string) {
    const template = await this.findByHandle(handle);
    if (template.status !== ProductStatus.PUBLISHED) throw new NotFoundException('Package template not found');
    const groups = [];
    for (const g of template.groups) {
      const options = await this.groupOptions(g as any);
      const products = [];
      for (const o of options) products.push(await this.presentOption(o, userId));
      groups.push({
        id: g.id,
        name: g.name,
        description: g.description,
        required: g.required,
        minSelect: g.minSelect,
        maxSelect: g.maxSelect,
        allowQuantity: (g as any).allowQuantity,
        maxQuantity: (g as any).maxQuantity,
        discountType: g.discountType,
        discountValue: g.discountValue != null ? Number(g.discountValue) : null,
        maxDiscount: g.maxDiscount != null ? Number(g.maxDiscount) : null,
        categoryId: g.categoryId,
        products,
      });
    }
    return { ...template, basePrice: Number(template.basePrice), groups };
  }

  async getGroupProducts(groupId: string) {
    const group = await this.prisma.packageGroup.findUnique({
      where: { id: groupId },
      include: { products: { include: { product: true } }, category: true },
    });
    if (!group) throw new NotFoundException('Package group not found');
    const options = await this.groupOptions(group as any);
    return {
      groupId: group.id,
      groupName: group.name,
      products: options.map((o) => ({
        id: o.product.id,
        title: o.product.title,
        handle: o.product.handle,
        unitPrice: o.product.unitPrice,
        compareAtPrice: o.product.compareAtPrice,
        thumbnail: o.product.thumbnail,
        images: o.product.images,
        sku: o.product.sku,
        moq: o.product.moq,
        manageInventory: o.product.manageInventory,
        inventoryQuantity: o.product.inventoryQuantity,
        reservedQuantity: o.product.reservedQuantity,
        isDefault: o.isDefault,
        variants: o.variants.map((v) => ({ id: v.id, label: variantLabel(v.options), sku: v.sku, price: Number(v.price) })),
      })),
      explicitProductIds: group.products.map((p) => p.productId),
      defaultProductId: group.products.find((p) => p.isDefault)?.productId || null,
    };
  }

  /**
   * Prices a configured package for this buyer.
   *
   * Each picked product is priced at the buyer's own price (contract / role / tier / base) for the
   * units actually bought (units per package x number of packages), then the group discount comes
   * off, then the package's base price is spread over the lines. Every line ends with a per-unit
   * price rounded to paise, and the package total is the sum of those lines, so the cart (which
   * charges per unit) always shows exactly the total quoted here.
   */
  async calculatePackagePrice(
    packageId: string,
    selections: { groupId: string; productId: string; variantId?: string; quantity?: number }[],
    userId?: string,
    packageQuantity = 1,
  ) {
    const template = await this.findById(packageId);
    if (template.status !== ProductStatus.PUBLISHED) throw new BadRequestException('This package is not available');
    const packs = Math.max(1, Math.floor(packageQuantity || 1));
    const basePrice = Number(template.basePrice);

    const knownGroups = new Set(template.groups.map((g) => g.id));
    for (const s of selections) {
      if (!knownGroups.has(s.groupId)) throw new BadRequestException('A selection belongs to a group that is not in this package');
    }

    const components: any[] = [];
    const groupDiscounts: any[] = [];
    let totalGroupDiscount = 0;

    for (const group of template.groups) {
      // Merge repeated picks of the same product (and variant) into one line. Key: "productId" or "productId:variantId".
      const picked = new Map<string, number>();
      for (const s of selections.filter((x) => x.groupId === group.id)) {
        const key = s.variantId ? `${s.productId}:${s.variantId}` : s.productId;
        picked.set(key, (picked.get(key) || 0) + Math.max(1, Math.floor(s.quantity || 1)));
      }
      const allowQty = (group as any).allowQuantity === true;
      const maxQty: number | null = (group as any).maxQuantity ?? null;
      const minSel = Math.max(1, group.minSelect || 1);
      const maxSel = Math.max(minSel, group.maxSelect || 1);

      const units = [...picked.values()].reduce((a, b) => a + b, 0);
      if (picked.size === 0) {
        if (group.required) throw new BadRequestException(`Please choose ${minSel > 1 ? `at least ${minSel} ${allowQty ? 'units' : 'products'}` : 'a product'} for "${group.name}"`);
        continue;
      }
      if (allowQty) {
        // Quantity groups are a free mix: any products and any of their options, limited only by units.
        if (units < minSel) throw new BadRequestException(`Please choose at least ${minSel} units for "${group.name}"`);
      } else {
        if (picked.size < minSel) throw new BadRequestException(`Please choose at least ${minSel} products for "${group.name}"`);
        if (picked.size > maxSel) throw new BadRequestException(`You can choose at most ${maxSel} product${maxSel > 1 ? 's' : ''} for "${group.name}"`);
      }
      if (!allowQty && [...picked.values()].some((q) => q > 1)) throw new BadRequestException(`"${group.name}" doesn't allow choosing quantities`);
      if (maxQty != null && units > maxQty) throw new BadRequestException(`You can choose at most ${maxQty} units in "${group.name}"`);

      const options = await this.groupOptions(group as any);
      const lines: any[] = [];
      for (const [key, qty] of picked) {
        const [productId, variantId] = key.split(':');
        const option = options.find((o) => o.product.id === productId);
        if (!option) throw new BadRequestException(`That product is not available in "${group.name}"`);
        let variant: any = null;
        if (option.product.hasVariants) {
          if (!variantId) throw new BadRequestException(`Choose an option (e.g. size or colour) for "${option.product.title}"`);
          variant = option.variants.find((v) => v.id === variantId);
          if (!variant) throw new BadRequestException(`That option of "${option.product.title}" is not available`);
        } else if (variantId) {
          throw new BadRequestException(`"${option.product.title}" has no options to choose`);
        }
        const label = variant ? variantLabel(variant.options) : null;
        // The buyer's own price for the units actually bought across all packages.
        const pricing = await this.pricingService.calculateEffectivePrice(productId, qty * packs, userId, variant?.id);
        const unitPrice = pricing.finalPrice;
        lines.push({
          groupId: group.id,
          groupName: group.name,
          productId,
          variantId: variant?.id || null,
          variantLabel: label,
          productTitle: label ? `${option.product.title} (${label})` : option.product.title,
          productThumbnail: variant?.image || option.product.thumbnail,
          quantity: qty,
          unitPrice,
          listPrice: Number(variant ? variant.price : option.product.unitPrice),
          priceRule: pricing.appliedRule,
          priceRoleName: pricing.appliedRoleName,
          lineTotal: unitPrice * qty,
          groupDiscount: 0,
        });
      }

      // Group discount: a % of the group's lines, or a flat amount per unit; capped by maxDiscount
      // (for the whole group) and never more than the lines cost.
      const groupGross = lines.reduce((s, l) => s + l.lineTotal, 0);
      let discount = 0;
      const dv = Number(group.discountValue || 0);
      if (group.discountType && dv > 0) {
        discount = group.discountType === 'PERCENTAGE' ? (groupGross * Math.min(dv, 100)) / 100 : dv * units;
        if (group.maxDiscount != null && Number(group.maxDiscount) > 0) discount = Math.min(discount, Number(group.maxDiscount));
        discount = round2(Math.min(discount, groupGross));
      }
      if (discount > 0) {
        let left = discount;
        lines.forEach((l, i) => {
          const share = i === lines.length - 1 ? left : round2(groupGross > 0 ? (discount * l.lineTotal) / groupGross : discount / lines.length);
          l.groupDiscount = share;
          left = round2(left - share);
        });
        totalGroupDiscount += discount;
        groupDiscounts.push({ groupId: group.id, groupName: group.name, discountType: group.discountType, discountValue: dv, discountAmount: discount });
      }
      components.push(...lines);
    }

    if (components.length === 0) throw new BadRequestException('Choose at least one product for this package');

    // Spread the base price over the lines by value (equally if everything is free), then settle on a
    // per-unit price. The package total is built from those rounded per-unit prices.
    const netTotal = components.reduce((s, c) => s + (c.lineTotal - c.groupDiscount), 0);
    for (const c of components) {
      const net = c.lineTotal - c.groupDiscount;
      const baseShare = netTotal > 0 ? (basePrice * net) / netTotal : basePrice / components.length;
      c.baseShare = round2(baseShare);
      c.packageUnitPrice = Math.max(0, round2((net + baseShare) / c.quantity));
      c.packageLineTotal = round2(c.packageUnitPrice * c.quantity);
    }
    const subtotal = round2(components.reduce((s, c) => s + c.packageLineTotal, 0));
    const listTotal = round2(basePrice + components.reduce((s, c) => s + c.listPrice * c.quantity, 0));

    return {
      packageId,
      packageTitle: template.title,
      basePrice,
      components,
      groupDiscounts,
      totalGroupDiscount: round2(totalGroupDiscount),
      /** One package. */
      subtotal,
      /** What one package would cost at list prices with no group discounts. */
      listTotal,
      packageQuantity: packs,
      /** All packages. */
      total: round2(subtotal * packs),
    };
  }

  async addPackageToCart(dto: AddPackageToCartDto, userId?: string, sessionId?: string, userRole?: string) {
    const { packageId, selections } = dto;
    const packs = Math.max(1, dto.quantity || 1);
    const price = await this.calculatePackagePrice(packageId, selections, userId, packs);

    // All-or-nothing: make sure every product (or variant) is in stock for every package before adding any of them.
    const need = new Map<string, number>();
    const needV = new Map<string, number>();
    for (const c of price.components) {
      if (c.variantId) needV.set(c.variantId, (needV.get(c.variantId) || 0) + c.quantity * packs);
      else need.set(c.productId, (need.get(c.productId) || 0) + c.quantity * packs);
    }
    const stock = await this.prisma.product.findMany({
      where: { id: { in: [...need.keys()] } },
      select: { id: true, title: true, manageInventory: true, inventoryQuantity: true, reservedQuantity: true },
    });
    for (const p of stock) {
      const n = need.get(p.id) || 0;
      if (p.manageInventory && n > p.inventoryQuantity - p.reservedQuantity) {
        const left = Math.max(0, p.inventoryQuantity - p.reservedQuantity);
        throw new BadRequestException(`Only ${left} of "${p.title}" left in stock; this package needs ${n}`);
      }
    }
    const vStock = await this.prisma.productVariant.findMany({
      where: { id: { in: [...needV.keys()] } },
      include: { product: { select: { title: true, manageInventory: true } } },
    });
    for (const v of vStock) {
      const n = needV.get(v.id) || 0;
      if (v.product.manageInventory && n > v.inventoryQuantity - v.reservedQuantity) {
        const left = Math.max(0, v.inventoryQuantity - v.reservedQuantity);
        throw new BadRequestException(`Only ${left} of "${v.product.title} (${variantLabel(v.options)})" left in stock; this package needs ${n}`);
      }
    }

    const selectedComponents = price.components.map((c) => ({
      groupId: c.groupId,
      groupName: c.groupName,
      productId: c.productId,
      variantId: c.variantId,
      productTitle: c.productTitle,
      quantity: c.quantity,
      unitPrice: c.unitPrice,
      groupDiscount: c.groupDiscount,
      packageUnitPrice: c.packageUnitPrice,
      lineTotal: c.packageLineTotal,
    }));

    for (const c of price.components) {
      const metadata = {
        pricing: { basePrice: c.listPrice, finalPrice: c.packageUnitPrice, appliedRule: 'package', appliedRoleName: c.priceRoleName },
        // Read by CartService.addItem: package lines are charged at their share of the package price.
        packageUnitPrice: c.packageUnitPrice,
        packageId,
        packageTitle: price.packageTitle,
        packageBasePrice: price.basePrice,
        packageQuantity: packs,
        selectedComponents,
        groupDiscounts: price.groupDiscounts,
        packageTotal: price.total,
      };
      await this.cartService.addItem(c.productId, c.quantity * packs, userId, sessionId, c.groupId, metadata, userRole, undefined, c.variantId || undefined);
    }

    const cart = await this.cartService.getOrCreateCart(userId, sessionId);
    const totals = await this.cartService.calculateTotals(cart, undefined, userId, userRole);
    return { cart, totals, package: price };
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Unique, non-empty variant ids (undefined → [] = all variants). */
function cleanVariantIds(ids?: string[]): string[] {
  return [...new Set((ids || []).filter((x) => typeof x === 'string' && x))];
}

/** "Black / 128 GB" from a variant's { Color: "Black", Storage: "128 GB" }. */
function variantLabel(options: any): string {
  if (!options || typeof options !== 'object') return '';
  return Object.values(options).filter((v) => v != null && v !== '').join(' / ');
}
