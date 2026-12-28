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
interface TaxRuleLite { rate: number; productIds: string[]; categoryIds: string[]; roles: string[] }

/**
 * GST % for a product, as checkout charges it: every matching rule adds its rate. A rule with no products
 * or categories matches everything; a rule for some roles only counts for those roles (none = all buyers).
 */
function gstRateFor(rules: TaxRuleLite[], productId: string, categoryId: string | null, roleName?: string) {
  const role = (roleName || '').toLowerCase();
  const total = rules.reduce((sum, r) => {
    if (r.roles.length && !(role && r.roles.includes(role))) return sum;
    const scoped = r.productIds.length > 0 || r.categoryIds.length > 0;
    const hit = !scoped || r.productIds.includes(productId) || (!!categoryId && r.categoryIds.includes(categoryId));
    return hit ? sum + r.rate : sum;
  }, 0);
  return Math.round(total * 1000) / 1000;
}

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

  /** What getView and the price editor read for each product. */
  private readonly productSelect = {
    id: true, title: true, sku: true, thumbnail: true, status: true, unitPrice: true, costPrice: true, priceManual: true, hasVariants: true,
    variantOptions: true, categoryId: true, moq: true, inventoryQuantity: true, reservedQuantity: true,
    variants: { where: LIVE_VARIANTS_WHERE, orderBy: { position: 'asc' as const }, select: { id: true, sku: true, options: true, price: true, costPrice: true, priceManual: true, isActive: true, inventoryQuantity: true, reservedQuantity: true } },
    rolePrices: { where: { isActive: true }, orderBy: { minQty: 'asc' as const }, select: { roleId: true, price: true, minQty: true, priceManual: true } },
  };

  /** One product row: cost, prices (normal, per variant, per role), the margin each follows and whether it was typed by hand. */
  private buildRow(p: any, tree: Awaited<ReturnType<CategoryMarginsService['loadTree']>>, roles: { id: string; name?: string }[], taxRules: TaxRuleLite[] = []) {
    const eff = this.effectiveFor(tree, p.categoryId);
    const cost = p.costPrice != null ? Number(p.costPrice) : null;
    const price = Number(p.unitPrice);
    const base = eff.get(BASE) ?? null;
    const variants = p.variants.map((v: any) => {
      const vCost = v.costPrice != null ? Number(v.costPrice) : cost;
      return {
        id: v.id, sku: v.sku, label: variantLabel(v.options as any, p.variantOptions as any), isActive: v.isActive,
        price: Number(v.price), costPrice: vCost, ownCost: v.costPrice != null, margin: marginOf(Number(v.price), vCost),
        priceManual: v.priceManual, marginPrice: base && vCost != null ? priceFromMargin(vCost, base.marginPercent) : null,
        stock: v.inventoryQuantity ?? 0, reserved: v.reservedQuantity ?? 0,
      };
    });
    const useVariants = p.hasVariants && variants.length > 0;
    // For a variant product the reference is the variant that sets the product's (lowest) price.
    const refCost = useVariants ? this.referenceCost(variants, cost) : cost;
    const roleRows = new Map<string, { price: number; manual: boolean }>();
    for (const rp of p.rolePrices) {
      const cur = roleRows.get(rp.roleId);
      if (!cur) roleRows.set(rp.roleId, { price: Number(rp.price), manual: rp.priceManual });
      else if (rp.priceManual) cur.manual = true;
    }
    return {
      id: p.id, title: p.title, sku: p.sku, thumbnail: p.thumbnail, status: p.status, hasVariants: useVariants,
      categoryId: p.categoryId, categoryName: p.categoryId ? tree.byId.get(p.categoryId)?.name ?? null : null,
      costPrice: refCost, price, margin: marginOf(price, refCost),
      // Stock on hand and the part held by open orders (available = stock − reserved).
      stock: p.inventoryQuantity ?? 0, reserved: p.reservedQuantity ?? 0,
      // GST % the storefront adds to this product's price (from the active GST rules), for all buyers.
      gstRate: gstRateFor(taxRules, p.id, p.categoryId),
      followsMargin: base,
      priceManual: !useVariants && p.priceManual,
      marginPrice: !useVariants && base && cost != null ? priceFromMargin(cost, base.marginPercent) : null,
      variants,
      roles: roles.map((r) => {
        const rp = roleRows.get(r.id);
        const m = eff.get(r.id) ?? null;
        return {
          roleId: r.id, price: rp?.price ?? null, margin: rp ? marginOf(rp.price, refCost) : null, followsMargin: m,
          gstRate: gstRateFor(taxRules, p.id, p.categoryId, r.name),
          priceManual: !!rp?.manual, marginPrice: m && refCost != null ? priceFromMargin(refCost, m.marginPercent) : null,
        };
      }),
    };
  }

  /** Active GST rules that apply everywhere (a delivery-state rule can't be shown on a price). */
  private async taxRules(): Promise<TaxRuleLite[]> {
    const now = new Date();
    const startOfToday = new Date(now); startOfToday.setHours(0, 0, 0, 0);
    const rules = await this.prisma.dynamicRule.findMany({
      where: { type: 'TAX_RULE', isActive: true, AND: [{ OR: [{ startDate: null }, { startDate: { lte: now } }] }, { OR: [{ endDate: null }, { endDate: { gte: startOfToday } }] }] },
      select: { conditions: true, actions: true },
    });
    return rules
      .map((r) => ({ c: (r.conditions || {}) as Record<string, any>, a: (r.actions || {}) as Record<string, any> }))
      .filter(({ c, a }) => !c.region && Number(a.taxRate) > 0)
      .map(({ c, a }) => ({
        rate: Number(a.taxRate),
        productIds: Array.isArray(c.productIds) ? c.productIds : [],
        categoryIds: Array.isArray(c.categoryIds) ? c.categoryIds : [],
        roles: (Array.isArray(c.roleIds) ? c.roleIds : []).map((x: any) => String(x).toLowerCase()),
      }));
  }

  private buyerRoles() {
    return this.prisma.role.findMany({ where: { name: { not: 'ADMIN' } }, orderBy: { name: 'asc' }, select: { id: true, name: true, label: true, color: true } });
  }

  /**
   * Everything the admin category page needs: the path, subcategories, the margins set here and the
   * ones inherited from parents, and every product whose main category is this one or below it, with
   * cost, prices and margins (normal and per role).
   */
  async getView(categoryId: string) {
    const tree = await this.loadTree();
    const cat = tree.byId.get(categoryId);
    if (!cat) throw new NotFoundException('Category not found');
    const roles = await this.buyerRoles();
    const own = tree.marginMap.get(categoryId) || new Map<MarginKey, number>();
    const inherited = this.effectiveFor(tree, cat.parentId);
    const ids = this.subtreeIds(tree.children, categoryId);

    const products = await this.prisma.product.findMany({ where: { categoryId: { in: ids } }, orderBy: { title: 'asc' }, select: this.productSelect });
    const taxRules = await this.taxRules();
    const productRows = products.map((p) => this.buildRow(p, tree, roles, taxRules));

    const path = this.ancestry(tree.byId, categoryId).reverse().map((c) => ({ id: c.id, name: c.name, handle: c.handle }));
    const childIds = tree.children.get(categoryId) || [];
    const childCats = childIds.length
      ? await this.prisma.category.findMany({ where: { id: { in: childIds } }, orderBy: { rank: 'asc' } })
      : [];
    const full = await this.prisma.category.findUnique({ where: { id: categoryId } });

    return {
      category: full,
      path,
      children: childCats.map((c) => {
        const sub = new Set(this.subtreeIds(tree.children, c.id));
        const ownM = tree.marginMap.get(c.id);
        return {
          ...c,
          productCount: products.filter((p) => p.categoryId && sub.has(p.categoryId)).length,
          childCount: (tree.children.get(c.id) || []).length,
          ownMargins: ownM ? [...ownM].map(([key, marginPercent]) => ({ key, marginPercent })) : [],
        };
      }),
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

  /** Margin entries from a request, checked. */
  private async parseEntries(body: { base?: number | null; roles?: { roleId: string; marginPercent: number | null }[] }) {
    const entries: { key: MarginKey; roleId: string | null; pct: number | null }[] = [];
    if (body.base !== undefined) entries.push({ key: BASE, roleId: null, pct: body.base });
    for (const r of body.roles || []) entries.push({ key: r.roleId, roleId: r.roleId, pct: r.marginPercent });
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
    return entries;
  }

  /** Subcategories (any depth) of a category, checked against the ids the admin picked. */
  private pickedSubcategories(tree: Awaited<ReturnType<CategoryMarginsService['loadTree']>>, categoryId: string, applyTo?: string[]) {
    const below = new Set(this.subtreeIds(tree.children, categoryId).filter((id) => id !== categoryId));
    const picked = [...new Set(applyTo || [])];
    if (picked.some((id) => !below.has(id))) throw new BadRequestException('A chosen subcategory is not inside this category');
    return { below, picked };
  }

  /** The margin tree as it would be after the change (nothing is saved). */
  private simulate(tree: Awaited<ReturnType<CategoryMarginsService['loadTree']>>, categoryId: string, entries: { key: MarginKey; pct: number | null }[], picked: string[]) {
    const marginMap = new Map([...tree.marginMap].map(([k, v]) => [k, new Map(v)]));
    const own = marginMap.get(categoryId) || new Map<MarginKey, number>();
    for (const e of entries) e.pct === null ? own.delete(e.key) : own.set(e.key, round2(e.pct));
    marginMap.set(categoryId, own);
    // Picked subcategories give up their own margin for these prices, so they follow this category.
    for (const id of picked) for (const e of entries) marginMap.get(id)?.delete(e.key);
    return { ...tree, marginMap };
  }

  /**
   * Before saving a margin change: the subcategories that set their own margin for the changed prices
   * (the admin chooses which of them should follow the new margin), and every price that would change,
   * with prices typed by hand marked (the admin chooses which of those to replace).
   */
  async previewMargins(categoryId: string, body: { base?: number | null; roles?: { roleId: string; marginPercent: number | null }[]; applyTo?: string[] }) {
    const tree = await this.loadTree();
    if (!tree.byId.has(categoryId)) throw new NotFoundException('Category not found');
    const entries = await this.parseEntries(body);
    const { below, picked } = this.pickedSubcategories(tree, categoryId, body.applyTo);
    const roles = await this.buyerRoles();
    const keyLabel = (k: MarginKey) => (k === BASE ? 'All buyers' : roles.find((r) => r.id === k)?.label || 'Role');

    const overrides = [...below]
      .map((id) => {
        const own = tree.marginMap.get(id);
        const keys = entries.filter((e) => own?.has(e.key)).map((e) => ({ key: e.key, label: keyLabel(e.key), marginPercent: own!.get(e.key)! }));
        if (!keys.length) return null;
        const path = this.ancestry(tree.byId, id).reverse();
        const from = path.findIndex((c) => c.id === categoryId);
        return { id, name: tree.byId.get(id)!.name, path: path.slice(from + 1).map((c) => c.name.trim()).join(' › '), margins: keys };
      })
      .filter(Boolean);

    const sim = this.simulate(tree, categoryId, entries, picked);
    const ids = this.subtreeIds(tree.children, categoryId);
    const products = await this.prisma.product.findMany({ where: { categoryId: { in: ids } }, select: this.repriceSelect });
    const { changes, skippedNoCost } = this.plan(products, sim, roles);
    return {
      overrides,
      followingCount: below.size - overrides.length,
      changes,
      summary: { products: new Set(changes.map((c) => c.productId)).size, prices: changes.length, manual: changes.filter((c) => c.manual).length, skippedNoCost },
    };
  }

  /**
   * Set (number) or clear (null) this category's margins, make the picked subcategories follow them,
   * and reprice every product under it. Prices typed by hand are only replaced when listed in replace.
   */
  async setMargins(categoryId: string, body: { base?: number | null; roles?: { roleId: string; marginPercent: number | null }[]; applyTo?: string[]; replace?: string[] }) {
    const tree = await this.loadTree();
    if (!tree.byId.has(categoryId)) throw new NotFoundException('Category not found');
    const entries = await this.parseEntries(body);
    const { picked } = this.pickedSubcategories(tree, categoryId, body.applyTo);

    await this.prisma.$transaction(async (tx) => {
      for (const e of entries) {
        // roleId is nullable, so this is a find-then-write rather than a compound-unique upsert.
        await tx.categoryMargin.deleteMany({ where: { categoryId, roleId: e.roleId } });
        if (e.pct !== null) await tx.categoryMargin.create({ data: { categoryId, roleId: e.roleId, marginPercent: round2(e.pct) } });
      }
      if (picked.length) {
        for (const e of entries) await tx.categoryMargin.deleteMany({ where: { categoryId: { in: picked }, roleId: e.roleId } });
      }
    });

    const ids = this.subtreeIds(tree.children, categoryId);
    const products = await this.prisma.product.findMany({ where: { categoryId: { in: ids } }, select: { id: true } });
    const result = await this.repriceProducts(products.map((p) => p.id), body.replace || []);
    return { ...result, kept: result.kept.length, productCount: products.length, subcategoriesUpdated: picked.length };
  }

  private readonly repriceSelect = {
    id: true, title: true, categoryId: true, unitPrice: true, costPrice: true, priceManual: true, hasVariants: true, moq: true, variantOptions: true,
    variants: { where: LIVE_VARIANTS_WHERE, select: { id: true, options: true, price: true, costPrice: true, priceManual: true, isActive: true } },
    tierPrices: { select: { id: true, price: true } },
    rolePrices: { orderBy: { minQty: 'asc' as const }, select: { id: true, roleId: true, price: true, minQty: true, priceManual: true } },
  };

  /**
   * Every price the margins would change: the normal price (or each variant's) and each role's price.
   * Products without a cost price, and prices with no margin, are left alone.
   */
  private plan(products: any[], tree: Awaited<ReturnType<CategoryMarginsService['loadTree']>>, roles: { id: string; label: string }[]) {
    const changes: PriceChange[] = [];
    let skippedNoCost = 0;
    for (const p of products) {
      const eff = this.effectiveFor(tree, p.categoryId);
      if (eff.size === 0) continue;
      const cost = p.costPrice != null ? Number(p.costPrice) : null;
      const useVariants = p.hasVariants && p.variants.length > 0;
      const hasCost = cost != null || (useVariants && p.variants.some((v: any) => v.costPrice != null));
      if (!hasCost) { skippedNoCost++; continue; }
      const base = eff.get(BASE);
      const variantRows = p.variants.map((v: any) => ({ ...v, price: Number(v.price), cost: v.costPrice != null ? Number(v.costPrice) : cost }));
      if (base) {
        if (useVariants) {
          for (const v of variantRows) {
            if (v.cost == null) continue;
            const np = priceFromMargin(v.cost, base.marginPercent);
            if (np === v.price) continue;
            changes.push({
              key: `${p.id}:variant:${v.id}`, productId: p.id, productTitle: p.title, kind: 'variant', variantId: v.id,
              label: `All buyers · ${variantLabel(v.options as any, p.variantOptions as any)}`, current: v.price, next: np,
              manual: v.priceManual, marginPercent: base.marginPercent, marginFrom: base.categoryName,
            });
            if (!v.priceManual) v.price = np;
          }
        } else if (cost != null) {
          const np = priceFromMargin(cost, base.marginPercent);
          if (np !== Number(p.unitPrice)) {
            changes.push({
              key: `${p.id}:base`, productId: p.id, productTitle: p.title, kind: 'base', label: 'All buyers',
              current: Number(p.unitPrice), next: np, manual: p.priceManual, marginPercent: base.marginPercent, marginFrom: base.categoryName,
            });
          }
        }
      }
      const refCost = useVariants
        ? this.referenceCost(variantRows.map((v: any) => ({ isActive: v.isActive, price: v.price, costPrice: v.cost })), cost)
        : cost;
      if (refCost == null) continue;
      for (const [key, m] of eff) {
        if (key === BASE) continue;
        const np = priceFromMargin(refCost, m.marginPercent);
        const rows = p.rolePrices.filter((r: any) => r.roleId === key);
        const current = rows.length ? Number(rows[0].price) : null;
        if (current === np) continue;
        changes.push({
          key: `${p.id}:role:${key}`, productId: p.id, productTitle: p.title, kind: 'role', roleId: key,
          label: roles.find((r) => r.id === key)?.label || 'Role', current, next: np,
          manual: rows.some((r: any) => r.priceManual), marginPercent: m.marginPercent, marginFrom: m.categoryName,
        });
      }
    }
    return { changes, skippedNoCost };
  }

  /** Writes planned price changes. Hand-typed prices are skipped unless their key is in replace. */
  private async applyPlan(products: any[], changes: PriceChange[], replace: Set<string>) {
    const byId = new Map(products.map((p) => [p.id, p]));
    const kept: PriceChange[] = [];
    const touched = new Set<string>();
    const byProduct = new Map<string, PriceChange[]>();
    for (const c of changes) {
      if (c.manual && !replace.has(c.key)) { kept.push(c); continue; }
      byProduct.set(c.productId, [...(byProduct.get(c.productId) || []), c]);
    }
    for (const [productId, list] of byProduct) {
      const p = byId.get(productId);
      await this.prisma.$transaction(async (tx) => {
        let variantsChanged = false;
        for (const c of list) {
          if (c.kind === 'variant') {
            await tx.productVariant.update({ where: { id: c.variantId! }, data: { price: c.next, priceManual: false } });
            variantsChanged = true;
          } else if (c.kind === 'base') {
            const old = Number(p.unitPrice);
            await tx.product.update({ where: { id: productId }, data: { unitPrice: c.next, priceManual: false } });
            // Bulk tiers keep their discount relative to the unit price.
            if (old > 0) for (const t of p.tierPrices) await tx.tierPrice.update({ where: { id: t.id }, data: { price: round2(Number(t.price) * (c.next / old)) } });
          } else {
            await this.writeRolePrice(tx, p, c.roleId!, c.next, false);
          }
        }
        if (variantsChanged) await syncProductFromVariants(tx, productId);
      });
      touched.add(productId);
    }
    return { repriced: touched.size, kept };
  }

  /** A role's base price; its quantity tiers move with it (same ratio). Creates the base row if missing. */
  private async writeRolePrice(tx: any, p: { id: string; moq?: number | null; rolePrices: { id: string; roleId: string; price: any }[] }, roleId: string, price: number, manual: boolean) {
    const rows = p.rolePrices.filter((r) => r.roleId === roleId);
    if (rows.length === 0) {
      await tx.rolePrice.create({ data: { productId: p.id, roleId, price, minQty: Math.max(1, p.moq || 1), priceManual: manual } });
      return;
    }
    const old = Number(rows[0].price);
    const ratio = old > 0 ? price / old : 1;
    for (const [i, r] of rows.entries()) {
      await tx.rolePrice.update({ where: { id: r.id }, data: { price: i === 0 ? price : round2(Number(r.price) * ratio), priceManual: manual } });
    }
  }

  /**
   * Reprice products from their cost price and the margins their main category resolves to.
   * Prices typed by hand are kept (and returned in kept) unless their key is in replace.
   * Quantity tiers (product tiers and each role's tiers) move with their base price.
   */
  async repriceProducts(productIds: string[], replace: string[] = []) {
    if (!productIds.length) return { repriced: 0, skippedNoCost: 0, kept: [] as PriceChange[] };
    const tree = await this.loadTree();
    const roles = await this.buyerRoles();
    const products = await this.prisma.product.findMany({ where: { id: { in: productIds } }, select: this.repriceSelect });
    const { changes, skippedNoCost } = this.plan(products, tree, roles);
    const { repriced, kept } = await this.applyPlan(products, changes, new Set(replace));
    return { repriced, skippedNoCost, kept };
  }

  /**
   * The admin types selling prices for one product (normal price, a variant's price, a role's price;
   * null removes a role price). Typed prices are marked as their own, so a later margin change asks
   * before replacing them. useMargin lists prices to put back on the margin ('base', 'variant:<id>', 'role:<id>').
   */
  async setProductPrices(productId: string, body: { base?: number; variants?: { id: string; price: number }[]; roles?: { roleId: string; price: number | null }[]; useMargin?: string[]; cost?: number | null; variantCosts?: { id: string; cost: number | null }[] }) {
    const p: any = await this.prisma.product.findUnique({ where: { id: productId }, select: this.repriceSelect });
    if (!p) throw new NotFoundException('Product not found');
    const okPrice = (n: any) => typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 1e9;
    const okCost = (n: any) => n === null || (typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 1e9);
    if (body.cost !== undefined && !okCost(body.cost)) throw new BadRequestException('Enter a cost price of 0 or more, or leave it empty');
    for (const v of body.variantCosts || []) {
      if (!p.variants.some((x: any) => x.id === v.id)) throw new BadRequestException('That variant is not part of this product');
      if (!okCost(v.cost)) throw new BadRequestException('Enter a variant cost price of 0 or more, or leave it empty');
    }
    const useVariants = p.hasVariants && p.variants.length > 0;
    if (body.base !== undefined) {
      if (!okPrice(body.base)) throw new BadRequestException('Enter a selling price above 0');
      if (useVariants) throw new BadRequestException('This product has variants: set the price of each variant');
    }
    for (const v of body.variants || []) {
      if (!p.variants.some((x: any) => x.id === v.id)) throw new BadRequestException('That variant is not part of this product');
      if (!okPrice(v.price)) throw new BadRequestException('Enter a variant price above 0');
    }
    const roleIds = (body.roles || []).map((r) => r.roleId);
    if (roleIds.length && (await this.prisma.role.count({ where: { id: { in: roleIds }, name: { not: 'ADMIN' } } })) !== new Set(roleIds).size) {
      throw new NotFoundException('Role not found');
    }
    for (const r of body.roles || []) if (r.price !== null && !okPrice(r.price)) throw new BadRequestException('Enter a role price above 0, or leave it empty to remove it');
    const useMargin = body.useMargin || [];
    for (const k of useMargin) {
      const [kind, id] = k.split(':');
      const ok = kind === 'base' ? !id : kind === 'variant' ? p.variants.some((x: any) => x.id === id) : kind === 'role' ? !!id : false;
      if (!ok) throw new BadRequestException('Unknown price to put back on the margin');
    }

    const costChanged = body.cost !== undefined || !!body.variantCosts?.length;
    await this.prisma.$transaction(async (tx) => {
      if (body.cost !== undefined) await tx.product.update({ where: { id: productId }, data: { costPrice: body.cost === null ? null : round2(body.cost) } });
      for (const v of body.variantCosts || []) {
        await tx.productVariant.update({ where: { id: v.id }, data: { costPrice: v.cost === null ? null : round2(v.cost) } });
      }
      if (body.base !== undefined) {
        const old = Number(p.unitPrice);
        await tx.product.update({ where: { id: productId }, data: { unitPrice: round2(body.base), priceManual: true } });
        if (old > 0) for (const t of p.tierPrices) await tx.tierPrice.update({ where: { id: t.id }, data: { price: round2(Number(t.price) * (body.base / old)) } });
      }
      for (const v of body.variants || []) {
        await tx.productVariant.update({ where: { id: v.id }, data: { price: round2(v.price), priceManual: true } });
      }
      if (body.variants?.length) await syncProductFromVariants(tx, productId);
      for (const r of body.roles || []) {
        if (r.price === null) await tx.rolePrice.deleteMany({ where: { productId, roleId: r.roleId } });
        else await this.writeRolePrice(tx, p, r.roleId, round2(r.price), true);
      }
      for (const k of useMargin) {
        const [kind, id] = k.split(':');
        if (kind === 'base') await tx.product.update({ where: { id: productId }, data: { priceManual: false } });
        else if (kind === 'variant') await tx.productVariant.update({ where: { id }, data: { priceManual: false } });
        else await tx.rolePrice.updateMany({ where: { productId, roleId: id }, data: { priceManual: false } });
      }
    });
    // A new cost price (or a price put back on the margin) reprices the product. Prices typed by hand
    // are kept and returned, so the admin is asked before they are replaced.
    const kept = useMargin.length || costChanged ? (await this.repriceProducts([productId])).kept : [];

    const tree = await this.loadTree();
    const fresh = await this.prisma.product.findUnique({ where: { id: productId }, select: this.productSelect });
    return { ...this.buildRow(fresh, tree, await this.buyerRoles(), await this.taxRules()), kept };
  }
}

/** One price a margin change would set. key: '<productId>:base' | '<productId>:variant:<id>' | '<productId>:role:<roleId>'. */
export interface PriceChange {
  key: string;
  productId: string;
  productTitle: string;
  kind: 'base' | 'variant' | 'role';
  variantId?: string;
  roleId?: string;
  label: string;
  current: number | null;
  next: number;
  manual: boolean;
  marginPercent: number;
  marginFrom: string;
}
