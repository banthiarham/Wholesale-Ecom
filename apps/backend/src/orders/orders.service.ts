import { syncPaymentWithOrderStatus } from './payment-sync';
import { PricingService } from '../pricing/pricing.service';
import { Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryService } from '../inventory/inventory.service';
import { variantLabel, LIVE_VARIANTS_WHERE } from '../products/variant-sync';
import { AdminCreateOrderDto, AdminUpdateOrderDto, AdminOrderItemDto } from './dto/admin-order.dto';
import { EmailService } from '../notifications/email.service';
import { NotificationsService } from '../notifications/notifications.service';
import { LoyaltyEarningService } from '../loyalty/loyalty-earning.service';
import { isRewardLine } from '../loyalty/loyalty-milestones.service';
import { RulesEnforcementService } from '../rules/rules-enforcement.service';
import { CartItemContext, RuleEvaluationResult, RulesEngineService, computeRuleAdjustments, freeUnitsFor } from '../rules/rules-engine.service';
import { SettingsService } from '../settings/settings.service';
import { PaymentReceiptsService } from './payment-receipts.service';
import { OrderStatus, PaymentStatus, DeliveryStatus, RefundStatus } from '@prisma/client';

const ORDER_STATUS_MESSAGES: Partial<Record<OrderStatus, { title: string; message: (orderNumber: string) => string }>> = {
  CONFIRMED: { title: 'Order confirmed', message: (n) => `Your order #${n} has been confirmed and is being prepared.` },
  PROCESSING: { title: 'Order packed', message: (n) => `Your order #${n} has been packed and is ready to ship.` },
  SHIPPED: { title: 'Order shipped', message: (n) => `Your order #${n} is on its way.` },
  DELIVERED: { title: 'Order delivered', message: (n) => `Your order #${n} has been delivered. We hope you enjoy it!` },
  CANCELLED: { title: 'Order cancelled', message: (n) => `Your order #${n} has been cancelled.` },
  REFUNDED: { title: 'Order refunded', message: (n) => `Your order #${n} has been refunded.` },
};

const DELIVERY_STATUS_MESSAGES: Partial<Record<DeliveryStatus, { title: string; message: (orderNumber: string) => string }>> = {
  PICKED_UP: { title: 'Order picked up', message: (n) => `Your order #${n} has been picked up by the courier.` },
  IN_TRANSIT: { title: 'Order in transit', message: (n) => `Your order #${n} is in transit.` },
  OUT_FOR_DELIVERY: { title: 'Out for delivery', message: (n) => `Your order #${n} is out for delivery today.` },
  FAILED: { title: 'Delivery attempt failed', message: (n) => `A delivery attempt for your order #${n} was unsuccessful. We'll retry soon.` },
  RETURNED: { title: 'Order returned', message: (n) => `Your order #${n} has been marked as returned.` },
};

/** Rupees to 2 decimals. */
const round2 = (n: number) => Math.round(n * 100) / 100;

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private prisma: PrismaService,
    private inventoryService: InventoryService,
    private emailService: EmailService,
    private notificationsService: NotificationsService,
    private loyaltyEarningService: LoyaltyEarningService,
    private rulesEnforcement: RulesEnforcementService,
    private settingsService: SettingsService,
    private pricingService: PricingService,
    private rulesEngine: RulesEngineService,
    private paymentReceipts: PaymentReceiptsService,
  ) {}

  /**
   * Turns a rule-engine evaluation + pre-computed discounts into the persisted amount
   * breakdown. `subtotal` is the pre-discount item sum. Discounts come off before GST: every
   * tax base is scaled down by the share of the subtotal that was discounted, so GST is charged
   * on the discounted (taxable) value. The checkout page does the same sum for its preview.
   */
  private async computeAmountBreakdown(subtotal: number, discountAmount: number, ruleResult: RuleEvaluationResult, extraCharges = 0) {
    // Split into CGST/SGST/IGST per matched rule (see RulesEngineService.evaluateTaxRule) —
    // cgst+sgst+igst always equals the same total the old flat `taxRate`-based sum produced,
    // GST is never charged twice on top of its own components.
    const taxableAmount = round2(Math.max(0, subtotal - discountAmount));
    const share = subtotal > 0 ? taxableAmount / subtotal : 0;
    const cgstAmount = round2(ruleResult.taxes.reduce((sum, tax) => sum + ((tax.base ?? subtotal) * share * tax.cgstRate) / 100, 0));
    const sgstAmount = round2(ruleResult.taxes.reduce((sum, tax) => sum + ((tax.base ?? subtotal) * share * tax.sgstRate) / 100, 0));
    const igstAmount = round2(ruleResult.taxes.reduce((sum, tax) => sum + ((tax.base ?? subtotal) * share * tax.igstRate) / 100, 0));
    const taxAmount = round2(cgstAmount + sgstAmount + igstAmount);
    // Rule extra charges have no column of their own; they are billed with shipping (and listed in the order notes).
    const shippingAmount = (ruleResult.shipping?.cost ?? 0) + extraCharges;

    const rawTotal = round2(taxableAmount + taxAmount + shippingAmount);

    const settings = await this.settingsService.findAll();
    const roundOffEnabled = settings.roundOffEnabled === 'true';
    const roundedTotal = roundOffEnabled ? Math.round(rawTotal) : rawTotal;
    const roundOffAmount = round2(roundedTotal - rawTotal);

    return {
      subtotal,
      taxableAmount,
      taxAmount,
      cgstAmount,
      sgstAmount,
      igstAmount,
      shippingAmount,
      discountAmount,
      roundOffAmount,
      totalAmount: roundedTotal,
    };
  }

  /** The business's own GST-registered state, used to determine CGST+SGST vs IGST. */
  private async getSellerState(): Promise<string | undefined> {
    const settings = await this.settingsService.findAll();
    return settings.businessState || undefined;
  }

  private async notifyOrderStatus(userId: string, orderId: string, orderNumber: string, status: OrderStatus) {
    const copy = ORDER_STATUS_MESSAGES[status];
    if (!copy) return;
    try {
      await this.notificationsService.createNotification(
        userId,
        'ORDER',
        copy.title,
        copy.message(orderNumber.slice(0, 8)),
        { orderId, status },
      );
    } catch (err) {
      this.logger.error(`Failed to send order status notification for ${orderId}: ${err.message}`);
    }
  }

  private async notifyDeliveryStatus(userId: string, orderId: string, orderNumber: string, status: DeliveryStatus) {
    const copy = DELIVERY_STATUS_MESSAGES[status];
    if (!copy) return;
    try {
      await this.notificationsService.createNotification(
        userId,
        'ORDER',
        copy.title,
        copy.message(orderNumber.slice(0, 8)),
        { orderId, deliveryStatus: status },
      );
    } catch (err) {
      this.logger.error(`Failed to send delivery status notification for ${orderId}: ${err.message}`);
    }
  }

  /** Built-in payment methods; anything else must be a gateway an admin has configured. */
  private static readonly BUILT_IN_PAYMENT_METHODS = ['COD', 'BANK_TRANSFER', 'UPI', 'WALLET', 'ONLINE'];

  private async assertKnownPaymentMethod(method?: string) {
    if (!method || OrdersService.BUILT_IN_PAYMENT_METHODS.includes(method)) return;
    const gateway = await this.prisma.paymentGateway.findFirst({ where: { provider: method, isActive: true } });
    if (!gateway) throw new BadRequestException('Select a valid payment method.');
  }

  async createFromCart(userId: string, cartId: string, data: { shippingAddress: any; billingAddress?: any; notes?: string; couponCode?: string; bankOfferId?: string; paymentMethod?: string; loyaltyCredit?: number }) {
    if (!data.shippingAddress) throw new BadRequestException('Shipping address is required');
    await this.assertKnownPaymentMethod(data.paymentMethod);
    // Offline payment methods can be switched off by the admin (Payment Gateways); refuse orders that still try to use one.
    if (data.paymentMethod === 'UPI' && !(await this.prisma.paymentGateway.findFirst({ where: { provider: 'UPI', isActive: true } }))) {
      throw new BadRequestException('UPI is currently unavailable. Please choose another payment method.');
    }
    if (data.paymentMethod === 'COD' || data.paymentMethod === 'BANK_TRANSFER') {
      // COD is on unless an admin turned it off; Bank Transfer needs at least one active bank account.
      const unavailable = data.paymentMethod === 'COD'
        ? !!(await this.prisma.paymentGateway.findFirst({ where: { provider: 'COD' } })) && !(await this.prisma.paymentGateway.findFirst({ where: { provider: 'COD', isActive: true } }))
        : !(await this.prisma.paymentGateway.findFirst({ where: { provider: 'BANK_TRANSFER', isActive: true } }));
      if (unavailable) {
        throw new BadRequestException(data.paymentMethod === 'COD' ? 'Cash on Delivery is currently unavailable. Please choose another payment method.' : 'Bank transfer is currently unavailable. Please choose another payment method.');
      }
    }

    const cart = await this.prisma.cart.findUnique({
      where: { id: cartId },
      include: { items: { include: { product: true, variant: true } } },
    });

    // A cart can only be ordered by the person it belongs to. The same message as an empty cart is
    // used so another user's cart ids can't be probed.
    if (!cart || cart.items.length === 0 || cart.userId !== userId) {
      throw new BadRequestException('Cart is empty');
    }

    let totalAmount = 0;
    const orderItemsData = cart.items.map((item) => {
      const totalPrice = Number(item.unitPrice) * item.quantity;
      totalAmount += totalPrice;
      const variant = (item as any).variant;
      return {
        productId: item.productId,
        variantId: item.variantId || null,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        totalPrice: totalPrice,
        // Preserve package composition and pricing data; for a variant also keep what was bought
        // (label, SKU, options) so the order reads correctly even if the variant changes later.
        metadata: variant
          ? {
              ...((item.metadata as any) || {}),
              variant: {
                id: variant.id,
                sku: variant.sku,
                options: variant.options,
                label: variantLabel(variant.options as any, (item.product as any).variantOptions as any),
              },
            }
          : (item.metadata as any),
      };
    });
    const subtotal = totalAmount;

    // Enforce dynamic rules before creating the order
    // roleRel is needed: rules target a buyer's role by name (e.g. "retailer"), not the BUYER/DISTRIBUTOR enum.
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { roleRel: true } });
    const cartItemsContext: CartItemContext[] = cart.items.filter((item: any) => item.metadata?.bogo !== true).map((item) => ({
      productId: item.productId,
      categoryId: item.product?.categoryId || undefined,
      quantity: item.quantity,
      unitPrice: Number(item.unitPrice),
      offerChoice: ((item as any).metadata as any)?.offerChoice || undefined,
      isPackage: !!((item as any).packageGroupId || ((item as any).metadata as any)?.packageId),
    }));

    const ruleResult = await this.rulesEnforcement.enforceOrderRules({
      userId,
      userRole: (user as any)?.effectiveRole || (user as any)?.roleRel?.name || user?.role || undefined,
      cartItems: cartItemsContext,
      subtotal: totalAmount,
      paymentMethod: data.paymentMethod || undefined,
      shippingRegion: data.shippingAddress?.state || undefined,
      sellerState: await this.getSellerState(),
    });
    // Offer, quantity, cart and payment-method discounts (and extra charges) from the dynamic rules —
    // the same figures the cart, checkout and create-order pages show the shopper.
    const ruleAdjustments = computeRuleAdjustments(cartItemsContext, ruleResult);

    // Free (buy X get Y) lines are only ordered as far as the offer still allows right now: an
    // offer that expired, was switched off, or whose buy quantity is no longer met since the cart
    // was last updated must not ship free goods.
    const freeAllowance = new Map<string, number>();
    for (const b of ruleResult.bogo || []) {
      const key = `${b.ruleName}|${b.freeProductId}`;
      freeAllowance.set(key, Math.max(freeAllowance.get(key) || 0, freeUnitsFor(b, cartItemsContext)));
    }
    for (let i = orderItemsData.length - 1; i >= 0; i--) {
      const meta = (orderItemsData[i].metadata || {}) as any;
      if (meta.bogo !== true || isRewardLine(meta)) continue; // loyalty rewards are checked below
      const key = `${meta.bogoRuleName}|${orderItemsData[i].productId}`;
      const left = freeAllowance.get(key) || 0;
      const qty = Math.min(orderItemsData[i].quantity, left);
      freeAllowance.set(key, left - qty);
      if (qty <= 0) orderItemsData.splice(i, 1);
      else orderItemsData[i] = { ...orderItemsData[i], quantity: qty, totalPrice: Number(orderItemsData[i].unitPrice) * qty };
    }

    // Free-product loyalty rewards: each line must match an unused reward of this customer, exactly as
    // it was claimed (product, variant, quantity, ₹0). A stale line is taken out of the cart so a retry works.
    const rewardClaimIds: string[] = [];
    for (const item of cart.items) {
      if (!isRewardLine(item.metadata)) continue;
      const claimId = (item.metadata as any).claimId as string;
      const claim = claimId ? await this.prisma.loyaltyRewardClaim.findUnique({ where: { id: claimId } }) : null;
      const valid = claim && claim.userId === userId && !claim.orderId && claim.productId === item.productId
        && (claim.variantId || null) === (item.variantId || null) && (claim.quantity ?? 1) === item.quantity
        && Number(item.unitPrice) === 0 && !rewardClaimIds.includes(claimId);
      if (valid && (item.product as any)?.status !== 'PUBLISHED') {
        // Taken off sale: the reward stays unused, so it can be added again once the product is back.
        await this.prisma.cartItem.delete({ where: { id: item.id } }).catch(() => undefined);
        throw new BadRequestException(`${item.product?.title || 'A free reward product'} is not available right now, so its free reward was taken out of your cart. It is still yours: add it again from Loyalty once the product is back.`);
      }
      if (!valid) {
        await this.prisma.cartItem.delete({ where: { id: item.id } }).catch(() => undefined);
        throw new BadRequestException(claim?.orderId
          ? 'A free reward in your cart has already been used in another order, so it was removed. Please review your cart.'
          : 'A free reward in your cart is no longer valid, so it was removed. Please review your cart.');
      }
      rewardClaimIds.push(claimId);
    }

    // Apply coupon discount if provided
    let couponDiscount = 0;
    let appliedCoupon: any = null;
    if (data.couponCode) {
      // Same check as the cart and checkout pages: personal coupons only for their owner, product
      // coupons only on the matching product lines.
      const result = await this.pricingService.applyCoupon(data.couponCode, totalAmount, {
        userId,
        items: orderItemsData
          .filter((i: any) => (i.metadata as any)?.bogo !== true)
          .map((i: any) => ({ productId: i.productId, variantId: i.variantId ?? null, quantity: i.quantity, unitPrice: Number(i.unitPrice) })),
      });
      // A coupon only works when its conditions are met: refuse the order rather than charge more than shown.
      if (!result.valid) throw new BadRequestException(`Coupon ${data.couponCode.trim().toUpperCase()}: ${result.message}`);
      couponDiscount = Math.min(result.discountAmount, totalAmount);
      appliedCoupon = result.coupon;
    }

    totalAmount = Math.max(0, totalAmount - couponDiscount);

    // Apply bank/UPI payment offer if provided — re-validated here rather than trusting
    // any discount figure computed client-side, since this determines the amount charged.
    let bankOfferDiscount = 0;
    let appliedBankOffer: any = null;
    if (data.bankOfferId) {
      const offer = await this.prisma.paymentOffer.findUnique({ where: { id: data.bankOfferId } });
      const now = new Date();
      const cartProductIds = new Set(cart.items.map((item) => item.productId));
      const cartCategoryIds = new Set(cart.items.map((item) => item.product?.categoryId).filter(Boolean));
      const isEligible =
        offer &&
        offer.isActive &&
        offer.startDate <= now &&
        offer.endDate >= now &&
        (!offer.productId || cartProductIds.has(offer.productId)) &&
        (!offer.categoryId || cartCategoryIds.has(offer.categoryId)) &&
        (!offer.minOrderValue || totalAmount >= Number(offer.minOrderValue));

      if (isEligible) {
        bankOfferDiscount =
          offer!.type === 'PERCENTAGE' ? totalAmount * (Number(offer!.value) / 100) : Number(offer!.value);
        if (offer!.maxDiscount) bankOfferDiscount = Math.min(bankOfferDiscount, Number(offer!.maxDiscount));
        bankOfferDiscount = Math.min(bankOfferDiscount, totalAmount);
        appliedBankOffer = offer;
      }
    }

    totalAmount = Math.max(0, totalAmount - bankOfferDiscount);

    const ruleDiscount = Math.min(ruleAdjustments.totalDiscount, Math.max(0, subtotal - couponDiscount - bankOfferDiscount));
    const offerNames = [
      ...new Set([
        ...ruleAdjustments.lines.flatMap((l) => [l.offerRuleName, l.qtyRuleName]),
        ruleAdjustments.cartDiscountRuleName,
        ruleAdjustments.paymentDiscountRuleName,
      ].filter(Boolean) as string[]),
    ];
    const combinedNotes = [
      data.notes,
      appliedBankOffer ? `Bank offer applied: ${appliedBankOffer.name} (-₹${bankOfferDiscount.toFixed(2)})` : null,
      ruleDiscount > 0 ? `Offers applied: ${offerNames.join(', ')} (-₹${ruleDiscount.toFixed(2)})` : null,
      appliedCoupon ? `Coupon ${appliedCoupon.code} applied (-₹${couponDiscount.toFixed(2)})` : null,
      ruleAdjustments.extraCharges > 0 ? `Extra charges: ${ruleResult.extraCharges.map((e) => `${e.chargeLabel} ₹${e.chargeAmount.toFixed(2)}`).join(', ')} (included in shipping)` : null,
    ].filter(Boolean).join(' | ') || undefined;

    const breakdown = await this.computeAmountBreakdown(subtotal, couponDiscount + bankOfferDiscount + ruleDiscount, ruleResult, ruleAdjustments.extraCharges);
    let orderNotes = combinedNotes;

    // Loyalty wallet credit (earned cashback / redeemed points) the customer chose to spend: never more than
    // they hold, and never more than the order costs. It is a payment (walletAmount), not a discount, so GST is unchanged.
    let loyaltyCreditUsed = 0;
    if (data.loyaltyCredit && data.loyaltyCredit > 0) {
      const acct = await this.prisma.loyaltyAccount.findUnique({ where: { userId } });
      loyaltyCreditUsed = Math.max(0, Math.min(Math.round(data.loyaltyCredit * 100) / 100, Number(acct?.walletBalance ?? 0), Number(breakdown.totalAmount)));
      if (loyaltyCreditUsed > 0) {
        breakdown.totalAmount = Math.round((Number(breakdown.totalAmount) - loyaltyCreditUsed) * 100) / 100;
        orderNotes = [combinedNotes, `Paid ₹${loyaltyCreditUsed.toFixed(2)} from wallet money`].filter(Boolean).join(' | ');
      }
    }

    // Paying from the wallet: refuse up front when the available balance (balance + credit limit)
    // doesn't cover the order, so no unpaid order is left behind.
    if (data.paymentMethod === 'WALLET') {
      const wallet = await this.prisma.wallet.findUnique({ where: { userId } });
      const available = wallet ? Number(wallet.balance) + Number(wallet.creditLimit) : 0;
      if (!wallet || available < Number(breakdown.totalAmount)) {
        throw new BadRequestException('Insufficient wallet balance. Please choose another payment method.');
      }
    }

    const order = await this.prisma.order.create({
      data: {
        userId,
        totalAmount: breakdown.totalAmount,
        subtotal: breakdown.subtotal,
        taxAmount: breakdown.taxAmount,
        cgstAmount: breakdown.cgstAmount,
        sgstAmount: breakdown.sgstAmount,
        igstAmount: breakdown.igstAmount,
        shippingAmount: breakdown.shippingAmount,
        discountAmount: breakdown.discountAmount,
        couponId: appliedCoupon?.id,
        roundOffAmount: breakdown.roundOffAmount,
        taxableAmount: breakdown.taxableAmount,
        walletAmount: loyaltyCreditUsed,
        currency: 'INR',
        shippingAddress: data.shippingAddress,
        billingAddress: data.billingAddress || data.shippingAddress,
        notes: orderNotes,
        items: { create: orderItemsData },
      },
      include: {
        items: { include: { product: { select: { id: true, title: true, thumbnail: true } } } },
        user: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });

    // From here each step is guarded against a parallel order; if one fails, the steps before it are
    // undone and the order is removed, so nothing is half-used.
    const undo: (() => Promise<unknown>)[] = [];
    const rollback = async (message: string): Promise<never> => {
      for (const step of undo.reverse()) await step().catch(() => undefined);
      await this.prisma.order.delete({ where: { id: order.id } }).catch(() => undefined);
      throw new BadRequestException(message);
    };

    // Free-product rewards are used up by this order — for good, even if it is later cancelled or returned.
    for (const claimId of rewardClaimIds) {
      const used = await this.prisma.loyaltyRewardClaim.updateMany({ where: { id: claimId, userId, orderId: null }, data: { orderId: order.id, usedAt: new Date() } });
      if (used.count === 0) await rollback('A free reward in your cart has already been used in another order. Please review your cart.');
      undo.push(() => this.prisma.loyaltyRewardClaim.update({ where: { id: claimId }, data: { orderId: null, usedAt: null } }));
    }

    // The coupon is used once per its limit (a loyalty coupon: once, by its owner only).
    if (appliedCoupon) {
      const took = await this.prisma.coupon.updateMany({
        where: { id: appliedCoupon.id, isActive: true, ...(appliedCoupon.maxUses != null ? { usedCount: { lt: appliedCoupon.maxUses } } : {}) },
        data: { usedCount: { increment: 1 } },
      });
      if (took.count === 0) await rollback(`Coupon ${appliedCoupon.code} has already been used.`);
      undo.push(() => this.prisma.coupon.update({ where: { id: appliedCoupon.id }, data: { usedCount: { decrement: 1 } } }));
    }

    // Take the loyalty credit off the customer's balance (guarded so two parallel orders can't both spend it).
    if (loyaltyCreditUsed > 0) {
      const taken = await this.prisma.loyaltyAccount.updateMany({
        where: { userId, walletBalance: { gte: loyaltyCreditUsed } },
        data: { walletBalance: { decrement: loyaltyCreditUsed } },
      });
      if (taken.count === 0) await rollback('Your wallet money is no longer available. Please try again.');
      const acct = await this.prisma.loyaltyAccount.findUnique({ where: { userId } });
      const tx = await this.prisma.loyaltyTransaction.create({
        data: { accountId: acct!.id, type: 'CREDIT_USED', points: 0, amount: loyaltyCreditUsed, description: `Wallet credit used on order ${order.orderNumber.slice(0, 8).toUpperCase()} [order ${order.id}]` },
      });
      undo.push(async () => {
        await this.prisma.loyaltyAccount.update({ where: { userId }, data: { walletBalance: { increment: loyaltyCreditUsed } } });
        await this.prisma.loyaltyTransaction.delete({ where: { id: tx.id } });
      });
    }

    // Nothing left to pay (wallet money / coupon covered it all): the order is paid as it stands.
    if (Number(order.totalAmount) <= 0 && data.paymentMethod !== 'WALLET') {
      await this.prisma.payment.create({
        data: { orderId: order.id, provider: loyaltyCreditUsed > 0 ? 'LOYALTY_WALLET' : 'NO_PAYMENT_DUE', amount: 0, status: PaymentStatus.CAPTURED },
      });
    }

    // Wallet payment: debit the wallet and record the captured payment together, on the server —
    // the amount is the order's own total, never a figure sent by the browser.
    if (data.paymentMethod === 'WALLET') {
      try {
        await this.prisma.$transaction(async (tx) => {
          const rows = await tx.$queryRaw<{ id: string; balance: any; creditLimit: any }[]>`SELECT "id", "balance", "creditLimit" FROM "Wallet" WHERE "userId" = ${userId} FOR UPDATE`;
          const w = rows[0];
          const amount = Number(order.totalAmount);
          if (!w || Number(w.balance) + Number(w.creditLimit) < amount) throw new BadRequestException('Insufficient wallet balance');
          const newBalance = Number(w.balance) - amount;
          await tx.walletTransaction.create({
            data: { walletId: w.id, type: 'DEBIT', amount, balance: newBalance, description: `Payment for order ${order.orderNumber.slice(0, 8)}`, referenceId: order.id },
          });
          await tx.wallet.update({ where: { id: w.id }, data: { balance: newBalance } });
          await tx.payment.create({ data: { orderId: order.id, provider: 'WALLET', amount, status: PaymentStatus.CAPTURED } });
        });
      } catch (err: any) {
        // Funds vanished between the check and the debit: don't leave an unpaid wallet order behind.
        await rollback(err?.message || 'Wallet payment failed. Please choose another payment method.');
      }
    }

    await this.prisma.cartItem.deleteMany({ where: { cartId } });

    // First order for this customer: save the shipping address they entered
    // as their default, so it pre-fills automatically at checkout next time,
    // rather than only via the separate account/addresses management page.
    // Only when they have no saved address yet — a later order shipped
    // somewhere else shouldn't silently overwrite whatever they've since set
    // as their default.
    try {
      const hasSavedAddress = (await this.prisma.address.count({ where: { userId } })) > 0;
      if (!hasSavedAddress && data.shippingAddress?.street) {
        await this.prisma.address.create({
          data: {
            userId,
            street: data.shippingAddress.street,
            city: data.shippingAddress.city,
            state: data.shippingAddress.state,
            zip: data.shippingAddress.zip,
            country: data.shippingAddress.country || 'India',
            isDefault: true,
          },
        });
      }
    } catch (err) {
      console.error('Failed to auto-save address from first order:', err.message);
    }

    // Reserve inventory for each order item
    for (const item of order.items) {
      try {
        await this.inventoryService.reserveStock(item.productId, item.quantity, order.id, userId, (item as any).variantId);
      } catch (err) {
        console.error(`Failed to reserve stock for product ${item.productId}:`, err.message);
      }
    }

    // Send order confirmation email
    if (order.user?.email && (await this.emailService.isConfigured())) {
      try {
        await this.emailService.sendOrderConfirmation(order.user.email, order.orderNumber.slice(0, 8), Number(order.totalAmount));
      } catch (err) {
        console.error('Failed to send order confirmation email:', err.message);
      }
    }

    return {
      ...order,
      couponDiscount,
      bankOfferDiscount,
      appliedBankOffer: appliedBankOffer ? { id: appliedBankOffer.id, name: appliedBankOffer.name } : null,
    };
  }

  async createFromBulk(userId: string, items: { productId: string; quantity: number }[], data: { shippingAddress?: any; notes?: string }) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { roleRel: true } });
    if (!user) throw new NotFoundException(`User ${userId} not found`);

    const orderItemsData: { productId: string; quantity: number; unitPrice: number; totalPrice: number }[] = [];
    let totalAmount = 0;
    const errors: string[] = [];

    for (const item of items) {
      const product = await this.prisma.product.findUnique({ where: { id: item.productId } });
      if (!product) { errors.push(`Product ${item.productId} not found`); continue; }
      if (product.status !== 'PUBLISHED') { errors.push(`Product "${product.title}" is not available`); continue; }
      const moq = (await this.pricingService.getRoleMoq(product.id, userId)) ?? product.moq;
      if (moq > item.quantity) { errors.push(`Product "${product.title}" requires minimum order quantity of ${moq}`); continue; }
      if (product.manageInventory && product.inventoryQuantity < item.quantity) {
        errors.push(`Product "${product.title}" has only ${product.inventoryQuantity} in stock`);
        continue;
      }

      const unitPrice = Number(product.unitPrice);
      const totalPrice = unitPrice * item.quantity;
      totalAmount += totalPrice;
      orderItemsData.push({ productId: item.productId, quantity: item.quantity, unitPrice, totalPrice });
    }

    if (orderItemsData.length === 0) {
      throw new BadRequestException(`No valid items to order. Errors: ${errors.join('; ')}`);
    }

    // Enforce dynamic rules before creating the order
    const bulkCartItems: CartItemContext[] = orderItemsData.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    }));

    const ruleResult = await this.rulesEnforcement.enforceOrderRules({
      userId,
      userRole: (user as any)?.effectiveRole || (user as any)?.roleRel?.name || user?.role || undefined,
      cartItems: bulkCartItems,
      subtotal: totalAmount,
      shippingRegion: data.shippingAddress?.state || undefined,
      sellerState: await this.getSellerState(),
    });

    const breakdown = await this.computeAmountBreakdown(totalAmount, 0, ruleResult);

    const order = await this.prisma.order.create({
      data: {
        userId,
        totalAmount: breakdown.totalAmount,
        subtotal: breakdown.subtotal,
        taxAmount: breakdown.taxAmount,
        cgstAmount: breakdown.cgstAmount,
        sgstAmount: breakdown.sgstAmount,
        igstAmount: breakdown.igstAmount,
        shippingAmount: breakdown.shippingAmount,
        discountAmount: breakdown.discountAmount,
        roundOffAmount: breakdown.roundOffAmount,
        taxableAmount: breakdown.taxableAmount,
        currency: 'INR',
        shippingAddress: data.shippingAddress || null,
        notes: data.notes || (errors.length > 0 ? `Bulk order. Skipped items: ${errors.join('; ')}` : 'Bulk order'),
        items: { create: orderItemsData },
      },
      include: {
        items: { include: { product: { select: { id: true, title: true, thumbnail: true } } } },
        user: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });

    for (const item of order.items) {
      try {
        await this.inventoryService.reserveStock(item.productId, item.quantity, order.id, userId);
      } catch (err) {
        console.error(`Failed to reserve stock for product ${item.productId}:`, err.message);
      }
    }

    if (order.user?.email && (await this.emailService.isConfigured())) {
      try {
        await this.emailService.sendOrderConfirmation(order.user.email, order.orderNumber.slice(0, 8), Number(order.totalAmount));
      } catch (err) {
        console.error('Failed to send order confirmation email:', err.message);
      }
    }

    return { order, errors: errors.length > 0 ? errors : undefined };
  }

  /**
   * Items bought as a variant show it through the existing product fields, so every order view
   * (customer, admin, invoice) needs no changes: "Phone (Black / 128 GB)" and the variant's SKU,
   * taken from the snapshot saved on the order item.
   */
  private withVariantDetails<T extends { items?: any[] }>(order: T): T {
    for (const item of order?.items || []) {
      const v = item.metadata?.variant;
      if (!v || !item.product) continue;
      item.product = {
        ...item.product,
        title: v.label ? `${item.product.title} (${v.label})` : item.product.title,
        ...(v.sku ? { sku: v.sku } : {}),
      };
    }
    return order;
  }

  async findAll(userId?: string, status?: OrderStatus) {
    const where: any = {};
    if (userId) where.userId = userId;
    if (status) where.status = status;

    const orders = await this.prisma.order.findMany({
      where,
      include: {
        items: { include: { product: { select: { id: true, title: true, thumbnail: true, sku: true } } } },
        payment: { include: { refunds: { orderBy: { createdAt: 'desc' } } } },
        deliveryPartner: true,
        deliveryTracking: { include: { events: { orderBy: { occurredAt: 'desc' } } } },
        user: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return orders.map((o) => this.withVariantDetails(o));
  }

  /** Every order holding the product: its lines for that product (one per variant) plus the order's totals. */
  async ordersContainingProduct(productId: string) {
    const orders = await this.prisma.order.findMany({
      where: { items: { some: { productId } } },
      select: {
        id: true, orderNumber: true, status: true, totalAmount: true, createdAt: true,
        user: { select: { id: true, firstName: true, lastName: true, email: true, companyName: true } },
        items: { where: { productId }, select: { quantity: true, unitPrice: true, totalPrice: true, metadata: true, variantId: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    const rows = orders.map((o) => ({
      ...o,
      quantity: o.items.reduce((s, i) => s + i.quantity, 0),
      productTotal: o.items.reduce((s, i) => s + Number(i.totalPrice), 0),
      items: o.items.map((i) => ({ ...i, variantLabel: (i.metadata as any)?.variant?.label ?? null })),
    }));
    const active = rows.filter((r) => r.status !== 'CANCELLED' && r.status !== 'REFUNDED');
    return {
      orders: rows,
      summary: {
        orderCount: rows.length,
        unitsSold: active.reduce((s, r) => s + r.quantity, 0),
        revenue: Math.round(active.reduce((s, r) => s + r.productTotal, 0) * 100) / 100,
      },
    };
  }

  async findById(id: string, userId?: string) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        items: { include: { product: { select: { id: true, title: true, thumbnail: true, sku: true, hsnCode: true } } } },
        payment: { include: { refunds: { orderBy: { createdAt: 'desc' } }, receipts: { orderBy: [{ receivedAt: 'desc' }, { createdAt: 'desc' }] } } },
        user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, companyName: true, gstin: true } },
        deliveryPartner: true,
        deliveryTracking: { include: { events: { orderBy: { occurredAt: 'desc' } } } },
      },
    });

    if (!order) throw new NotFoundException('Order not found');
    if (userId && order.userId !== userId) throw new NotFoundException('Order not found');

    // Paid so far / balance due, from part-payment receipts (or the payment status when there are none).
    (order as any).paymentSummary = PaymentReceiptsService.summarize(Number(order.totalAmount), order.payment as any);
    return this.withVariantDetails(order);
  }

  // ─── Admin: create / edit orders ───

  /** Product picker for the admin order forms: matches name or SKU, with each product's live variants. */
  async adminSearchProducts(q?: string) {
    const term = (q || '').trim();
    const products = await this.prisma.product.findMany({
      where: {
        status: { in: ['PUBLISHED', 'DRAFT'] as any },
        ...(term
          ? {
              OR: [
                { title: { contains: term, mode: 'insensitive' } },
                { sku: { contains: term, mode: 'insensitive' } },
                { variants: { some: { sku: { contains: term, mode: 'insensitive' } } } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        title: true,
        sku: true,
        thumbnail: true,
        unitPrice: true,
        hasVariants: true,
        variantOptions: true,
        inventoryQuantity: true,
        reservedQuantity: true,
        variants: {
          where: { ...LIVE_VARIANTS_WHERE, isActive: true },
          orderBy: { position: 'asc' },
          select: { id: true, sku: true, options: true, price: true, inventoryQuantity: true, reservedQuantity: true },
        },
      },
      orderBy: { title: 'asc' },
      take: 20,
    });
    return products.map((p: any) => ({
      id: p.id,
      title: p.title,
      sku: p.sku,
      thumbnail: p.thumbnail,
      unitPrice: Number(p.unitPrice),
      hasVariants: p.hasVariants,
      available: p.inventoryQuantity - p.reservedQuantity,
      variants: p.variants.map((v: any) => ({
        id: v.id,
        sku: v.sku,
        label: variantLabel(v.options as any, p.variantOptions as any),
        price: Number(v.price),
        available: v.inventoryQuantity - v.reservedQuantity,
      })),
    }));
  }

  /**
   * Refuses lines that ask for more than is in stock (per product, or per variant). `alreadyHeld` is what the
   * order being edited has reserved already, which is free to keep. Products that allow backorders or do not
   * manage inventory are exempt.
   */
  private async assertStockAvailable(rows: { productId: string; variantId: string | null; quantity: number }[], alreadyHeld: Map<string, number> = new Map()) {
    const wanted = new Map<string, { productId: string; variantId: string | null; quantity: number }>();
    for (const r of rows) {
      const k = `${r.productId}|${r.variantId || ''}`;
      const cur = wanted.get(k);
      if (cur) cur.quantity += r.quantity;
      else wanted.set(k, { ...r });
    }
    for (const [k, w] of wanted) {
      const product = await this.prisma.product.findUnique({ where: { id: w.productId } });
      if (!product || product.allowBackorder || !product.manageInventory) continue;
      let name = product.title;
      let available: number;
      if (w.variantId) {
        const v = await this.prisma.productVariant.findUnique({ where: { id: w.variantId } });
        if (!v) continue;
        available = v.inventoryQuantity - v.reservedQuantity;
        name = `${product.title} (${v.sku})`;
      } else {
        available = product.inventoryQuantity - product.reservedQuantity;
      }
      available += alreadyHeld.get(k) || 0;
      if (w.quantity > Math.max(0, available)) {
        throw new BadRequestException(
          available <= 0 ? `"${name}" is out of stock` : `Only ${available} of "${name}" in stock, but ${w.quantity} requested`,
        );
      }
    }
  }

  /** Validates the admin's lines against the catalogue and builds the rows to store (with variant snapshot in metadata). */
  private async buildAdminItemRows(items: AdminOrderItemDto[], existingMeta: Map<string, any> = new Map()) {
    const rows: any[] = [];
    for (const item of items) {
      const product = await this.prisma.product.findUnique({ where: { id: item.productId } });
      if (!product) throw new BadRequestException(`Product ${item.productId} not found`);

      let metadata: any = item.id ? existingMeta.get(item.id) ?? undefined : undefined;
      let variantId: string | null = null;
      if ((product as any).hasVariants) {
        if (!item.variantId) throw new BadRequestException(`Choose a variant for "${product.title}"`);
      }
      if (item.variantId) {
        const variant = await this.prisma.productVariant.findFirst({ where: { id: item.variantId, productId: product.id } });
        if (!variant) throw new BadRequestException(`Variant not found for "${product.title}"`);
        variantId = variant.id;
        metadata = {
          ...(metadata || {}),
          variant: {
            id: variant.id,
            sku: variant.sku,
            options: variant.options,
            label: variantLabel(variant.options as any, (product as any).variantOptions as any),
          },
        };
      } else if (metadata?.variant) {
        metadata = { ...metadata };
        delete metadata.variant;
      }

      const unitPrice = Math.round(item.unitPrice * 100) / 100;
      const discountPercent = Math.round(Math.min(100, Math.max(0, item.discountPercent ?? 0)) * 100) / 100;
      rows.push({
        id: item.id,
        productId: product.id,
        variantId,
        quantity: item.quantity,
        unitPrice,
        discountPercent,
        // Line amount before GST, after the line discount (the invoice's Amount column).
        totalPrice: Math.round(unitPrice * item.quantity * (1 - discountPercent / 100) * 100) / 100,
        metadata,
      });
    }
    return rows;
  }

  /**
   * Amount breakdown for an admin-edited / admin-made order. The discount comes off first; GST follows
   * `taxRates` (percent of the discounted, taxable value, split CGST / SGST / IGST). If the admin typed a
   * grand total, the gap to the calculated total is stored as round off so the invoice still balances.
   */
  private async computeAdminAmounts(
    lineAmounts: number[],
    discountAmount: number,
    shippingAmount: number,
    taxRates: { cgst: number; sgst: number; igst: number },
    totalOverride?: number,
  ) {
    const subtotal = round2(lineAmounts.reduce((s, a) => s + a, 0));
    const taxableAmount = round2(Math.max(0, subtotal - discountAmount));
    // GST is worked out per line and rounded per line (as Tally does), on each line's share of the taxable value.
    const share = subtotal > 0 ? taxableAmount / subtotal : 0;
    const gst = (ratePct: number) => round2(lineAmounts.reduce((s, a) => s + round2((a * share * ratePct) / 100), 0));
    const cgstAmount = gst(taxRates.cgst);
    const sgstAmount = gst(taxRates.sgst);
    const igstAmount = gst(taxRates.igst);
    const taxAmount = round2(cgstAmount + sgstAmount + igstAmount);
    const rawTotal = round2(taxableAmount + taxAmount + shippingAmount);

    let totalAmount: number;
    if (totalOverride !== undefined && totalOverride !== null) {
      totalAmount = totalOverride;
    } else {
      const settings = await this.settingsService.findAll();
      totalAmount = settings.roundOffEnabled === 'true' ? Math.round(rawTotal) : rawTotal;
    }
    totalAmount = Math.round(totalAmount * 100) / 100;
    const roundOffAmount = Math.round((totalAmount - rawTotal) * 100) / 100;
    return { subtotal, taxableAmount, taxAmount, cgstAmount, sgstAmount, igstAmount, shippingAmount, discountAmount, roundOffAmount, totalAmount };
  }

  /** A manual invoice number must not already be on another order. */
  private async assertInvoiceNumberFree(invoiceNumber: string | undefined, orderId?: string) {
    const value = invoiceNumber?.trim();
    if (!value) return;
    const taken = await this.prisma.order.findFirst({
      where: { invoiceNumber: value, ...(orderId ? { id: { not: orderId } } : {}) },
      select: { orderNumber: true },
    });
    if (taken) throw new BadRequestException(`Invoice number "${value}" is already used by order #${taken.orderNumber.slice(0, 8).toUpperCase()}`);
  }

  /** The price each line would cost this customer for its quantity: their role price, contract price, tier or base price. */
  async adminQuotePrices(
    userId: string | undefined,
    items: { productId: string; variantId?: string | null; quantity: number; offerChoice?: string; unitPrice?: number | null }[],
  ) {
    // No customer picked yet: quote the general price (base / bulk tier) and the offers open to everyone.
    const user = userId ? await this.prisma.user.findUnique({ where: { id: userId }, include: { roleRel: true } }) : null;
    if (userId && !user) throw new NotFoundException('Customer not found');
    const userRole = user ? (user as any).roleRel?.name || user.role || undefined : undefined;
    const round2 = (n: number) => Math.round(n * 100) / 100;

    // 1) This customer's own price for each line (contract / role / tier / base) and the quantity breaks after it.
    const lines = await Promise.all(items.map(async (it) => {
      const qty = Math.max(1, Math.floor(it.quantity || 1));
      try {
        const p = await this.pricingService.calculateEffectivePrice(it.productId, qty, user ? user.id : undefined, it.variantId || undefined);
        const product = await this.prisma.product.findUnique({
          where: { id: it.productId },
          select: { categoryId: true, title: true, tierPrices: { select: { minQty: true, price: true }, orderBy: { minQty: 'asc' } } },
        });
        const tiers = p.roleTiers?.length
          ? p.roleTiers.map((t) => ({ minQty: t.minQty, price: Number(t.price) }))
          : it.variantId ? [] : (product?.tierPrices || []).map((t) => ({ minQty: t.minQty, price: Number(t.price) }));
        return {
          productId: it.productId,
          variantId: it.variantId || null,
          categoryId: product?.categoryId || undefined,
          quantity: qty,
          unitPrice: round2(p.finalPrice),
          listPrice: round2(p.basePrice),
          appliedRule: p.appliedRule,
          roleName: p.appliedRoleName,
          breaks: tiers.filter((t) => t.minQty > qty && t.price < p.finalPrice).map((t) => ({ minQty: t.minQty, price: round2(t.price) })),
          // Offers are worked out on the price the line actually has (a price the admin typed wins).
          basis: it.unitPrice != null && Number.isFinite(Number(it.unitPrice)) ? Number(it.unitPrice) : p.finalPrice,
          offerChoice: it.offerChoice || undefined,
          ok: true,
        };
      } catch {
        // Unknown product / variant: the editor keeps whatever price the line already has.
        return { productId: it.productId, variantId: it.variantId || null, quantity: qty, unitPrice: null as any, ok: false } as any;
      }
    }));

    // 2) The dynamic rules for this customer and these lines: which offer each product gets and what it saves.
    const valid = lines.filter((l) => l.ok);
    const ctx: CartItemContext[] = valid.map((l) => ({ productId: l.productId, categoryId: l.categoryId, quantity: l.quantity, unitPrice: l.basis, offerChoice: l.offerChoice }));
    const subtotal = ctx.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
    const result = await this.rulesEngine.evaluateRules({ userId: user?.id, userRole, cartItems: ctx, subtotal, sellerState: await this.getSellerState() });
    const adj = computeRuleAdjustments(ctx, result);

    const totalQty = new Map<string, number>();
    for (const l of valid) totalQty.set(l.productId, (totalQty.get(l.productId) || 0) + l.quantity);
    const offersByProduct = new Map<string, Awaited<ReturnType<RulesEngineService['getProductOffers']>>>();
    for (const pid of totalQty.keys()) {
      const choice = valid.find((l) => l.productId === pid && l.offerChoice)?.offerChoice;
      offersByProduct.set(pid, await this.rulesEngine.getProductOffers({ productId: pid, quantity: totalQty.get(pid), offerChoice: choice, userRole }));
    }

    let vi = 0;
    const prices = lines.map((l) => {
      if (!l.ok) return { productId: l.productId, variantId: l.variantId, unitPrice: null, appliedRule: 'base', roleName: null };
      const a = adj.lines[vi++];
      const o = offersByProduct.get(l.productId) || { offers: [], appliedId: null };
      const offerPerUnit = round2(a.offerDiscount / l.quantity);
      const qtyPerUnit = round2(a.qtyDiscount / l.quantity);
      return {
        productId: l.productId,
        variantId: l.variantId,
        unitPrice: l.unitPrice,
        listPrice: l.listPrice,
        appliedRule: l.appliedRule,
        roleName: l.roleName,
        breaks: l.breaks,
        offers: o.offers,
        appliedOfferId: o.appliedId,
        offerDiscountPerUnit: offerPerUnit,
        offerRuleName: a.offerRuleName,
        qtyDiscountPerUnit: qtyPerUnit,
        qtyRuleName: a.qtyRuleName,
        /** The customer's price with the applied offer taken off. */
        netUnitPrice: round2(Math.max(0, l.basis - offerPerUnit - qtyPerUnit)),
      };
    });

    // Free items earned (buy X get Y) and an order-level discount, for the admin to add if they want.
    const freeTitles = new Map<string, string>();
    for (const b of result.bogo) {
      if (!freeTitles.has(b.freeProductId)) {
        const fp = await this.prisma.product.findUnique({ where: { id: b.freeProductId }, select: { title: true } });
        freeTitles.set(b.freeProductId, fp?.title || 'Free item');
      }
    }
    const freeItems = result.bogo
      .map((b) => ({
        ruleName: b.ruleName,
        buyProductId: b.buyProductId,
        freeProductId: b.freeProductId,
        freeTitle: freeTitles.get(b.freeProductId) || 'Free item',
        quantity: b.kind === 'CART_VALUE' ? Math.max(1, b.freeQuantity || 1) : Math.floor((totalQty.get(b.buyProductId) || 0) / Math.max(1, b.buyQuantity)) * Math.max(1, b.freeQuantity || 1),
      }))
      .filter((f) => f.quantity > 0);

    return {
      prices,
      freeItems,
      cartDiscount: adj.cartDiscount > 0 ? { amount: adj.cartDiscount, ruleName: adj.cartDiscountRuleName } : null,
      roleName: user ? (user as any).roleRel?.label || null : null,
    };
  }

  /** GST rates (% of subtotal) and the default shipping charge the rules give an admin-made order for this customer / state. */
  async adminPricingRules(userId: string, state: string | undefined, items: { productId: string; quantity: number; unitPrice: number }[]) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { roleRel: true } });
    if (!user) throw new NotFoundException('Customer not found');
    const subtotal = items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
    const ruleResult = await this.rulesEnforcement.evaluate({
      userId: user.id,
      userRole: (user as any)?.effectiveRole || (user as any)?.roleRel?.name || user?.role || undefined,
      cartItems: items.map((r) => ({ productId: r.productId, quantity: r.quantity, unitPrice: r.unitPrice })),
      subtotal,
      shippingRegion: state || undefined,
      sellerState: await this.getSellerState(),
    });
    // Effective % of the whole subtotal: a scoped rule only taxes its own items, so its rate counts in proportion.
    const pct = (key: 'cgstRate' | 'sgstRate' | 'igstRate') =>
      subtotal > 0 ? ruleResult.taxes.reduce((sum, t: any) => sum + ((t.base ?? subtotal) * (t[key] || 0)) / subtotal, 0) : 0;
    return {
      rates: { cgst: pct('cgstRate'), sgst: pct('sgstRate'), igst: pct('igstRate') },
      shipping: ruleResult.shipping?.cost ?? 0,
    };
  }

  async adminCreateOrder(adminId: string, dto: AdminCreateOrderDto, opts: { paymentProvider?: string } = {}) {
    const user = await this.prisma.user.findUnique({ where: { id: dto.userId } });
    if (!user) throw new NotFoundException('Customer not found');

    await this.assertInvoiceNumberFree(dto.invoiceNumber);
    const rows = await this.buildAdminItemRows(dto.items);
    await this.assertStockAvailable(rows);
    const subtotal = rows.reduce((sum, r) => sum + r.totalPrice, 0);

    // Tax (and a default shipping charge) come from the same rules the storefront uses, but nothing is
    // enforced — an admin can order below a minimum quantity, etc.
    const pricing = await this.adminPricingRules(user.id, dto.shippingAddress?.state, rows);
    const amounts = await this.computeAdminAmounts(
      rows.map((r) => r.totalPrice),
      dto.discountAmount ?? 0,
      dto.shippingAmount ?? pricing.shipping,
      pricing.rates,
      dto.totalAmount,
    );

    const order = await this.prisma.order.create({
      data: {
        userId: user.id,
        ...amounts,
        currency: 'INR',
        shippingAddress: dto.shippingAddress as any,
        billingAddress: dto.billingAddress as any,
        notes: dto.notes || null,
        invoiceNumber: dto.invoiceNumber?.trim() || null,
        items: { create: rows.map(({ id: _id, ...r }) => r) },
        // Every order carries a payment record so its status can be tracked and changed; admin-made orders start as Cash on Delivery.
        payment: { create: { provider: opts.paymentProvider || 'COD', amount: amounts.totalAmount, status: PaymentStatus.PENDING } },
      },
    });

    for (const item of rows) {
      try {
        await this.inventoryService.reserveStock(item.productId, item.quantity, order.id, adminId, item.variantId);
      } catch (err) {
        console.error(`Failed to reserve stock for product ${item.productId}:`, err.message);
      }
    }

    return this.findById(order.id);
  }

  async adminUpdateOrder(adminId: string, id: string, dto: AdminUpdateOrderDto) {
    const order = await this.prisma.order.findUnique({ where: { id }, include: { items: true, payment: true } });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === OrderStatus.CANCELLED) throw new BadRequestException('A cancelled order cannot be edited');
    await this.assertInvoiceNumberFree(dto.invoiceNumber, id);

    const existing = new Map(order.items.map((i) => [i.id, i]));
    for (const item of dto.items) {
      if (item.id && !existing.has(item.id)) throw new BadRequestException('An order line does not belong to this order');
    }
    const rows = await this.buildAdminItemRows(dto.items, new Map(order.items.map((i) => [i.id, i.metadata])));
    // Reservations only exist until the goods ship; after that stock has already been taken off.
    const reservationHeld = (['PENDING', 'CONFIRMED', 'PROCESSING'] as string[]).includes(order.status);
    if (reservationHeld) {
      const held = new Map<string, number>();
      for (const i of order.items) held.set(`${i.productId}|${i.variantId || ''}`, (held.get(`${i.productId}|${i.variantId || ''}`) || 0) + i.quantity);
      await this.assertStockAvailable(rows, held);
    }
    const subtotal = rows.reduce((sum, r) => sum + r.totalPrice, 0);

    // Keep the order's own GST rates (as % of the value it was taxed on) so the new quantities / prices are taxed
    // the same way. Older orders were taxed on the whole subtotal and have no taxableAmount stored.
    const oldBase = Number((order as any).taxableAmount ?? order.subtotal ?? 0);
    const rate = (amount: any) => (oldBase > 0 ? Math.round((Number(amount ?? 0) / oldBase) * 100 * 1000) / 1000 : 0);
    const amounts = await this.computeAdminAmounts(
      rows.map((r) => r.totalPrice),
      dto.discountAmount ?? Number(order.discountAmount ?? 0),
      dto.shippingAmount ?? Number(order.shippingAmount ?? 0),
      { cgst: rate(order.cgstAmount), sgst: rate(order.sgstAmount), igst: rate(order.igstAmount) },
      dto.totalAmount,
    );

    const key = (productId: string, variantId?: string | null) => `${productId}|${variantId || ''}`;
    const oldQty = new Map<string, number>();
    for (const i of order.items) oldQty.set(key(i.productId, i.variantId), (oldQty.get(key(i.productId, i.variantId)) || 0) + i.quantity);
    const newQty = new Map<string, number>();
    for (const r of rows) newQty.set(key(r.productId, r.variantId), (newQty.get(key(r.productId, r.variantId)) || 0) + r.quantity);

    await this.prisma.$transaction(async (tx) => {
      const keepIds = rows.filter((r) => r.id).map((r) => r.id as string);
      await tx.orderItem.deleteMany({ where: { orderId: id, id: { notIn: keepIds } } });
      for (const r of rows) {
        const { id: lineId, ...data } = r;
        if (lineId) {
          await tx.orderItem.update({ where: { id: lineId }, data: { ...data, metadata: data.metadata ?? undefined } });
        } else {
          await tx.orderItem.create({ data: { ...data, orderId: id } });
        }
      }
      await tx.order.update({
        where: { id },
        data: {
          ...amounts,
          shippingAddress: dto.shippingAddress as any,
          billingAddress: dto.billingAddress as any,
          ...(dto.notes !== undefined ? { notes: dto.notes || null } : {}),
          ...(dto.invoiceNumber !== undefined ? { invoiceNumber: dto.invoiceNumber.trim() || null } : {}),
        },
      });
      // A payment that has not been captured yet should ask for the new amount — as should one that only counts as
      // paid because its part-payment receipts covered the old total.
      const paidByReceipts = !!((order.payment?.metadata as any) || {}).paidByReceipts;
      if (order.payment && order.payment.status !== PaymentStatus.REFUNDED && (order.payment.status !== PaymentStatus.CAPTURED || paidByReceipts)) {
        await tx.payment.update({ where: { id: order.payment.id }, data: { amount: amounts.totalAmount } });
      }
    });
    if (order.payment) await this.paymentReceipts.recompute(order.payment.id);

    if (reservationHeld) {
      const keys = new Set([...oldQty.keys(), ...newQty.keys()]);
      for (const k of keys) {
        const delta = (newQty.get(k) || 0) - (oldQty.get(k) || 0);
        if (delta === 0) continue;
        const [productId, variantId] = k.split('|');
        try {
          if (delta > 0) await this.inventoryService.reserveStock(productId, delta, id, adminId, variantId || null);
          else await this.inventoryService.releaseStock(productId, -delta, id, adminId, variantId || null);
        } catch (err) {
          console.error(`Failed to adjust stock for product ${productId}:`, err.message);
        }
      }
    }

    if (!reservationHeld && (order.status === 'SHIPPED' || order.status === 'DELIVERED')) {
      const keys = new Set([...oldQty.keys(), ...newQty.keys()]);
      for (const k of keys) {
        const delta = (newQty.get(k) || 0) - (oldQty.get(k) || 0);
        const [productId, variantId] = k.split('|');
        try {
          await this.inventoryService.adjustShippedQuantity(productId, variantId || null, delta, id, adminId);
        } catch (err) {
          console.error(`Failed to adjust stock for product ${productId}:`, err.message);
        }
      }
    }

    return this.findById(id);
  }

  /**
   * Orders move forward through PENDING → CONFIRMED → PROCESSING → SHIPPED → DELIVERED (steps may be
   * skipped, never reversed) and can be CANCELLED while still open. DELIVERED / CANCELLED / REFUNDED are
   * final; returns and refunds have their own flows.
   */
  private static readonly STATUS_RANK: Record<string, number> = { PENDING: 0, CONFIRMED: 1, PROCESSING: 2, SHIPPED: 3, DELIVERED: 4 };

  private assertStatusTransition(from: OrderStatus, to: OrderStatus) {
    if (from === to) return;
    const rank = OrdersService.STATUS_RANK;
    if (from === 'DELIVERED' || from === 'CANCELLED' || from === 'REFUNDED') {
      throw new BadRequestException(`This order is ${from.toLowerCase()} and its status can no longer be changed.`);
    }
    if (to === 'CANCELLED') return;
    if (to === 'REFUNDED') throw new BadRequestException('Orders are marked refunded through the refund flow.');
    if (rank[to] < rank[from]) {
      throw new BadRequestException(`An order can't move back from ${from} to ${to}.`);
    }
  }

  async updateStatus(id: string, status: OrderStatus) {
    if (!(Object.values(OrderStatus) as string[]).includes(status as string)) {
      throw new BadRequestException(`Invalid status. Use one of: ${Object.values(OrderStatus).join(', ')}`);
    }
    const before = await this.prisma.order.findUnique({ where: { id }, select: { status: true } });
    if (!before) throw new NotFoundException('Order not found');
    this.assertStatusTransition(before.status, status);
    // Setting the status an order already has is a no-op: it must not re-run stock, payment, notification or loyalty side effects.
    if (before.status === status) return this.findById(id) as any;
    const order = await this.prisma.order.update({
      where: { id },
      data: { status, ...(status === 'DELIVERED' ? { deliveredAt: new Date() } : {}) },
      include: {
        items: { include: { product: { select: { id: true, title: true, categoryId: true } } } },
        payment: true,
        user: { select: { id: true, role: true, referredBy: true } },
      },
    });

    // Shipping/delivering takes the units out of inventory; cancelling frees them.
    try {
      await this.inventoryService.applyOrderStatusChange(id, before.status, status);
    } catch (err) {
      this.logger.error(`Failed to update stock for order ${id}: ${err.message}`);
    }

    try {
      await syncPaymentWithOrderStatus(this.prisma, id, status);
    } catch (err) {
      this.logger.error(`Failed to sync payment for order ${id}: ${err.message}`);
    }

    await this.notifyOrderStatus(order.userId, order.id, order.orderNumber, status);
    if (status === 'CANCELLED') {
      await this.loyaltyEarningService.restoreOrderCredit(order.userId, order.id).catch((e) => this.logger.error(`Failed to restore wallet credit for ${order.id}: ${e.message}`));
      await this.releaseCoupon(order.id);
    }

    // Award loyalty points on delivery
    if (status === 'DELIVERED') {
      try {
        const orderItems = order.items.map((item) => ({
          productId: item.productId,
          categoryId: item.product?.categoryId || null,
          quantity: item.quantity,
          unitPrice: Number(item.unitPrice),
        }));

        // Check if this is the user's first delivered order
        const deliveredCount = await this.prisma.order.count({
          where: { userId: order.userId, status: { in: ['DELIVERED', 'CONFIRMED'] } },
        });
        const isFirstOrder = deliveredCount <= 1;

        await this.loyaltyEarningService.evaluateAndAward(order.userId, 'ORDER_COMPLETED', {
          orderId: order.id,
          orderAmount: Number(order.totalAmount),
          orderItems,
          isFirstOrder,
          userRole: order.user?.role,
          referredBy: order.user?.referredBy || undefined,
        });
      } catch (err) {
        this.logger.error(`Failed to award loyalty points for order ${order.id}: ${err.message}`);
      }
    }

    return order;
  }

  async updateTracking(id: string, data: { trackingNumber?: string; carrier?: string; shippingEta?: string; deliveryPartnerId?: string }) {
    const updateData: any = {};
    if (data.trackingNumber !== undefined) updateData.trackingNumber = data.trackingNumber;
    if (data.shippingEta !== undefined) updateData.shippingEta = new Date(data.shippingEta);

    if (data.deliveryPartnerId) {
      const partner = await this.prisma.deliveryPartner.findUnique({ where: { id: data.deliveryPartnerId } });
      if (!partner) throw new NotFoundException('Delivery partner not found');
      updateData.deliveryPartnerId = data.deliveryPartnerId;
      updateData.carrier = partner.name;
    } else if (data.carrier !== undefined) {
      updateData.carrier = data.carrier;
    }

    const order = await this.prisma.order.update({
      where: { id },
      data: updateData,
      include: {
        items: { include: { product: { select: { id: true, title: true, thumbnail: true, sku: true, hsnCode: true } } } },
        payment: true,
        user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
        deliveryPartner: true,
        deliveryTracking: { include: { events: { orderBy: { occurredAt: 'desc' } } } },
      },
    });

    if (data.deliveryPartnerId || data.trackingNumber) {
      await this.prisma.deliveryTracking.upsert({
        where: { orderId: id },
        update: { status: DeliveryStatus.PENDING },
        create: { orderId: id, status: DeliveryStatus.PENDING },
      });
    }

    return order;
  }

  /** Gives a cancelled order's coupon use back. Clearing couponId first means it can only happen once. */
  private async releaseCoupon(orderId: string) {
    try {
      const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { couponId: true } });
      if (!order?.couponId) return;
      const claimed = await this.prisma.order.updateMany({ where: { id: orderId, couponId: order.couponId }, data: { couponId: null } });
      if (claimed.count) await this.prisma.coupon.updateMany({ where: { id: order.couponId, usedCount: { gt: 0 } }, data: { usedCount: { decrement: 1 } } });
    } catch (e) {
      this.logger.error(`Failed to give back the coupon for order ${orderId}: ${e.message}`);
    }
  }

  /** `userId` limits it to that buyer's own order; `actorId` is who did it, for the stock log. */
  async cancelOrder(id: string, userId?: string, actorId = userId) {
    const order = await this.findById(id, userId);
    if (order.status === OrderStatus.DELIVERED || order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException('Cannot cancel this order');
    }
    // Buyers can cancel until the goods leave the warehouse; after that it's a return (admins use the status control).
    if (userId && (order.status === OrderStatus.SHIPPED || order.status === OrderStatus.REFUNDED)) {
      throw new BadRequestException('This order has already shipped and can no longer be cancelled. Please request a return once it arrives.');
    }

    const updated = await this.prisma.order.update({
      where: { id },
      data: { status: OrderStatus.CANCELLED },
      include: {
        items: { include: { product: { select: { id: true, title: true } } } },
        payment: true,
      },
    });

    await this.notifyOrderStatus(updated.userId, updated.id, updated.orderNumber, OrderStatus.CANCELLED);
    await this.loyaltyEarningService.restoreOrderCredit(updated.userId, updated.id).catch((e) => this.logger.error(`Failed to restore wallet credit for ${updated.id}: ${e.message}`));

    await this.releaseCoupon(updated.id);

    // Release reserved inventory (or put shipped units back)
    try {
      await this.inventoryService.applyOrderStatusChange(updated.id, order.status, OrderStatus.CANCELLED, actorId);
    } catch (err) {
      console.error(`Failed to release stock for order ${updated.id}:`, err.message);
    }

    // A paid order that gets cancelled owes the buyer money back. Track that as a
    // Refund record (existing model, tied to Payment) starting at PENDING so an
    // admin can work it through the Approve -> Mark as Refunded flow below.
    // Razorpay itself is NOT called here - this is manual/internal tracking only.
    if (updated.payment && updated.payment.status === PaymentStatus.CAPTURED) {
      await this.prisma.refund.create({
        data: {
          paymentId: updated.payment.id,
          amount: updated.payment.amount,
          reason: 'Order cancelled',
          status: RefundStatus.PENDING,
          initiatedBy: userId ?? null,
        },
      });
      await this.prisma.payment.update({
        where: { id: updated.payment.id },
        data: { status: PaymentStatus.REFUND_PENDING },
      });
    }

    return this.findById(id);
  }

  private async getPaymentWithLatestRefund(orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { payment: { include: { refunds: { orderBy: { createdAt: 'desc' }, take: 1 } } } },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (!order.payment) throw new BadRequestException('This order has no payment to refund');
    const refund = order.payment.refunds[0];
    if (!refund) throw new BadRequestException('No refund has been requested for this order');
    return { order, payment: order.payment, refund };
  }

  /** Refund Pending -> Approved. Money hasn't moved yet - this just acknowledges the request. */
  async approveRefund(orderId: string) {
    const { refund } = await this.getPaymentWithLatestRefund(orderId);
    if (refund.status !== RefundStatus.PENDING) {
      throw new BadRequestException(`Only a pending refund can be approved (current status: ${refund.status})`);
    }
    await this.prisma.refund.update({ where: { id: refund.id }, data: { status: RefundStatus.APPROVED } });
    return this.findById(orderId);
  }

  /** Refund Pending -> Rejected. Payment reverts to CAPTURED since the money stays with the merchant. */
  async rejectRefund(orderId: string, reason?: string) {
    const { payment, refund } = await this.getPaymentWithLatestRefund(orderId);
    if (refund.status !== RefundStatus.PENDING) {
      throw new BadRequestException(`Only a pending refund can be rejected (current status: ${refund.status})`);
    }
    await this.prisma.refund.update({
      where: { id: refund.id },
      data: { status: RefundStatus.REJECTED, reason: reason || refund.reason },
    });
    await this.prisma.payment.update({ where: { id: payment.id }, data: { status: PaymentStatus.CAPTURED } });
    return this.findById(orderId);
  }

  /**
   * Approved -> Refunded. Marks the money as actually returned. The Razorpay refund
   * itself is performed manually by the admin outside this app for now - this only
   * records that it happened.
   */
  async markRefunded(orderId: string) {
    const { order, payment, refund } = await this.getPaymentWithLatestRefund(orderId);
    if (refund.status !== RefundStatus.APPROVED) {
      throw new BadRequestException(`Only an approved refund can be marked as refunded (current status: ${refund.status})`);
    }
    await this.prisma.refund.update({ where: { id: refund.id }, data: { status: RefundStatus.PROCESSED } });
    await this.prisma.payment.update({ where: { id: payment.id }, data: { status: PaymentStatus.REFUNDED } });

    // A refund tied to a cancelled order should stay Cancelled - REFUNDED is only for
    // orders that weren't already cancelled (e.g. a refund issued on a delivered order).
    const finalOrderStatus = order.status === OrderStatus.CANCELLED ? OrderStatus.CANCELLED : OrderStatus.REFUNDED;
    if (finalOrderStatus !== order.status) {
      await this.prisma.order.update({ where: { id: orderId }, data: { status: finalOrderStatus } });
    }
    // A refunded order no longer counts for loyalty: take back the points it earned.
    try {
      await this.loyaltyEarningService.reverseOrderPoints(order.userId, order.id);
    } catch (err) {
      this.logger.error(`Failed to reverse loyalty points for order ${order.id}: ${err.message}`);
    }
    await this.notifyOrderStatus(order.userId, order.id, order.orderNumber, finalOrderStatus);
    return this.findById(orderId);
  }

  async getDeliveryTracking(orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        deliveryPartner: true,
        deliveryTracking: { include: { events: { orderBy: { occurredAt: 'asc' } } } },
      },
    });
    if (!order) throw new NotFoundException('Order not found');

    let trackingUrl: string | null = null;
    if (order.deliveryPartner?.trackingUrlTemplate && order.trackingNumber) {
      trackingUrl = order.deliveryPartner.trackingUrlTemplate.replace('{trackingNumber}', order.trackingNumber);
    }

    return {
      order: {
        id: order.id,
        orderNumber: order.orderNumber,
        trackingNumber: order.trackingNumber,
        carrier: order.carrier,
        shippingEta: order.shippingEta,
      },
      partner: order.deliveryPartner,
      trackingUrl,
      tracking: order.deliveryTracking,
    };
  }

  async addTrackingEvent(orderId: string, data: { status: DeliveryStatus; location?: string; notes?: string }) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found');

    if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.REFUNDED) {
      throw new BadRequestException(`This order is ${order.status.toLowerCase()}; tracking can no longer be updated`);
    }

    let tracking = await this.prisma.deliveryTracking.findUnique({ where: { orderId } });

    // Delivered and returned are final: a later scan must not move the parcel (or the order) backwards.
    if (tracking && (tracking.status === DeliveryStatus.DELIVERED || tracking.status === DeliveryStatus.RETURNED)) {
      throw new BadRequestException(`This shipment is already ${tracking.status.toLowerCase()}`);
    }

    if (!tracking) {
      tracking = await this.prisma.deliveryTracking.create({
        data: { orderId, status: data.status },
      });
    }

    await this.prisma.deliveryTrackingEvent.create({
      data: {
        trackingId: tracking.id,
        status: data.status,
        location: data.location,
        notes: data.notes,
      },
    });

    await this.prisma.deliveryTracking.update({
      where: { id: tracking.id },
      data: {
        status: data.status,
        currentLocation: data.location || tracking.currentLocation,
      },
    });

    // Keep the order's own status roughly in sync with meaningful delivery milestones
    // (routed through updateStatus so it fires the usual order-status notification/loyalty logic).
    if (data.status === DeliveryStatus.DELIVERED) {
      await this.updateStatus(orderId, OrderStatus.DELIVERED);
    } else if (data.status === DeliveryStatus.PICKED_UP && order.status === OrderStatus.PROCESSING) {
      await this.updateStatus(orderId, OrderStatus.SHIPPED);
    }

    await this.notifyDeliveryStatus(order.userId, orderId, order.orderNumber, data.status);

    return this.getDeliveryTracking(orderId);
  }
}
