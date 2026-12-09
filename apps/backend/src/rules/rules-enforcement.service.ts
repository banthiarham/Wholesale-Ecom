import { Injectable, BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RulesEngineService, RuleContext, RuleEvaluationResult } from './rules-engine.service';

@Injectable()
export class RulesEnforcementService {
  private readonly logger = new Logger(RulesEnforcementService.name);

  constructor(private rulesEngine: RulesEngineService, private prisma: PrismaService) {}

  /** Product titles for messages shown to shoppers (never raw ids or internal rule names). */
  private async titles(ids: (string | undefined)[]): Promise<Map<string, string>> {
    const list = [...new Set(ids.filter(Boolean) as string[])];
    if (!list.length) return new Map();
    const rows = await this.prisma.product.findMany({ where: { id: { in: list } }, select: { id: true, title: true } });
    return new Map(rows.map((r) => [r.id, r.title]));
  }

  /**
   * Evaluate rules and throw on cart-level violations:
   * - NON_PURCHASABLE: product cannot be added to cart
   * - MAXIMUM_ORDER_QUANTITY: quantity exceeds the allowed maximum
   *
   * Returns the evaluation result for downstream use (e.g., pricing adjustments).
   */
  async enforceCartRules(context: RuleContext): Promise<RuleEvaluationResult> {
    const result = await this.rulesEngine.evaluateRules(context);
    await this.refuseHidden(result, context);

    const blocked = this.inCart(result.nonPurchasable, context);
    if (blocked.length > 0) {
      const t = await this.titles(blocked.map((x) => x.productId));
      const messages = blocked.map(
        (np) => np.message || `${(np.productId && t.get(np.productId)) || 'This product'} is not available for purchase`,
      );
      throw new BadRequestException(messages.join('; '));
    }

    if (result.maximumOrderQuantities.length > 0) {
      const t = await this.titles(result.maximumOrderQuantities.map((x) => x.productId));
      const messages = result.maximumOrderQuantities.map(
        (mq) => `${(mq.productId && t.get(mq.productId)) || 'This product'}: the maximum order quantity is ${mq.maxQty}`,
      );
      throw new BadRequestException(messages.join('; '));
    }

    return result;
  }

  /**
   * A NON_PURCHASABLE rule lists the products it covers whether or not they are being bought, so only the ones
   * actually in this cart/order may block it. (Otherwise one blocked product would block every purchase.)
   */
  /**
   * A product hidden from this buyer's role (RESTRICT_PRODUCT_VISIBILITY) isn't shown in the store, so it can't be
   * bought either, even by calling the API directly.
   */
  private async refuseHidden(result: RuleEvaluationResult, context: RuleContext) {
    const hidden = this.inCart((result.hiddenProducts || []).map((productId) => ({ productId })), context);
    if (hidden.length === 0) return;
    const t = await this.titles(hidden.map((x) => x.productId));
    throw new BadRequestException(hidden.map((h) => `${t.get(h.productId) || 'This product'} is not available`).join('; '));
  }

  private inCart<T extends { productId: string }>(list: T[], context: RuleContext): T[] {
    const ids = new Set((context.cartItems || []).map((i) => i.productId));
    return list.filter((x) => ids.has(x.productId));
  }

  /** Evaluate rules without enforcing restrictions — for admin-made orders, which may bypass storefront limits. */
  evaluate(context: RuleContext): Promise<RuleEvaluationResult> {
    return this.rulesEngine.evaluateRules(context);
  }

  /**
   * Evaluate rules and throw on order-level violations:
   * - CHECKOUT_RESTRICTION: user/role is blocked from checkout
   * - NON_PURCHASABLE: product cannot be ordered
   * - MINIMUM_ORDER_QUANTITY: quantity below required minimum
   * - MAXIMUM_ORDER_QUANTITY: quantity exceeds allowed maximum
   *
   * Returns the evaluation result for downstream use.
   */
  async enforceOrderRules(context: RuleContext): Promise<RuleEvaluationResult> {
    const result = await this.rulesEngine.evaluateRules(context);

    if (result.checkoutRestrictions.length > 0) {
      const messages = result.checkoutRestrictions.map(
        (cr) => cr.message || `Checkout restricted by rule: ${cr.ruleName}`,
      );
      throw new ForbiddenException(messages.join('; '));
    }

    await this.refuseHidden(result, context);

    // REQUIRED_QTY_FOR_PAYMENT_METHOD: a payment method can need a minimum number of units in the order.
    const payRule = context.paymentMethod
      ? (result.availablePaymentMethods || []).find((m) => m.method === context.paymentMethod && m.minQty != null)
      : undefined;
    if (payRule) {
      const label: Record<string, string> = { COD: 'Cash on Delivery', BANK_TRANSFER: 'Bank transfer', UPI: 'UPI' };
      throw new BadRequestException(
        `${label[payRule.method] || payRule.method} needs at least ${payRule.minQty} units in the order. Please add more items or choose another payment method.`,
      );
    }

    const blocked = this.inCart(result.nonPurchasable, context);
    if (blocked.length > 0) {
      const t = await this.titles(blocked.map((x) => x.productId));
      const messages = blocked.map(
        (np) => np.message || `${(np.productId && t.get(np.productId)) || 'This product'} is not available for purchase`,
      );
      throw new BadRequestException(messages.join('; '));
    }

    if (result.minimumOrderQuantities.length > 0) {
      const t = await this.titles(result.minimumOrderQuantities.map((x) => x.productId));
      const messages = result.minimumOrderQuantities.map(
        (mq) => `${(mq.productId && t.get(mq.productId)) || 'This product'}: the minimum order quantity is ${mq.minQty}`,
      );
      throw new BadRequestException(messages.join('; '));
    }

    if (result.maximumOrderQuantities.length > 0) {
      const t = await this.titles(result.maximumOrderQuantities.map((x) => x.productId));
      const messages = result.maximumOrderQuantities.map(
        (mq) => `${(mq.productId && t.get(mq.productId)) || 'This product'}: the maximum order quantity is ${mq.maxQty}`,
      );
      throw new BadRequestException(messages.join('; '));
    }

    return result;
  }

  /**
   * Check if any products in the cart are non-purchasable or hidden.
   * Returns the list of non-purchasable product IDs for filtering.
   * Does NOT throw — used for pre-checks where you want to filter rather than block.
   */
  async checkProductAccess(context: RuleContext): Promise<{
    nonPurchasableIds: string[];
    hiddenProductIds: string[];
  }> {
    const result = await this.rulesEngine.evaluateRules(context);

    return {
      nonPurchasableIds: result.nonPurchasable.map((np) => np.productId),
      hiddenProductIds: result.hiddenProducts,
    };
  }
}