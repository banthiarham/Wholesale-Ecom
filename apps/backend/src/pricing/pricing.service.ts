import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PricingService {
  constructor(private prisma: PrismaService) {}

  /**
   * The minimum order quantity a buyer's role has for a product, or null when there is none.
   * A role's first (lowest-quantity) price row is its base price + minimum order quantity; the rows
   * above it are quantity tiers. It replaces the product's own MOQ for that role's users.
   */
  async getRoleMoq(productId: string, userId?: string): Promise<number | null> {
    if (!userId) return null;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { roleId: true } });
    if (!user?.roleId) return null;
    const base = await this.prisma.rolePrice.findFirst({
      where: { productId, roleId: user.roleId, isActive: true },
      orderBy: { minQty: 'asc' },
    });
    return base && base.minQty > 1 ? base.minQty : null;
  }

  async calculateEffectivePrice(
    productId: string,
    quantity: number,
    userId?: string,
    variantId?: string,
  ): Promise<{
    basePrice: number;
    tierPrice: number;
    rolePrice: number | null;
    appliedRoleName: string | null;
    roleTiers: { minQty: number; price: number }[];
    /** The role's price to *display*: the tier currently reached, or (below the first tier)
     *  the lowest tier's price. Display only — finalPrice is what is actually charged. */
    roleDisplayPrice: number | null;
    /** Min quantity of the tier shown in roleDisplayPrice. */
    roleMinQty: number | null;
    /** false while the buyer is below roleMinQty, i.e. finalPrice is still the retail price. */
    roleQtyReached: boolean;
    /** The role's minimum order quantity for this product (replaces the product MOQ), or null. */
    roleMoq: number | null;
    contractPrice: number | null;
    /** The buyer's contract price to *display* (even below its min quantity) and that min quantity. */
    contractDisplayPrice: number | null;
    contractMinQty: number | null;
    /** false while the buyer is below contractMinQty, i.e. finalPrice is not the contract price yet. */
    contractQtyReached: boolean;
    seasonalDiscount: number;
    finalPrice: number;
    discountAmount: number;
    discountPercent: number;
    appliedDiscounts: string[];
    appliedRule: 'contract' | 'role' | 'tier' | 'discount' | 'base';
  }> {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: {
        tierPrices: { orderBy: { minQty: 'asc' } },
        category: true,
      },
    });

    if (!product) throw new Error('Product not found');

    // A variant is priced from its own price. Tier and contract prices are fixed per-product amounts, so they are
    // not applied to variants (a contract price for the 128 GB model must not be charged for the 256 GB one).
    // Role prices are set against the product's base price (its lowest variant price) and are scaled to each
    // variant in proportion; seasonal discounts still apply.
    let variant: { price: any } | null = null;
    if (variantId) {
      variant = await this.prisma.productVariant.findFirst({ where: { id: variantId, productId } });
      if (!variant) throw new Error('Variant not found');
    }

    const basePrice = Number(variant ? variant.price : product.unitPrice);
    const roleScale = variant && Number(product.unitPrice) > 0 ? basePrice / Number(product.unitPrice) : 1;
    const scaled = (n: number) => Math.round(n * roleScale * 100) / 100;

    // Product Tier Pricing (priority 3) — computed regardless of what wins, so the
    // UI can still show "bulk pricing available" even when a higher-priority rule applies.
    // The best applicable slab: of the tiers the quantity qualifies for, the one with the highest minimum quantity.
    const tier = [...(variant ? [] : product.tierPrices)]
      .filter((tp) => quantity >= tp.minQty && (!tp.maxQty || quantity <= tp.maxQty))
      .sort((a, b) => b.minQty - a.minQty)[0];
    const tierPrice = tier ? Number(tier.price) : basePrice;

    // Role Custom Price (priority 1, after contract) — Admin → Role-Based Pricing.
    // A role can have multiple quantity tiers per product (e.g. qty 1 -> ₹100, qty 10 ->
    // ₹90, qty 50 -> ₹80); the applicable tier is the one with the highest minQty that
    // doesn't exceed the requested quantity — same "best applicable slab" rule as Product
    // Tier Pricing above, just scoped to this buyer's role.
    let rolePrice: number | null = null;
    let appliedRoleName: string | null = null;
    let roleTiers: { minQty: number; price: number }[] = [];
    let roleDisplayPrice: number | null = null;
    let roleMinQty: number | null = null;
    let roleQtyReached = false;
    let roleMoq: number | null = null;
    let loggedInRole: string | null = null;
    if (userId) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        include: { roleRel: true },
      });
      if (user?.roleId) {
        loggedInRole = user.roleRel?.label || user.roleRel?.name || null;
        const roleTierRecords = await this.prisma.rolePrice.findMany({
          where: { productId, roleId: user.roleId, isActive: true },
          orderBy: { minQty: 'asc' },
        });
        roleTiers = roleTierRecords.map((rt) => ({ minQty: rt.minQty, price: scaled(Number(rt.price)) }));
        const baseRow = roleTierRecords[0];
        if (baseRow && baseRow.minQty > 1) roleMoq = baseRow.minQty;
        const applicableRoleTier = [...roleTierRecords]
          .sort((a, b) => b.minQty - a.minQty)
          .find((rt) => quantity >= rt.minQty);
        if (applicableRoleTier) {
          rolePrice = scaled(Number(applicableRoleTier.price));
          appliedRoleName = user.roleRel?.label || user.roleRel?.name || null;
        }
        // Display only: below the first tier the buyer still sees their wholesale price and its
        // min quantity (records are sorted by minQty asc, so [0] is the lowest tier). The
        // charged price is unchanged — below the min quantity it stays the retail price.
        const displayTier = applicableRoleTier ?? roleTierRecords[0];
        if (displayTier) {
          roleDisplayPrice = scaled(Number(displayTier.price));
          roleMinQty = displayTier.minQty;
          roleQtyReached = !!applicableRoleTier;
          appliedRoleName = appliedRoleName ?? loggedInRole;
        }
      }
    }

    // Contract Price (priority 0 — a per-user negotiated price, more specific than role pricing)
    let contractPrice: number | null = null;
    let contractDisplayPrice: number | null = null;
    let contractMinQty: number | null = null;
    if (userId && !variant) {
      // "Valid until" is a calendar date: the contract is usable through the end of that day.
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      const contract = await this.prisma.contractPrice.findFirst({
        where: {
          productId,
          userId,
          isActive: true,
          OR: [{ validUntil: null }, { validUntil: { gte: startOfToday } }],
        },
      });
      if (contract) {
        contractDisplayPrice = Number(contract.price);
        contractMinQty = contract.minQty;
        // Charged only once the contract's minimum quantity is reached.
        if (quantity >= contract.minQty) contractPrice = contractDisplayPrice;
      }
    }

    // Product Discount (priority 4) — seasonal/product discount off the base price.
    // Only ever used as a fallback price source, never stacked on top of a higher-priority rule.
    const now = new Date();
    const seasonal = await this.prisma.seasonalDiscount.findFirst({
      where: {
        isActive: true,
        startDate: { lte: now },
        endDate: { gte: now },
        minQty: { lte: quantity },
        OR: [
          { productId },
          { categoryId: product.categoryId || undefined },
        ],
      },
      orderBy: { value: 'desc' },
    });
    let discountedBasePrice: number | null = null;
    if (seasonal) {
      const discountValue =
        seasonal.type === 'PERCENTAGE'
          ? basePrice * (Number(seasonal.value) / 100)
          : Number(seasonal.value);
      discountedBasePrice = Math.max(0, basePrice - discountValue);
    }

    // Strict priority waterfall — the first applicable rule wins outright; nothing stacks:
    // Contract Price > Role Custom Price (now itself quantity-tiered) > Product Tier Pricing > Product Discount > Base Price
    let finalPrice: number;
    let appliedRule: 'contract' | 'role' | 'tier' | 'discount' | 'base';
    if (contractPrice !== null) {
      finalPrice = contractPrice;
      appliedRule = 'contract';
    } else if (rolePrice !== null) {
      finalPrice = rolePrice;
      appliedRule = 'role';
    } else if (tier) {
      finalPrice = tierPrice;
      appliedRule = 'tier';
    } else if (discountedBasePrice !== null) {
      finalPrice = discountedBasePrice;
      appliedRule = 'discount';
    } else {
      finalPrice = basePrice;
      appliedRule = 'base';
    }

    const appliedDiscounts: string[] = [];
    if (appliedRule === 'contract') {
      appliedDiscounts.push(`Contract: ₹${finalPrice.toLocaleString('en-IN')}`);
    }
    if (appliedRule === 'role') {
      appliedDiscounts.push(`Role (${appliedRoleName}): ₹${finalPrice.toLocaleString('en-IN')}`);
    }
    if (appliedRule === 'discount' && seasonal) {
      appliedDiscounts.push(`Seasonal: ${seasonal.name}`);
    }

    const seasonalDiscount = appliedRule === 'discount' ? basePrice - finalPrice : 0;
    const discountAmount = basePrice - finalPrice;
    const discountPercent = basePrice > 0 ? (discountAmount / basePrice) * 100 : 0;

    // eslint-disable-next-line no-console
    console.log('[PricingEngine] calculateEffectivePrice', {
      productId,
      quantity,
      loggedInRole,
      basePrice,
      rolePrice,
      tierPrice,
      contractPrice,
      productDiscountPrice: discountedBasePrice,
      finalPrice,
      appliedRule,
    });

    return {
      basePrice,
      tierPrice,
      rolePrice,
      appliedRoleName,
      roleTiers,
      roleDisplayPrice,
      roleMinQty,
      roleQtyReached,
      roleMoq,
      contractPrice,
      contractDisplayPrice,
      contractMinQty,
      contractQtyReached: contractPrice !== null,
      seasonalDiscount,
      finalPrice,
      discountAmount,
      discountPercent,
      appliedDiscounts,
      appliedRule,
    };
  }

  /**
   * Calculate effective price for a specific role (admin preview).
   * Similar to calculateEffectivePrice but uses roleId directly instead of userId.
   */
  async calculatePriceForRole(
    productId: string,
    quantity: number,
    roleId: string,
  ): Promise<{
    basePrice: number;
    tierPrice: number;
    rolePrice: number | null;
    appliedRoleName: string | null;
    roleTiers: { minQty: number; price: number }[];
    seasonalDiscount: number;
    finalPrice: number;
    discountAmount: number;
    discountPercent: number;
    appliedRule: 'role' | 'tier' | 'discount' | 'base';
  }> {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: {
        tierPrices: { orderBy: { minQty: 'asc' } },
        category: true,
      },
    });

    if (!product) throw new Error('Product not found');

    const basePrice = Number(product.unitPrice);

    // Product Tier Pricing
    const tier = product.tierPrices.find(
      (tp) => quantity >= tp.minQty && (!tp.maxQty || quantity <= tp.maxQty),
    );
    const tierPrice = tier ? Number(tier.price) : basePrice;

    // Role Custom Price — same multi-tier "best applicable slab" resolution as
    // calculateEffectivePrice, just against an explicit roleId instead of a userId.
    let rolePrice: number | null = null;
    let appliedRoleName: string | null = null;
    let roleTiers: { minQty: number; price: number }[] = [];
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    const roleTierRecords = await this.prisma.rolePrice.findMany({
      where: { productId, roleId, isActive: true },
      orderBy: { minQty: 'asc' },
    });
    roleTiers = roleTierRecords.map((rt) => ({ minQty: rt.minQty, price: Number(rt.price) }));
    const applicableRoleTier = [...roleTierRecords]
      .sort((a, b) => b.minQty - a.minQty)
      .find((rt) => quantity >= rt.minQty);
    if (applicableRoleTier) {
      rolePrice = Number(applicableRoleTier.price);
      appliedRoleName = role?.label || role?.name || null;
    }

    // Product Discount — fallback price source only, same waterfall as calculateEffectivePrice.
    const now = new Date();
    const seasonal = await this.prisma.seasonalDiscount.findFirst({
      where: {
        isActive: true,
        startDate: { lte: now },
        endDate: { gte: now },
        minQty: { lte: quantity },
        OR: [
          { productId },
          { categoryId: product.categoryId || undefined },
        ],
      },
      orderBy: { value: 'desc' },
    });
    let discountedBasePrice: number | null = null;
    if (seasonal) {
      const discountValue =
        seasonal.type === 'PERCENTAGE'
          ? basePrice * (Number(seasonal.value) / 100)
          : Number(seasonal.value);
      discountedBasePrice = Math.max(0, basePrice - discountValue);
    }

    // Priority: Role Custom Price > Product Tier Pricing > Product Discount > Base Price
    let finalPrice: number;
    let appliedRule: 'role' | 'tier' | 'discount' | 'base';
    if (rolePrice !== null) {
      finalPrice = rolePrice;
      appliedRule = 'role';
    } else if (tier) {
      finalPrice = tierPrice;
      appliedRule = 'tier';
    } else if (discountedBasePrice !== null) {
      finalPrice = discountedBasePrice;
      appliedRule = 'discount';
    } else {
      finalPrice = basePrice;
      appliedRule = 'base';
    }

    const seasonalDiscount = appliedRule === 'discount' ? basePrice - finalPrice : 0;
    const discountAmount = basePrice - finalPrice;
    const discountPercent = basePrice > 0 ? (discountAmount / basePrice) * 100 : 0;

    // eslint-disable-next-line no-console
    console.log('[PricingEngine] calculatePriceForRole (admin preview)', {
      productId,
      quantity,
      roleId,
      appliedRoleName,
      basePrice,
      rolePrice,
      tierPrice,
      productDiscountPrice: discountedBasePrice,
      finalPrice,
      appliedRule,
    });

    return {
      basePrice,
      tierPrice,
      rolePrice,
      appliedRoleName,
      roleTiers,
      seasonalDiscount,
      finalPrice,
      discountAmount,
      discountPercent,
      appliedRule,
    };
  }

  /**
   * Checks a coupon and works out its discount. Order-level coupons (PERCENTAGE / FLAT) apply to the
   * subtotal. Product coupons (loyalty rewards) apply only to the matching product lines, for up to
   * productQty units: PRODUCT_FREE makes them free, PRODUCT_PERCENT takes value % off them and
   * PRODUCT_PRICE sells them at value per unit. A personal coupon (userId set) only works for that user.
   */
  async applyCoupon(
    code: string,
    subtotal: number,
    ctx: { userId?: string; items?: { productId: string; variantId?: string | null; quantity: number; unitPrice: number }[] } = {},
  ): Promise<{
    valid: boolean;
    discountAmount: number;
    message: string;
    coupon?: any;
  }> {
    const coupon = await this.prisma.coupon.findUnique({
      where: { code: (code || '').trim().toUpperCase() },
    });

    if (!coupon) {
      return { valid: false, discountAmount: 0, message: 'Invalid coupon code' };
    }

    if (!coupon.isActive) {
      return { valid: false, discountAmount: 0, message: 'Coupon is inactive' };
    }

    if (coupon.userId && coupon.userId !== ctx.userId) {
      return { valid: false, discountAmount: 0, message: ctx.userId ? 'This coupon belongs to another account' : 'Sign in to use this coupon' };
    }

    const now = new Date();
    if (now < new Date(coupon.startDate) || now > new Date(coupon.endDate)) {
      return { valid: false, discountAmount: 0, message: 'Coupon is expired or not yet active' };
    }

    if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
      return { valid: false, discountAmount: 0, message: 'Coupon usage limit reached' };
    }

    if (coupon.minOrderValue !== null && subtotal < Number(coupon.minOrderValue)) {
      return {
        valid: false,
        discountAmount: 0,
        message: `Minimum order value of ${coupon.minOrderValue} required`,
      };
    }

    let discountAmount = 0;
    if (coupon.productId) {
      const lines = (ctx.items || [])
        .filter((i) => i.productId === coupon.productId && (!coupon.variantId || i.variantId === coupon.variantId) && i.quantity > 0)
        .sort((a, b) => a.unitPrice - b.unitPrice);
      if (!lines.length) {
        return { valid: false, discountAmount: 0, message: 'Add the reward product to your cart to use this coupon' };
      }
      let left = Math.max(1, coupon.productQty || 1);
      for (const l of lines) {
        if (left <= 0) break;
        const qty = Math.min(left, l.quantity);
        left -= qty;
        const perUnit =
          coupon.type === 'PRODUCT_FREE' ? l.unitPrice
          : coupon.type === 'PRODUCT_PERCENT' ? l.unitPrice * (Number(coupon.value) / 100)
          : coupon.type === 'PRODUCT_PRICE' ? Math.max(0, l.unitPrice - Number(coupon.value))
          : 0;
        discountAmount += perUnit * qty;
      }
    } else if (coupon.type === 'PERCENTAGE') {
      discountAmount = subtotal * (Number(coupon.value) / 100);
    } else {
      discountAmount = Number(coupon.value);
    }
    discountAmount = Math.round(Math.min(discountAmount, subtotal) * 100) / 100;

    return { valid: true, discountAmount, message: 'Coupon applied', coupon };
  }

  async incrementCouponUsage(couponId: string) {
    return this.prisma.coupon.update({
      where: { id: couponId },
      data: { usedCount: { increment: 1 } },
    });
  }

  /**
   * Get applicable payment offers for a product/category.
   * Used by product pages (display) and checkout (computation).
   */
  async getApplicablePaymentOffers(productId?: string, categoryId?: string) {
    const now = new Date();
    return this.prisma.paymentOffer.findMany({
      where: {
        isActive: true,
        startDate: { lte: now },
        endDate: { gte: now },
        OR: [
          { productId: productId || undefined },
          { categoryId: categoryId || undefined },
          { productId: null, categoryId: null },
        ],
      },
      include: {
        product: { select: { id: true, title: true } },
        category: { select: { id: true, name: true } },
      },
      orderBy: { value: 'desc' },
    });
  }

  /**
   * Compute the discount amount for a specific payment offer at checkout time.
   * Validates the offer is active, within date range, and meets minOrderValue.
   * Applies maxDiscount cap for PERCENTAGE offers.
   */
  async computePaymentOfferDiscount(
    offerId: string,
    subtotal: number,
  ): Promise<{ valid: boolean; discountAmount: number; message: string; offer?: any }> {
    const offer = await this.prisma.paymentOffer.findUnique({
      where: { id: offerId },
    });

    if (!offer) {
      return { valid: false, discountAmount: 0, message: 'Offer not found' };
    }

    if (!offer.isActive) {
      return { valid: false, discountAmount: 0, message: 'Offer is inactive' };
    }

    const now = new Date();
    if (now < new Date(offer.startDate) || now > new Date(offer.endDate)) {
      return { valid: false, discountAmount: 0, message: 'Offer is expired or not yet active' };
    }

    if (offer.minOrderValue !== null && subtotal < Number(offer.minOrderValue)) {
      return {
        valid: false,
        discountAmount: 0,
        message: `Minimum order value of ₹${Number(offer.minOrderValue).toLocaleString('en-IN')} required`,
      };
    }

    let discountAmount = 0;
    if (offer.type === 'PERCENTAGE') {
      discountAmount = subtotal * (Number(offer.value) / 100);
    } else {
      discountAmount = Number(offer.value);
    }

    // Apply maxDiscount cap
    if (offer.maxDiscount !== null && discountAmount > Number(offer.maxDiscount)) {
      discountAmount = Number(offer.maxDiscount);
    }

    return { valid: true, discountAmount, message: 'Offer applied', offer };
  }
}