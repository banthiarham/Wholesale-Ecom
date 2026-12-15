import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LIVE_VARIANTS_WHERE, syncProductFromVariants, variantLabel } from '../products/variant-sync';

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Selling price from cost and a markup %: cost x (1 + margin / 100). */
export const priceFromMargin = (cost: number, marginPercent: number) => round2(cost * (1 + marginPercent / 100));
/** Markup % a price gives over cost (null when there is no usable cost). */
export const marginOf = (price: number, cost: number | null | undefined) =>
  cost && cost > 0 ? round2(((price - cost) / cost) * 100) : null;

/** A margin key: 'base' for the normal selling price, otherwise a role id. */
type MarginKey = string;
const BASE: MarginKey = 'base';

export interface CategoryNode { id: string; name: string; handle: string; parentId: string | null }
export interface EffectiveMargin { marginPercent: number; categoryId: string; categoryName: string }

/**
 * Category margins: a markup % over cost price set on a category for the normal selling price and/or
 * per role. A product follows the nearest category up its primary category's tree that has a margin
 * for that price (so a subcategory's own margin overrides its parent's). Applying a margin reprices
 * the products straight away, and a product is repriced again whenever its cost price or main
 * category changes, so it keeps following the margin from then on.
 */
@Injectable()
export class CategoryMarginsService {
  constructor(private prisma: PrismaService) {}

  private async loadTree() {
    const cats: CategoryNode[] = await this.prisma.category.findMany({ select: { id: true, name: true, handle: true, parentId: true } });
    const byId = new Map(cats.map((c) => [c.id, c]));
    const children = new Map<string, string[]>();
    for (const c of cats) if (c.parentId) children.set(c.parentId, [...(children.get(c.parentId) || []), c.id]);
    const margins = await this.prisma.categoryMargin.findMany();
    const marginMap = new Map<string, Map<MarginKey, number>>();
    for (const m of margins) {
      const per = marginMap.get(m.categoryId) || new Map<MarginKey, number>();
      per.set(m.roleId || BASE, Number(m.marginPercent));
      marginMap.set(m.categoryId, per);
    }
    return { byId, children, marginMap };
  }

  /** Category ids from the given one up to the root (nearest first). Guards against cycles. */
  private ancestry(byId: Map<string, CategoryNode>, id: string | null | undefined) {
    const out: CategoryNode[] = [];
    const seen = new Set<string>();
    let cur = id ? byId.get(id) : undefined;
    while (cur && !seen.has(cur.id)) {
      out.push(cur);
      seen.add(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return out;
  }

  private subtreeIds(children: Map<string, string[]>, id: string) {
    const out: string[] = [];
    const stack = [id];
    const seen = new Set<string>();
    while (stack.length) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      out.push(cur);
      stack.push(...(children.get(cur) || []));
    }
    return out;
  }

  /** Effective margins (base + each role) for a category, each with the category it comes from. */
  private effectiveFor(tree: Awaited<ReturnType<CategoryMarginsService['loadTree']>>, categoryId: string | null | undefined) {
    const result = new Map<MarginKey, EffectiveMargin>();
    for (const c of this.ancestry(tree.byId, categoryId)) {
      const per = tree.marginMap.get(c.id);
      if (!per) continue;
      for (const [key, pct] of per) if (!result.has(key)) result.set(key, { marginPercent: pct, categoryId: c.id, categoryName: c.name });
    }
    return result;
  }

  /**
   * Everything the admin category screen needs: the path, subcategories, the margins set here and the
   * ones inherited from parents, and every product whose main category is this one or below it, with
   * cost, price and margin % (normal and per role).
   */
  async getView(categoryId: string) {
    const tree = await this.loadTree();
    const cat = tree.byId.get(categoryId);
    if (!cat) throw new NotFoundException('Category not found');
    const roles = await this.prisma.role.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, label: true, color: true } });
    const own = tree.marginMap.get(categoryId) || new Map<MarginKey, number>();
    const inherited = this.effectiveFor(tree, cat.parentId);
    const ids = this.subtreeIds(tree.children, categoryId);

    const products = await this.prisma.product.findMany({
      where: { categoryId: { in: ids } },
      orderBy: { title: 'asc' },
      select: {
        id: true, title: true, sku: true, thumbnail: true, status: true, unitPrice: true, costPrice: true, hasVariants: true,
        variantOptions: true, categoryId: true,
        variants: { where: LIVE_VARIANTS_WHERE, orderBy: { position: 'asc' }, select: { id: true, sku: true, options: true, price: true, costPrice: true, isActive: true } },
        rolePrices: { where: { isActive: true }, orderBy: { minQty: 'asc' }, select: { roleId: true, price: true, minQty: true } },
      },
    });

    const productRows = products.map((p) => {
      const eff = this.effectiveFor(tree, p.categoryId);
      const cost = p.costPrice != null ? Number(p.costPrice) : null;
      const price = Number(p.unitPrice);
      // For a variant product the reference is the variant that sets the product's (lowest) price.
      const variants = p.variants.map((v) => {
        const vCost = v.costPrice != null ? Number(v.costPrice) : cost;
        return {
          id: v.id, sku: v.sku, label: variantLabel(v.options as any, p.variantOptions as any), isActive: v.isActive,
          price: Number(v.price), costPrice: vCost, ownCost: v.costPrice != null, margin: marginOf(Number(v.price), vCost),
        };
      });
      const refCost = p.hasVariants && variants.length ? this.referenceCost(variants, cost) : cost;
      const roleBase = new Map<string, number>();
      for (const rp of p.rolePrices) if (!roleBase.has(rp.roleId)) roleBase.set(rp.roleId, Number(rp.price));
      return {
        id: p.id, title: p.title, sku: p.sku, thumbnail: p.thumbnail, status: p.status, hasVariants: p.hasVariants,
        categoryId: p.categoryId, categoryName: p.categoryId ? tree.byId.get(p.categoryId)?.name ?? null : null,
        costPrice: refCost, price, margin: marginOf(price, refCost),
        followsMargin: eff.get(BASE) ?? null,
        variants,
        roles: roles.map((r) => {
          const rp = roleBase.get(r.id);
          return { roleId: r.id, price: rp ?? null, margin: rp != null ? marginOf(rp, refCost) : null, followsMargin: eff.get(r.id) ?? null };
        }),
      };
    });

    const path = this.ancestry(tree.byId, categoryId).reverse().map((c) => ({ id: c.id, name: c.name, handle: c.handle }));
    const childIds = tree.children.get(categoryId) || [];
    const childCats = childIds.length
      ? await this.prisma.category.findMany({ where: { id: { in: childIds } }, orderBy: { rank: 'asc' } })
      : [];

    return {
      category: cat,
      path,
      children: childCats.map((c) => ({ ...c, productCount: products.filter((p) => p.categoryId && this.subtreeIds(tree.children, c.id).includes(p.categoryId)).length })),
      roles,
      margins: {
        base: { own: own.get(BASE) ?? null, inherited: inherited.get(BASE) ?? null },
        roles: roles.map((r) => ({ roleId: r.id, own: own.get(r.id) ?? null, inherited: inherited.get(r.id) ?? null })),
      },
      products: productRows,
      missingCost: productRows.filter((p) => p.costPrice == null).length,
    };
  }

  private referenceCost(variants: { isActive: boolean; price: number; costPrice: number | null }[], fallback: number | null) {
    const active = variants.filter((v) => v.isActive);
    const pool = active.length ? active : variants;
    const cheapest = pool.reduce((a, b) => (b.price < a.price ? b : a), pool[0]);
    return cheapest?.costPrice ?? fallback;
  }

  /**
   * Set (number) or clear (null) this category's margins, then reprice every product under it.
   * Keys left out of the request are not touched.
   */
  async setMargins(categoryId: string, body: { base?: number | null; roles?: { roleId: string; marginPercent: number | null }[] }) {
    const cat = await this.prisma.category.findUnique({ where: { id: categoryId } });
    if (!cat) throw new NotFoundException('Category not found');
    const entries: { roleId: string | null; pct: number | null }[] = [];
    if (body.base !== undefined) entries.push({ roleId: null, pct: body.base });
    for (const r of body.roles || []) entries.push({ roleId: r.roleId, pct: r.marginPercent });
    for (const e of entries) {
      if (e.pct === null) continue;
      if (typeof e.pct !== 'number' || !Number.isFinite(e.pct)) throw new BadRequestException('Margin must be a number');
      if (e.pct <= -100) throw new BadRequestException('Margin must be more than -100%');
      if (e.pct > 10000) throw new BadRequestException('Margin is too large');
    }
    if (entries.length === 0) throw new BadRequestException('Nothing to change');
    const roleIds = entries.map((e) => e.roleId).filter(Boolean) as string[];
    if (roleIds.length) {
      const found = await this.prisma.role.count({ where: { id: { in: roleIds } } });
      if (found !== new Set(roleIds).size) throw new NotFoundException('Role not found');
    }

    await this.prisma.$transaction(async (tx) => {
      for (const e of entries) {
        // roleId is nullable, so this is a find-then-write rather than a compound-unique upsert.
        await tx.categoryMargin.deleteMany({ where: { categoryId, roleId: e.roleId } });
        if (e.pct !== null) await tx.categoryMargin.create({ data: { categoryId, roleId: e.roleId, marginPercent: round2(e.pct) } });
      }
    });

    const tree = await this.loadTree();
    const ids = this.subtreeIds(tree.children, categoryId);
    const products = await this.prisma.product.findMany({ where: { categoryId: { in: ids } }, select: { id: true } });
    const result = await this.repriceProducts(products.map((p) => p.id));
    return { ...result, productCount: products.length };
  }

  /**
   * Reprice products from their cost price and the margins their main category resolves to.
   * Prices without a margin, or products without a cost price, are left unchanged.
   * Quantity tiers (product tiers and each role's tiers) move with their base price, keeping their
   * discount relative to it.
   */
  async repriceProducts(productIds: string[]) {
    let repriced = 0;
    let skippedNoCost = 0;
    if (!productIds.length) return { repriced, skippedNoCost };
    const tree = await this.loadTree();
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds } },
      select: {
        id: true, categoryId: true, unitPrice: true, costPrice: true, hasVariants: true, moq: true,
        variants: { where: LIVE_VARIANTS_WHERE, select: { id: true, price: true, costPrice: true, isActive: true } },
        tierPrices: { select: { id: true, price: true } },
        rolePrices: { orderBy: { minQty: 'asc' }, select: { id: true, roleId: true, price: true, minQty: true } },
      },
    });

    for (const p of products) {
      const eff = this.effectiveFor(tree, p.categoryId);
      if (eff.size === 0) continue;
      const cost = p.costPrice != null ? Number(p.costPrice) : null;
      const useVariants = p.hasVariants && p.variants.length > 0;
      let changed = false;

      await this.prisma.$transaction(async (tx) => {
        // ── Normal selling price ──
        const base = eff.get(BASE);
        let variantRows = p.variants.map((v) => ({ ...v, price: Number(v.price), cost: v.costPrice != null ? Number(v.costPrice) : cost }));
        if (base) {
          if (useVariants) {
            for (const v of variantRows) {
              if (v.cost == null) continue;
              const np = priceFromMargin(v.cost, base.marginPercent);
              if (np !== v.price) {
                await tx.productVariant.update({ where: { id: v.id }, data: { price: np } });
                v.price = np;
                changed = true;
              }
            }
            if (changed) await syncProductFromVariants(tx, p.id);
          } else if (cost != null) {
            const old = Number(p.unitPrice);
            const np = priceFromMargin(cost, base.marginPercent);
            if (np !== old) {
              await tx.product.update({ where: { id: p.id }, data: { unitPrice: np } });
              // Bulk tiers keep their discount relative to the unit price.
              if (old > 0) for (const t of p.tierPrices) await tx.tierPrice.update({ where: { id: t.id }, data: { price: round2(Number(t.price) * (np / old)) } });
              changed = true;
            }
          }
        }

        // ── Role prices ──
        const refCost = useVariants
          ? this.referenceCost(variantRows.map((v) => ({ isActive: v.isActive, price: v.price, costPrice: v.cost })), cost)
          : cost;
        for (const [key, m] of eff) {
          if (key === BASE || refCost == null) continue;
          const np = priceFromMargin(refCost, m.marginPercent);
          const rows = p.rolePrices.filter((r) => r.roleId === key);
          if (rows.length === 0) {
            await tx.rolePrice.create({ data: { productId: p.id, roleId: key, price: np, minQty: Math.max(1, p.moq || 1) } });
            changed = true;
            continue;
          }
          const old = Number(rows[0].price);
          if (np === old) continue;
          const ratio = old > 0 ? np / old : 1;
          for (const [i, r] of rows.entries()) {
            await tx.rolePrice.update({ where: { id: r.id }, data: { price: i === 0 ? np : round2(Number(r.price) * ratio) } });
          }
          changed = true;
        }
      });

      const hasCost = cost != null || (useVariants && p.variants.some((v) => v.costPrice != null));
      if (!hasCost) skippedNoCost++;
      else if (changed) repriced++;
    }
    return { repriced, skippedNoCost };
  }
}
