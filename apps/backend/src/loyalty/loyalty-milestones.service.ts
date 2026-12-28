import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_TIERS, NOT_EARNED_TYPES, LoyaltyPeriod, cleanLadder, effectiveLadderSource, finishedPeriods, hasLadder, isPeriod, periodOf, tierFor, tierLadder, tierProgress } from './tiers';
import { LIVE_VARIANTS_WHERE, variantLabel } from '../products/variant-sync';

// "Product at a special discount" (DISCOUNTED_PRODUCT) is no longer offered: a coupon does that job.
// Old milestones/claims of that type are still read and described.
export const REWARD_TYPES = ['COUPON', 'WALLET', 'FREE_PRODUCT'] as const;

/** Cart-line metadata that marks a free-product loyalty reward. `bogo` makes the cart treat it as a
 *  free line (never repriced, quantity locked, not counted towards offers or coupons). */
export const rewardLineMeta = (claimId: string, label: string) => ({ bogo: true, loyaltyReward: true, claimId, rewardLabel: label });
export const isRewardLine = (meta: unknown) => !!(meta as any)?.loyaltyReward;

export interface MilestoneInput {
  title?: string | null;
  points: number;
  repeat?: boolean;
  rewardType: string;
  valueType?: string | null;
  value?: number | null;
  minOrderValue?: number | null;
  productId?: string | null;
  variantId?: string | null;
  productQty?: number;
  validDays?: number;
  isActive?: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Per-user loyalty programme: the user's own tier ladder and milestones. A milestone is reached when
 * the user's lifetime points get to its points (or every multiple of them when it repeats); each time
 * it is reached the user can claim its reward once from their loyalty page. Lifetime points are used,
 * so spending points never takes a milestone away.
 */
@Injectable()
export class LoyaltyMilestonesService {
  constructor(private prisma: PrismaService) {}

  private async account(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new NotFoundException('User not found');
    return (
      (await this.prisma.loyaltyAccount.findUnique({ where: { userId } })) ??
      this.prisma.loyaltyAccount.create({ data: { userId } })
    );
  }

  /** How many times a milestone has been reached at this many lifetime points. */
  private reachedCount(m: { points: number; repeat: boolean }, lifetime: number) {
    if (m.points <= 0) return 0;
    return m.repeat ? Math.floor(lifetime / m.points) : lifetime >= m.points ? 1 : 0;
  }

  /** Short human description of a reward, e.g. "₹500 wallet money" or "2 × Logitech M331 free". */
  describe(m: { rewardType: string; valueType: string | null; value: any; productQty: number; minOrderValue?: any }, productTitle?: string | null) {
    const v = m.value != null ? Number(m.value) : 0;
    const product = productTitle || 'a product';
    switch (m.rewardType) {
      case 'WALLET': return `₹${v} wallet money`;
      case 'COUPON': {
        const off = m.valueType === 'PERCENTAGE' ? `${v}% off` : `₹${v} off`;
        return `Coupon: ${off} your order${m.minOrderValue ? ` (min. order ₹${Number(m.minOrderValue)})` : ''}`;
      }
      case 'FREE_PRODUCT': return `${m.productQty} × ${product} free`;
      case 'DISCOUNTED_PRODUCT':
        return m.valueType === 'PRICE'
          ? `${m.productQty} × ${product} at ₹${v} each`
          : `${v}% off ${m.productQty} × ${product}`;
      default: return 'Reward';
    }
  }

  private async validate(input: MilestoneInput, forTier = false) {
    const bad = (m: string): never => { throw new BadRequestException(m); };
    const points = forTier ? 1 : Number(input.points);
    if (!Number.isInteger(points) || points < 1 || points > 1e9) bad('Points must be a whole number of 1 or more');
    if (!REWARD_TYPES.includes(input.rewardType as any)) bad(input.rewardType === 'DISCOUNTED_PRODUCT' ? 'Discounted-product rewards are no longer offered: give a coupon instead' : 'Choose a reward type');
    const value = input.value === null || input.value === undefined || (input.value as any) === '' ? null : Number(input.value);
    const qty = input.productQty === undefined ? 1 : Number(input.productQty);
    const validDays = input.validDays === undefined ? 90 : Number(input.validDays);
    if (!Number.isInteger(validDays) || validDays < 1 || validDays > 3650) bad('Valid for must be between 1 and 3650 days');
    const minOrder = input.minOrderValue === null || input.minOrderValue === undefined || (input.minOrderValue as any) === '' ? null : Number(input.minOrderValue);
    if (minOrder !== null && (!Number.isFinite(minOrder) || minOrder < 0)) bad('Minimum order value must be 0 or more');

    let valueType: string | null = null;
    let productId: string | null = null;
    let variantId: string | null = null;
    switch (input.rewardType) {
      case 'WALLET':
        if (value === null || !(value > 0)) bad('Enter the wallet amount');
        break;
      case 'COUPON':
        valueType = input.valueType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FLAT';
        if (value === null || !(value > 0)) bad('Enter the coupon value');
        if (valueType === 'PERCENTAGE' && value! > 100) bad('A percentage coupon can be at most 100%');
        break;
      case 'FREE_PRODUCT': {
        if (!input.productId) bad('Choose the product');
        const product = await this.prisma.product.findUnique({ where: { id: input.productId! }, select: { id: true, hasVariants: true } });
        if (!product) bad('That product no longer exists');
        productId = product!.id;
        if (input.variantId) {
          const v = await this.prisma.productVariant.findFirst({ where: { id: input.variantId, productId } });
          if (!v) bad('That variant does not belong to the product');
          variantId = v!.id;
        }
        if (!Number.isInteger(qty) || qty < 1 || qty > 10000) bad('Quantity must be a whole number of 1 or more');
        break;
      }
    }
    return {
      title: input.title?.toString().trim().slice(0, 100) || null,
      points,
      repeat: !!input.repeat,
      rewardType: input.rewardType,
      valueType,
      value: input.rewardType === 'FREE_PRODUCT' ? null : value === null ? null : round2(value),
      minOrderValue: input.rewardType === 'COUPON' && minOrder !== null ? round2(minOrder) : null,
      productId,
      variantId,
      productQty: productId ? qty : 1,
      validDays,
      isActive: input.isActive !== false,
    };
  }

  /** The user's programme: points, tier ladder and progress, milestones (with what can be claimed) and past claims. */
  async getProgram(userId: string, forCustomer = false) {
    const acct = await this.account(userId);
    const milestones = await this.prisma.loyaltyMilestone.findMany({
      where: { userId, ...(forCustomer ? { isActive: true } : {}) },
      orderBy: { points: 'asc' },
      include: {
        product: { select: { id: true, title: true, handle: true, thumbnail: true, hasVariants: true, variantOptions: true, variants: { where: { isActive: true, ...LIVE_VARIANTS_WHERE }, orderBy: { position: 'asc' }, select: { id: true, options: true } } } },
        claims: { select: { occurrence: true } },
      },
    });
    const claims = await this.prisma.loyaltyRewardClaim.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: { coupon: { select: { code: true, endDate: true, usedCount: true, maxUses: true, isActive: true } }, milestone: { select: { productId: true, variantId: true, productQty: true, product: { select: { handle: true, title: true, hasVariants: true } } } } },
    });
    // Free-product rewards: which are in the cart now, and which orders used the rest.
    const freeClaims = claims.filter((c) => c.productId);
    const freeProducts = freeClaims.length
      ? await this.prisma.product.findMany({
          where: { id: { in: [...new Set(freeClaims.map((c) => c.productId!))] } },
          select: { id: true, title: true, handle: true, thumbnail: true, hasVariants: true, variantOptions: true, variants: { where: { isActive: true, ...LIVE_VARIANTS_WHERE }, orderBy: { position: 'asc' }, select: { id: true, options: true } } },
        })
      : [];
    const inCart = new Set(await this.claimsInCart(userId));
    const usedOrders = new Map(
      (await this.prisma.order.findMany({ where: { id: { in: freeClaims.map((c) => c.orderId).filter(Boolean) as string[] } }, select: { id: true, orderNumber: true } }))
        .map((o) => [o.id, o.orderNumber.slice(0, 8).toUpperCase()]),
    );
    const lifetime = acct.lifetimePoints;
    const role = (await this.prisma.user.findUnique({ where: { id: userId }, select: { roleRel: { select: { id: true, label: true, rupeesPerPoint: true, loyaltyTiers: true } } } }))?.roleRel ?? null;
    const ladderSource = effectiveLadderSource(acct.tierThresholds, role?.loyaltyTiers);
    const progress = tierProgress(lifetime, ladderSource);
    // Keep the stored tier in step (e.g. after the user moved to a role with a different ladder).
    if (progress.current !== acct.tier) await this.prisma.loyaltyAccount.update({ where: { id: acct.id }, data: { tier: progress.current } });

    const tierRewards = await this.tierSection(userId, acct, ladderSource, forCustomer);

    return {
      tierRewards,
      points: acct.points,
      lifetimePoints: lifetime,
      walletBalance: Number(acct.walletBalance),
      tier: tierFor(lifetime, ladderSource),
      customTiers: hasLadder(acct.tierThresholds),
      // Where the ladder comes from: the user's own, their role's, or the built-in default.
      tierSource: hasLadder(acct.tierThresholds) ? 'user' : hasLadder(role?.loyaltyTiers) ? 'role' : 'default',
      roleTiers: hasLadder(role?.loyaltyTiers) ? tierLadder(role!.loyaltyTiers) : null,
      role: role ? { id: role.id, label: role.label, rupeesPerPoint: role.rupeesPerPoint != null ? Number(role.rupeesPerPoint) : null } : null,
      tiers: progress.ladder,
      nextTier: progress.next,
      pointsToNextTier: progress.pointsToNext,
      tierPercent: progress.percent,
      milestones: milestones.map((m) => {
        const reached = this.reachedCount(m, lifetime);
        const claimed = m.claims.length;
        const variant = m.variantId ? m.product?.variants.find((v) => v.id === m.variantId) : null;
        const productTitle = m.product ? `${m.product.title}${variant ? ` (${variantLabel(variant.options as any, m.product.variantOptions as any)})` : ''}` : null;
        // Next time it will be reached (for a progress bar towards it).
        const nextAt = m.repeat ? (reached + 1) * m.points : reached ? null : m.points;
        return {
          id: m.id, title: m.title, points: m.points, repeat: m.repeat, rewardType: m.rewardType, valueType: m.valueType,
          value: m.value != null ? Number(m.value) : null, minOrderValue: m.minOrderValue != null ? Number(m.minOrderValue) : null,
          productId: m.productId, variantId: m.variantId, productQty: m.productQty, validDays: m.validDays, isActive: m.isActive,
          product: m.product ? { id: m.product.id, title: m.product.title, handle: m.product.handle, thumbnail: m.product.thumbnail } : null,
          productTitle,
          reward: this.describe(m, productTitle),
          // A free product with no fixed variant: the user picks one when claiming.
          variantChoices: m.rewardType === 'FREE_PRODUCT' && !m.variantId && m.product?.hasVariants
            ? m.product.variants.map((v) => ({ id: v.id, label: variantLabel(v.options as any, m.product!.variantOptions as any) }))
            : [],
          reachedCount: reached,
          claimedCount: claimed,
          claimable: m.isActive ? Math.max(0, reached - claimed) : 0,
          nextAt,
          pointsToNext: nextAt != null ? Math.max(0, nextAt - lifetime) : 0,
        };
      }),
      claims: claims.map((c) => ({
        id: c.id, occurrence: c.occurrence, summary: c.summary, createdAt: c.createdAt,
        walletAmount: c.walletAmount != null ? Number(c.walletAmount) : null,
        coupon: c.coupon ? { code: c.coupon.code, endDate: c.coupon.endDate, used: c.coupon.maxUses != null && c.coupon.usedCount >= c.coupon.maxUses, expired: new Date(c.coupon.endDate) < new Date() } : null,
        product: !c.productId && c.milestone?.productId && c.milestone.product ? { id: c.milestone.productId, variantId: c.milestone.variantId, qty: c.milestone.productQty, hasVariants: c.milestone.product.hasVariants, handle: c.milestone.product.handle, title: c.milestone.product.title } : null,
        // Free product added to the cart for ₹0: in the cart, ready to add again, or used by an order (for good).
        free: c.productId ? (() => {
          const p = freeProducts.find((x) => x.id === c.productId);
          const v = c.variantId ? p?.variants.find((x) => x.id === c.variantId) : null;
          return {
            productId: c.productId, variantId: c.variantId, quantity: c.quantity ?? 1,
            title: p ? `${p.title}${v ? ` (${variantLabel(v.options as any, p.variantOptions as any)})` : ''}` : 'Product no longer available',
            handle: p?.handle ?? null, thumbnail: p?.thumbnail ?? null,
            state: c.orderId ? 'used' : inCart.has(c.id) ? 'in_cart' : 'available',
            orderId: c.orderId, orderNumber: c.orderId ? usedOrders.get(c.orderId) ?? null : null, usedAt: c.usedAt,
            variantChoices: !c.orderId && p?.hasVariants && !c.milestone?.variantId ? p.variants.map((x) => ({ id: x.id, label: variantLabel(x.options as any, p.variantOptions as any) })) : [],
          };
        })() : null,
      })),
    };
  }

  /** Replace the user's tier ladder (null = back to their role's ladder, or the default). Recomputes their tier. */
  async setTiers(userId: string, tiers: { name: string; points: number }[] | null) {
    const acct = await this.account(userId);
    let value: Prisma.InputJsonValue | typeof Prisma.JsonNull = Prisma.JsonNull;
    if (tiers !== null) {
      try { value = cleanLadder(tiers) as any; } catch (e: any) { throw new BadRequestException(e.message); }
    }
    const roleTiers = (await this.prisma.user.findUnique({ where: { id: userId }, select: { roleRel: { select: { loyaltyTiers: true } } } }))?.roleRel?.loyaltyTiers;
    await this.prisma.loyaltyAccount.update({
      where: { id: acct.id },
      data: { tierThresholds: value, tier: tierFor(acct.lifetimePoints, effectiveLadderSource(value === Prisma.JsonNull ? null : value, roleTiers)) },
    });
    return this.getProgram(userId);
  }

  // ── Role-level loyalty settings ──

  /** A role's points rate and default tier ladder, with how many of its users follow that ladder. */
  async getRoleLoyalty(roleId: string) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId }, select: { id: true, name: true, label: true, color: true, rupeesPerPoint: true, loyaltyTiers: true, loyaltyProgram: true, loyaltyPeriod: true, loyaltyPeriodStart: true } });
    if (!role) throw new NotFoundException('Role not found');
    const [userCount, ownLadder] = await Promise.all([
      this.prisma.user.count({ where: { roleId } }),
      this.prisma.loyaltyAccount.count({ where: { user: { roleId }, NOT: { tierThresholds: { equals: Prisma.AnyNull } } } }),
    ]);
    return {
      role: { id: role.id, name: role.name, label: role.label, color: role.color },
      rupeesPerPoint: role.rupeesPerPoint != null ? Number(role.rupeesPerPoint) : null,
      tiers: hasLadder(role.loyaltyTiers) ? tierLadder(role.loyaltyTiers) : null,
      defaultTiers: DEFAULT_TIERS,
      userCount,
      usersWithOwnTiers: ownLadder,
      program: role.loyaltyProgram === 'PERIODIC' && isPeriod(role.loyaltyPeriod) ? 'PERIODIC' : 'PERMANENT',
      period: isPeriod(role.loyaltyPeriod) ? role.loyaltyPeriod : null,
      periodStart: role.loyaltyPeriodStart,
      currentPeriod: isPeriod(role.loyaltyPeriod) && role.loyaltyProgram === 'PERIODIC' ? periodOf(new Date(), role.loyaltyPeriod) : null,
      tierRewards: (await this.prisma.loyaltyTierReward.findMany({
        where: { roleId },
        orderBy: { createdAt: 'asc' },
        include: { product: { select: { id: true, title: true, handle: true, thumbnail: true, hasVariants: true, variantOptions: true, variants: { where: { isActive: true, ...LIVE_VARIANTS_WHERE }, orderBy: { position: 'asc' }, select: { id: true, options: true } } } } },
      })).map((r) => this.tierRewardView(r)),
    };
  }

  /**
   * Sets a role's points rate (rupees per point; null = no points per rupee) and/or its default tier
   * ladder (null = the built-in ladder). Users without their own ladder get their tier worked out again.
   */
  async setRoleLoyalty(roleId: string, input: { rupeesPerPoint?: number | null; tiers?: { name: string; points: number }[] | null }) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId }, select: { id: true } });
    if (!role) throw new NotFoundException('Role not found');
    const data: Prisma.RoleUpdateInput = {};
    if (input.rupeesPerPoint !== undefined) {
      if (input.rupeesPerPoint === null) data.rupeesPerPoint = null;
      else {
        const r = Number(input.rupeesPerPoint);
        if (!Number.isFinite(r) || r <= 0 || r > 10_000_000) throw new BadRequestException('Rupees per point must be more than 0');
        data.rupeesPerPoint = round2(r);
      }
    }
    let tiersChanged = false;
    if (input.tiers !== undefined) {
      tiersChanged = true;
      if (input.tiers === null) data.loyaltyTiers = Prisma.JsonNull;
      else {
        try { data.loyaltyTiers = cleanLadder(input.tiers) as any; } catch (e: any) { throw new BadRequestException(e.message); }
      }
    }
    const updated = await this.prisma.role.update({ where: { id: roleId }, data, select: { loyaltyTiers: true } });
    if (tiersChanged) {
      // Users following the role's ladder move to the tier it now gives them.
      const accounts = await this.prisma.loyaltyAccount.findMany({ where: { user: { roleId } }, select: { id: true, lifetimePoints: true, tier: true, tierThresholds: true } });
      for (const a of accounts) {
        if (hasLadder(a.tierThresholds)) continue;
        const tier = tierFor(a.lifetimePoints, effectiveLadderSource(null, updated.loyaltyTiers));
        if (tier !== a.tier) await this.prisma.loyaltyAccount.update({ where: { id: a.id }, data: { tier } });
      }
    }
    return this.getRoleLoyalty(roleId);
  }

  async createMilestone(userId: string, input: MilestoneInput) {
    await this.account(userId);
    const data = await this.validate(input);
    await this.prisma.loyaltyMilestone.create({ data: { ...data, userId } });
    return this.getProgram(userId);
  }

  async updateMilestone(id: string, input: MilestoneInput) {
    const m = await this.prisma.loyaltyMilestone.findUnique({ where: { id } });
    if (!m) throw new NotFoundException('Milestone not found');
    const data = await this.validate(input);
    await this.prisma.loyaltyMilestone.update({ where: { id }, data });
    return this.getProgram(m.userId);
  }

  /** Deleting a milestone keeps the rewards already claimed from it (their coupons stay usable). */
  /** Deletes a milestone. Rewards already claimed from it stay with the user (coupon, wallet money, free product). */
  async deleteMilestone(id: string) {
    const m = await this.prisma.loyaltyMilestone.findUnique({ where: { id } });
    if (!m) throw new NotFoundException('Milestone not found');
    await this.prisma.loyaltyMilestone.delete({ where: { id } });
    return this.getProgram(m.userId);
  }

  // ── Tier rewards and programmes (permanent / periodic) ──

  /** The programme that applies to a user: their own setting, else their role's (default permanent). */
  private async programFor(userId: string, acct: { loyaltyProgram: string | null; loyaltyPeriod: string | null; loyaltyPeriodStart: Date | null; createdAt: Date }) {
    const role = (await this.prisma.user.findUnique({ where: { id: userId }, select: { roleRel: { select: { id: true, loyaltyProgram: true, loyaltyPeriod: true, loyaltyPeriodStart: true, createdAt: true } } } }))?.roleRel ?? null;
    const own = !!acct.loyaltyProgram;
    const program = (own ? acct.loyaltyProgram : role?.loyaltyProgram) === 'PERIODIC' ? 'PERIODIC' : 'PERMANENT';
    const rawPeriod = own ? acct.loyaltyPeriod : role?.loyaltyPeriod;
    const period: LoyaltyPeriod | null = program === 'PERIODIC' && isPeriod(rawPeriod) ? rawPeriod : null;
    const start = (own ? acct.loyaltyPeriodStart : role?.loyaltyPeriodStart) ?? (own ? acct.createdAt : role?.createdAt) ?? new Date();
    return { program: period ? 'PERIODIC' as const : 'PERMANENT' as const, period, start, source: own ? 'user' as const : role ? 'role' as const : 'default' as const, roleId: role?.id ?? null };
  }

  /** Tier rewards for a user: their own if any were set for them, else their role's. */
  private async tierRewardsFor(userId: string, roleId: string | null, onlyActive: boolean) {
    const include = { product: { select: { id: true, title: true, handle: true, thumbnail: true, hasVariants: true, variantOptions: true, variants: { where: { isActive: true, ...LIVE_VARIANTS_WHERE }, orderBy: { position: 'asc' as const }, select: { id: true, options: true } } } } };
    const where = onlyActive ? { isActive: true } : {};
    const own = await this.prisma.loyaltyTierReward.findMany({ where: { userId, ...where }, include, orderBy: { createdAt: 'asc' } });
    const anyOwn = own.length > 0 || (onlyActive && (await this.prisma.loyaltyTierReward.count({ where: { userId } })) > 0);
    if (anyOwn || !roleId) return { source: anyOwn ? 'user' as const : 'none' as const, rewards: own };
    const rewards = await this.prisma.loyaltyTierReward.findMany({ where: { roleId, ...where }, include, orderBy: { createdAt: 'asc' } });
    return { source: 'role' as const, rewards };
  }

  /** Points earned between two dates (spending points and reward records don't count; reversals do). */
  private async pointsBetween(accountId: string, start: Date, end: Date) {
    const agg = await this.prisma.loyaltyTransaction.aggregate({
      where: { accountId, createdAt: { gte: start, lt: end }, type: { notIn: NOT_EARNED_TYPES } },
      _sum: { points: true },
    });
    return Math.max(0, agg._sum.points ?? 0);
  }

  private tierRewardView(r: any) {
    const variant = r.variantId ? r.product?.variants.find((v: any) => v.id === r.variantId) : null;
    const productTitle = r.product ? `${r.product.title}${variant ? ` (${variantLabel(variant.options as any, r.product.variantOptions as any)})` : ''}` : null;
    return {
      id: r.id, tierName: r.tierName, title: r.title, rewardType: r.rewardType, valueType: r.valueType,
      value: r.value != null ? Number(r.value) : null, minOrderValue: r.minOrderValue != null ? Number(r.minOrderValue) : null,
      productId: r.productId, variantId: r.variantId, productQty: r.productQty, validDays: r.validDays, isActive: r.isActive,
      roleId: r.roleId, userId: r.userId, productTitle, reward: this.describe(r, productTitle),
      variantChoices: r.rewardType === 'FREE_PRODUCT' && !r.variantId && r.product?.hasVariants
        ? r.product.variants.map((v: any) => ({ id: v.id, label: variantLabel(v.options as any, r.product.variantOptions as any) }))
        : [],
    };
  }

  /**
   * Tier rewards with what the user can claim. Permanent: each reached tier's rewards, once. Periodic: for every
   * finished period, the rewards of the highest tier reached in it (only that tier), plus progress in the current one.
   */
  private async tierSection(userId: string, acct: any, ladderSource: unknown, forCustomer: boolean) {
    const prog = await this.programFor(userId, acct);
    const { source, rewards } = await this.tierRewardsFor(userId, prog.roleId, forCustomer);
    const ladder = tierLadder(ladderSource);
    const rank = new Map(ladder.map((t, i) => [t.name, i]));
    const claims = await this.prisma.loyaltyRewardClaim.findMany({ where: { userId, tierRewardId: { not: null } }, select: { tierRewardId: true, periodKey: true } });
    const claimed = new Set(claims.map((c) => `${c.tierRewardId}|${c.periodKey}`));
    const views = rewards.map((r) => this.tierRewardView(r));
    const base = { program: prog.program, period: prog.period, programSource: prog.source, rewardSource: source, rewards: views };

    if (prog.program === 'PERMANENT') {
      const reachedIdx = rank.get(tierFor(acct.lifetimePoints, ladderSource)) ?? 0;
      return {
        ...base, current: null, periods: [],
        rewards: views.map((v) => {
          const idx = rank.get(v.tierName);
          const reached = idx !== undefined && idx <= reachedIdx;
          const isClaimed = claimed.has(`${v.id}|ALL`);
          return { ...v, inLadder: idx !== undefined, reached, claimed: isClaimed, claimable: v.isActive && reached && !isClaimed ? [{ periodKey: 'ALL', label: null }] : [] };
        }),
      };
    }

    const period = prog.period!;
    const now = new Date();
    const cur = periodOf(now, period);
    const curPoints = await this.pointsBetween(acct.id, cur.start, cur.end);
    const curProgress = tierProgress(curPoints, ladderSource);
    const periods = [];
    for (const p of finishedPeriods(prog.start, period, now)) {
      const pts = await this.pointsBetween(acct.id, p.start, p.end);
      const tier = pts > 0 ? tierFor(pts, ladderSource) : null;
      const tierRewards = tier ? views.filter((v) => v.tierName === tier && v.isActive) : [];
      periods.push({
        key: p.key, label: p.label, start: p.start, end: p.end, points: pts, tier,
        rewards: tierRewards.map((v) => ({ id: v.id, reward: v.reward, claimed: claimed.has(`${v.id}|${p.key}`), variantChoices: v.variantChoices })),
      });
    }
    return {
      ...base,
      current: { key: cur.key, label: cur.label, start: cur.start, end: cur.end, points: curPoints, tier: curProgress.current, nextTier: curProgress.next, pointsToNext: curProgress.pointsToNext, percent: curProgress.percent },
      periods,
      rewards: views.map((v) => ({
        ...v, inLadder: rank.has(v.tierName), reached: false, claimed: false,
        claimable: periods.filter((p) => p.rewards.some((r) => r.id === v.id && !r.claimed)).map((p) => ({ periodKey: p.key, label: p.label })),
      })),
    };
  }

  /** Sets a user's own programme (program null = follow their role). */
  async setUserProgram(userId: string, input: { program: string | null; period?: string | null }) {
    const acct = await this.account(userId);
    const data = this.programData(input, acct.loyaltyPeriod, acct.loyaltyPeriodStart);
    await this.prisma.loyaltyAccount.update({ where: { id: acct.id }, data: input.program ? data : { loyaltyProgram: null, loyaltyPeriod: null, loyaltyPeriodStart: null } });
    return this.getProgram(userId);
  }

  /** Validates a programme choice; a new or changed period starts counting from today. */
  private programData(input: { program: string | null; period?: string | null }, oldPeriod: string | null, oldStart: Date | null) {
    const program = input.program === 'PERIODIC' ? 'PERIODIC' : 'PERMANENT';
    if (input.program && !['PERIODIC', 'PERMANENT'].includes(input.program)) throw new BadRequestException('Choose a permanent or a repeating programme');
    if (program === 'PERMANENT') return { loyaltyProgram: program, loyaltyPeriod: null, loyaltyPeriodStart: null };
    if (!isPeriod(input.period)) throw new BadRequestException('Choose how often the programme repeats');
    const keepStart = oldPeriod === input.period && oldStart;
    return { loyaltyProgram: program, loyaltyPeriod: input.period, loyaltyPeriodStart: keepStart ? oldStart : new Date() };
  }

  async setRoleProgram(roleId: string, input: { program: string; period?: string | null }) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId }, select: { id: true, loyaltyPeriod: true, loyaltyPeriodStart: true } });
    if (!role) throw new NotFoundException('Role not found');
    const data = this.programData(input, role.loyaltyPeriod, role.loyaltyPeriodStart);
    await this.prisma.role.update({ where: { id: roleId }, data: { loyaltyProgram: data.loyaltyProgram, loyaltyPeriod: data.loyaltyPeriod, loyaltyPeriodStart: data.loyaltyPeriodStart } });
    return this.getRoleLoyalty(roleId);
  }

  private async tierRewardData(input: MilestoneInput & { tierName?: string }) {
    const tierName = String(input.tierName ?? '').trim().toLowerCase();
    if (!tierName) throw new BadRequestException('Choose the tier');
    const { points, repeat, ...rest } = await this.validate(input, true);
    void points; void repeat;
    return { ...rest, tierName };
  }

  async createTierReward(scope: { roleId?: string; userId?: string }, input: MilestoneInput & { tierName?: string }) {
    if (scope.roleId && !(await this.prisma.role.findUnique({ where: { id: scope.roleId }, select: { id: true } }))) throw new NotFoundException('Role not found');
    if (scope.userId) await this.account(scope.userId);
    const data = await this.tierRewardData(input);
    await this.prisma.loyaltyTierReward.create({ data: { ...data, roleId: scope.roleId ?? null, userId: scope.userId ?? null } });
    return scope.roleId ? this.getRoleLoyalty(scope.roleId) : this.getProgram(scope.userId!);
  }

  async updateTierReward(id: string, input: MilestoneInput & { tierName?: string }) {
    const r = await this.prisma.loyaltyTierReward.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Tier reward not found');
    await this.prisma.loyaltyTierReward.update({ where: { id }, data: await this.tierRewardData(input) });
    return r.roleId ? this.getRoleLoyalty(r.roleId) : this.getProgram(r.userId!);
  }

  /** Deletes a tier reward; rewards already claimed from it stay with the users. */
  async deleteTierReward(id: string) {
    const r = await this.prisma.loyaltyTierReward.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Tier reward not found');
    await this.prisma.loyaltyTierReward.delete({ where: { id } });
    return r.roleId ? this.getRoleLoyalty(r.roleId) : this.getProgram(r.userId!);
  }

  /** The user claims a tier reward: once for a permanent programme, once per finished period for a periodic one. */
  async claimTierReward(userId: string, rewardId: string, periodKey: string, chosenVariantId?: string | null) {
    const acct = await this.account(userId);
    const role = (await this.prisma.user.findUnique({ where: { id: userId }, select: { roleRel: { select: { loyaltyTiers: true } } } }))?.roleRel ?? null;
    const section = await this.tierSection(userId, acct, effectiveLadderSource(acct.tierThresholds, role?.loyaltyTiers), true);
    const view = section.rewards.find((r) => r.id === rewardId);
    if (!view) throw new NotFoundException('Reward not found');
    const slot = view.claimable.find((c) => c.periodKey === (periodKey || 'ALL'));
    if (!slot) throw new BadRequestException(view.claimed || section.periods.some((p) => p.rewards.some((x) => x.id === rewardId && x.claimed && p.key === periodKey)) ? 'You have already claimed this reward' : 'This reward is not ready to claim');
    const r = await this.prisma.loyaltyTierReward.findUnique({ where: { id: rewardId }, include: { product: { select: { title: true, hasVariants: true, variantOptions: true, variants: { select: { id: true, options: true, isActive: true } } } } } });
    if (!r) throw new NotFoundException('Reward not found');
    if (r.rewardType === 'FREE_PRODUCT' && !r.productId) throw new BadRequestException('The product for this reward is no longer available. Please contact support.');
    let freeVariantId: string | null = r.variantId;
    if (r.rewardType === 'FREE_PRODUCT' && !r.variantId && r.product?.hasVariants) {
      if (!(chosenVariantId && r.product.variants.some((v) => v.id === chosenVariantId && v.isActive))) throw new BadRequestException('Choose which variant you want');
      freeVariantId = chosenVariantId!;
    }
    const variant = freeVariantId ? r.product?.variants.find((v) => v.id === freeVariantId) : null;
    const productTitle = r.product ? `${r.product.title}${variant ? ` (${variantLabel(variant.options as any, r.product.variantOptions as any)})` : ''}` : null;
    const tierLabel = r.tierName.charAt(0).toUpperCase() + r.tierName.slice(1);
    const summary = `${this.describe(r, productTitle)} — ${tierLabel} tier${slot.label ? `, ${slot.label}` : ''}`;
    let claimId = '';
    try {
      await this.prisma.$transaction(async (tx) => {
        const { couponId, walletAmount } = await this.grantReward(tx, acct.id, userId, r, summary, 'Tier reward');
        const claim = await tx.loyaltyRewardClaim.create({
          data: {
            userId, occurrence: 1, couponId, walletAmount, summary, tierRewardId: r.id, tierName: r.tierName, periodKey: slot.periodKey,
            ...(r.rewardType === 'FREE_PRODUCT' ? { productId: r.productId, variantId: freeVariantId, quantity: r.productQty } : {}),
          },
        });
        claimId = claim.id;
      });
    } catch (err: any) {
      if (err?.code === 'P2002') throw new BadRequestException('You have already claimed this reward');
      throw err;
    }
    if (r.rewardType === 'FREE_PRODUCT') {
      try {
        await this.addToCart(userId, claimId);
        return { ...(await this.getProgram(userId, true)), notice: `${productTitle} was added to your cart for free.`, addedToCart: true };
      } catch (e: any) {
        return { ...(await this.getProgram(userId, true)), notice: `Reward claimed, but it could not go into your cart yet: ${e.message}`, addedToCart: false };
      }
    }
    return this.getProgram(userId, true);
  }

  private newCode() {
    return `LOY-${randomBytes(4).toString('hex').toUpperCase()}`;
  }

  /** The user claims a reached milestone's reward (one claim per time it was reached). */
  async claim(userId: string, milestoneId: string, chosenVariantId?: string | null) {
    const m = await this.prisma.loyaltyMilestone.findUnique({
      where: { id: milestoneId },
      include: { product: { select: { title: true, hasVariants: true, variantOptions: true, variants: { select: { id: true, options: true, isActive: true } } } }, claims: { select: { occurrence: true } } },
    });
    if (!m || m.userId !== userId || !m.isActive) throw new NotFoundException('Reward not found');
    const acct = await this.account(userId);
    const reached = this.reachedCount(m, acct.lifetimePoints);
    const taken = new Set(m.claims.map((c) => c.occurrence));
    let occurrence = 0;
    for (let n = 1; n <= reached; n++) if (!taken.has(n)) { occurrence = n; break; }
    if (!occurrence) throw new BadRequestException(reached ? 'You have already claimed this reward' : `Reach ${m.points} points to claim this reward`);
    if ((m.rewardType === 'FREE_PRODUCT' || m.rewardType === 'DISCOUNTED_PRODUCT') && !m.productId) {
      throw new BadRequestException('The product for this reward is no longer available. Please contact support.');
    }

    // A free product with no fixed variant: the user chooses one of its active variants.
    let freeVariantId: string | null = m.variantId;
    if (m.rewardType === 'FREE_PRODUCT' && !m.variantId && m.product?.hasVariants) {
      const ok = chosenVariantId && m.product.variants.some((v) => v.id === chosenVariantId && v.isActive);
      if (!ok) throw new BadRequestException('Choose which variant you want');
      freeVariantId = chosenVariantId!;
    }
    const variant = freeVariantId ? m.product?.variants.find((v) => v.id === freeVariantId) : null;
    const productTitle = m.product ? `${m.product.title}${variant ? ` (${variantLabel(variant.options as any, m.product.variantOptions as any)})` : ''}` : null;
    const summary = this.describe(m, productTitle);
    const value = m.value != null ? Number(m.value) : 0;

    let claimId = '';
    try {
      await this.prisma.$transaction(async (tx) => {
        const { couponId, walletAmount } = await this.grantReward(tx, acct.id, userId, m, summary, 'Milestone reward');
        const claim = await tx.loyaltyRewardClaim.create({
          data: {
            milestoneId: m.id, userId, occurrence, couponId, walletAmount, summary,
            ...(m.rewardType === 'FREE_PRODUCT' ? { productId: m.productId, variantId: freeVariantId, quantity: m.productQty } : {}),
          },
        });
        claimId = claim.id;
      });
    } catch (err: any) {
      // Two claims at once: the unique (milestone, occurrence) lets only one through.
      if (err?.code === 'P2002') throw new BadRequestException('You have already claimed this reward');
      throw err;
    }
    if (m.rewardType === 'FREE_PRODUCT') {
      // The reward is theirs now; if it can't go into the cart right now (e.g. out of stock) they can add it later.
      try {
        await this.addToCart(userId, claimId);
        return { ...(await this.getProgram(userId, true)), notice: `${productTitle} was added to your cart for free.`, addedToCart: true };
      } catch (e: any) {
        return { ...(await this.getProgram(userId, true)), notice: `Reward claimed, but it could not go into your cart yet: ${e.message}`, addedToCart: false };
      }
    }
    return this.getProgram(userId, true);
  }


  /**
   * Gives a reward inside a transaction: wallet money is credited, a coupon is created for this user only,
   * a free product is just recorded (the claim row carries it into the cart). Used by milestones and tier rewards.
   */
  private async grantReward(
    tx: Prisma.TransactionClient, accountId: string, userId: string,
    r: { rewardType: string; valueType: string | null; value: any; minOrderValue: any; validDays: number; productId: string | null; variantId: string | null; productQty: number },
    summary: string, what: string,
  ): Promise<{ couponId: string | null; walletAmount: number | null }> {
    const acct = { id: accountId };
    const value = r.value != null ? Number(r.value) : 0;
    let couponId: string | null = null;
    let walletAmount: number | null = null;
    if (r.rewardType === 'FREE_PRODUCT') {
      // No coupon: the product goes straight into the cart for ₹0 (below).
      await tx.loyaltyTransaction.create({
        data: { accountId: acct.id, type: 'REWARD', points: 0, description: `${what}: ${summary}` },
      });
    } else if (r.rewardType === 'WALLET') {
      walletAmount = value;
      await tx.loyaltyAccount.update({ where: { id: acct.id }, data: { walletBalance: { increment: value } } });
      await tx.loyaltyTransaction.create({
        data: { accountId: acct.id, type: 'REWARD', points: 0, amount: value, description: `${what}: ${summary}` },
      });
    } else {
      const type =
        r.rewardType === 'COUPON' ? (r.valueType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FLAT')
        : r.rewardType === 'FREE_PRODUCT' ? 'PRODUCT_FREE'
        : r.valueType === 'PRICE' ? 'PRODUCT_PRICE' : 'PRODUCT_PERCENT';
      const now = new Date();
      const coupon = await tx.coupon.create({
        data: {
          code: this.newCode(),
          type,
          value: r.rewardType === 'FREE_PRODUCT' ? 0 : value,
          minOrderValue: r.minOrderValue,
          maxUses: 1,
          startDate: now,
          endDate: new Date(now.getTime() + r.validDays * 86400000),
          userId,
          productId: r.productId,
          variantId: r.variantId,
          productQty: r.productId ? r.productQty : null,
        },
      });
      couponId = coupon.id;
      await tx.loyaltyTransaction.create({
        data: { accountId: acct.id, type: 'REWARD', points: 0, description: `${what}: ${summary} (coupon ${coupon.code})` },
      });
    }
    return { couponId, walletAmount };
  }

  /** Claim ids of this user's free-product rewards that sit in their cart right now. */
  private async claimsInCart(userId: string): Promise<string[]> {
    const lines = await this.prisma.cartItem.findMany({
      where: { cart: { userId }, metadata: { path: ['loyaltyReward'], equals: true } },
      select: { metadata: true },
    });
    return lines.map((l) => (l.metadata as any)?.claimId).filter(Boolean);
  }

  /**
   * Puts a claimed free product into the user's cart at ₹0 (its quantity is fixed). Allowed again after it
   * was taken out of the cart, but never once an order has been placed with it, even a cancelled one.
   * A reward whose milestone left the variant open can switch variant here.
   */
  async addToCart(userId: string, claimId: string, variantId?: string | null) {
    await this.prisma.$transaction(async (tx) => {
      // Lock the claim so two clicks can't add it twice.
      await tx.$queryRaw`SELECT "id" FROM "LoyaltyRewardClaim" WHERE "id" = ${claimId} FOR UPDATE`;
      const claim = await tx.loyaltyRewardClaim.findUnique({ where: { id: claimId }, include: { milestone: { select: { variantId: true } } } });
      if (!claim || claim.userId !== userId || !claim.productId) throw new NotFoundException('Reward not found');
      if (claim.orderId) throw new BadRequestException('This reward has already been used in an order');
      const product = await tx.product.findUnique({
        where: { id: claim.productId },
        select: { id: true, title: true, status: true, hasVariants: true, variantOptions: true, manageInventory: true, allowBackorder: true, inventoryQuantity: true, reservedQuantity: true },
      });
      if (!product || product.status !== 'PUBLISHED') throw new BadRequestException('This product is not available right now');

      let vId = claim.variantId;
      if (variantId && variantId !== vId) {
        // Set variant on the milestone; if the milestone was deleted since, the claimed variant stays.
        if (claim.milestone ? claim.milestone.variantId : claim.variantId) throw new BadRequestException('This reward is for a set variant');
        vId = variantId;
      }
      let variant: { id: string; options: any; inventoryQuantity: number; reservedQuantity: number } | null = null;
      if (product.hasVariants) {
        if (!vId) throw new BadRequestException('Choose which variant you want');
        variant = await tx.productVariant.findFirst({ where: { id: vId, productId: product.id, isActive: true, ...LIVE_VARIANTS_WHERE }, select: { id: true, options: true, inventoryQuantity: true, reservedQuantity: true } });
        if (!variant) throw new BadRequestException('That variant is not available');
      }

      const cart = await tx.cart.upsert({ where: { userId }, update: {}, create: { userId } });
      const lines = await tx.cartItem.findMany({ where: { cartId: cart.id, productId: product.id } });
      if (lines.some((l) => (l.metadata as any)?.claimId === claim.id)) throw new BadRequestException('This reward is already in your cart');

      const qty = claim.quantity ?? 1;
      if (product.manageInventory && !product.allowBackorder) {
        const stock = variant ? variant.inventoryQuantity - variant.reservedQuantity : product.inventoryQuantity - product.reservedQuantity;
        const already = lines.filter((l) => (l.variantId || null) === (variant?.id || null)).reduce((s, l) => s + l.quantity, 0);
        if (stock < already + qty) throw new BadRequestException('This product is out of stock right now. Try again later');
      }
      if (vId !== claim.variantId) await tx.loyaltyRewardClaim.update({ where: { id: claim.id }, data: { variantId: vId } });
      const label = `${product.title}${variant ? ` (${variantLabel(variant.options as any, product.variantOptions as any)})` : ''}`;
      await tx.cartItem.create({
        data: { cartId: cart.id, productId: product.id, variantId: variant?.id ?? null, quantity: qty, unitPrice: 0, metadata: rewardLineMeta(claim.id, `Loyalty reward: ${qty} × ${label} free`) },
      });
    });
    return this.getProgram(userId, true);
  }
}
