import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { BackOrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PricingService } from '../pricing/pricing.service';
import { OrdersService } from '../orders/orders.service';
import { NotificationsService } from '../notifications/notifications.service';
import { variantLabel } from '../products/variant-sync';

export interface BackOrderLineInput { productId: string; variantId?: string | null; quantity: number }
export interface ConvertLineInput { id: string; quantity: number; unitPrice: number }

const round2 = (n: number) => Math.round(n * 100) / 100;
const PAYMENT_METHODS = ['COD', 'BANK_TRANSFER', 'UPI'];

const ITEM_INCLUDE = {
  product: {
    select: {
      id: true, title: true, handle: true, thumbnail: true, sku: true, status: true, hasVariants: true,
      manageInventory: true, allowBackorder: true, inventoryQuantity: true, reservedQuantity: true,
    },
  },
  variant: { select: { id: true, sku: true, isActive: true, inventoryQuantity: true, reservedQuantity: true } },
} satisfies Prisma.BackOrderItemInclude;

const INCLUDE = {
  items: { include: ITEM_INCLUDE, orderBy: { title: 'asc' as const } },
  user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, companyName: true, roleRel: { select: { label: true, color: true } } } },
  order: { select: { id: true, orderNumber: true, status: true, totalAmount: true, createdAt: true } },
} satisfies Prisma.BackOrderInclude;

/**
 * Back orders: a customer asks for products that are out of stock (or more than is in stock), like a cart.
 * Nothing is reserved or paid. An admin approves a request, which creates a normal order straight away
 * (stock is reserved then); the order's prices are the ones at that moment, not the request's.
 */
@Injectable()
export class BackOrdersService {
  private readonly logger = new Logger(BackOrdersService.name);

  constructor(
    private prisma: PrismaService,
    private pricing: PricingService,
    private orders: OrdersService,
    private notifications: NotificationsService,
  ) {}

  /** In stock right now (null = not tracked: always available). */
  private available(item: { product: any; variant: any }): number | null {
    const p = item.product;
    if (!p || !p.manageInventory) return null;
    const src = item.variant || p;
    return Math.max(0, src.inventoryQuantity - src.reservedQuantity);
  }

  private view(b: any) {
    return {
      ...b,
      items: b.items.map((i: any) => ({
        ...i,
        requestedUnitPrice: Number(i.requestedUnitPrice),
        lineTotal: round2(Number(i.requestedUnitPrice) * i.quantity),
        inStock: this.available(i),
      })),
      requestedTotal: round2(b.items.reduce((s: number, i: any) => s + Number(i.requestedUnitPrice) * i.quantity, 0)),
    };
  }

  /** Checks the lines and prices each one for this customer, as they see it now. */
  async priceLines(userId: string, raw: BackOrderLineInput[]) {
    if (!Array.isArray(raw) || raw.length === 0) throw new BadRequestException('Add at least one product');
    if (raw.length > 100) throw new BadRequestException('At most 100 products per back order');
    const merged = new Map<string, BackOrderLineInput>();
    for (const r of raw) {
      const quantity = Number(r?.quantity);
      if (!r?.productId || typeof r.productId !== 'string') throw new BadRequestException('Each line needs a product');
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000000) throw new BadRequestException('Quantities must be whole numbers of 1 or more');
      const key = `${r.productId}|${r.variantId || ''}`;
      const cur = merged.get(key);
      merged.set(key, { productId: r.productId, variantId: r.variantId || null, quantity: (cur?.quantity || 0) + quantity });
    }
    const lines = [];
    for (const r of merged.values()) {
      const product = await this.prisma.product.findUnique({
        where: { id: r.productId },
        select: { id: true, title: true, handle: true, thumbnail: true, sku: true, status: true, hasVariants: true, variantOptions: true, manageInventory: true, inventoryQuantity: true, reservedQuantity: true },
      });
      if (!product || product.status !== 'PUBLISHED') throw new BadRequestException('A selected product is no longer available');
      let variant: any = null;
      if (product.hasVariants) {
        if (!r.variantId) throw new BadRequestException(`Choose an option (e.g. size or colour) for "${product.title}"`);
        variant = await this.prisma.productVariant.findFirst({ where: { id: r.variantId, productId: product.id, isActive: true } });
        if (!variant) throw new BadRequestException(`That option of "${product.title}" is not available`);
      }
      const price = await this.pricing.calculateEffectivePrice(product.id, r.quantity, userId, variant?.id);
      const unitPrice = round2(Number(price.finalPrice));
      const src = variant || product;
      lines.push({
        productId: product.id,
        variantId: variant?.id || null,
        quantity: r.quantity,
        unitPrice,
        lineTotal: round2(unitPrice * r.quantity),
        title: product.title,
        handle: product.handle,
        thumbnail: variant?.image || product.thumbnail,
        variantLabel: variant ? variantLabel(variant.options as any, product.variantOptions as any) || null : null,
        sku: variant?.sku || product.sku || null,
        inStock: product.manageInventory ? Math.max(0, src.inventoryQuantity - src.reservedQuantity) : null,
      });
    }
    return lines;
  }

  async quote(userId: string, items: BackOrderLineInput[]) {
    const lines = await this.priceLines(userId, items);
    return { lines, total: round2(lines.reduce((s, l) => s + l.lineTotal, 0)) };
  }

  async create(userId: string, items: BackOrderLineInput[], note?: string) {
    const lines = await this.priceLines(userId, items);
    const number = `BO-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const created = await this.prisma.backOrder.create({
      data: {
        number,
        userId,
        note: note?.trim().slice(0, 1000) || null,
        items: {
          create: lines.map((l) => ({
            productId: l.productId, variantId: l.variantId, quantity: l.quantity, requestedUnitPrice: l.unitPrice,
            title: l.title, variantLabel: l.variantLabel, sku: l.sku,
          })),
        },
      },
      include: INCLUDE,
    });
    await this.notifyAdmins(created);
    return this.view(created);
  }

  async mine(userId: string) {
    const list = await this.prisma.backOrder.findMany({ where: { userId }, include: INCLUDE, orderBy: { createdAt: 'desc' } });
    return list.map((b) => this.view(b));
  }

  async cancel(userId: string, id: string) {
    const b = await this.prisma.backOrder.findUnique({ where: { id } });
    if (!b) throw new NotFoundException('Back order not found');
    if (b.userId !== userId) throw new ForbiddenException('This is not your back order');
    if (b.status !== BackOrderStatus.REQUESTED) throw new BadRequestException('Only a request that is still waiting can be cancelled');
    const updated = await this.prisma.backOrder.update({ where: { id }, data: { status: BackOrderStatus.CANCELLED, decidedAt: new Date() }, include: INCLUDE });
    return this.view(updated);
  }

  // ── Admin ──

  async list(status?: string, search?: string) {
    const where: Prisma.BackOrderWhereInput = {};
    if (status && (Object.values(BackOrderStatus) as string[]).includes(status)) where.status = status as BackOrderStatus;
    const q = search?.trim();
    if (q) {
      where.OR = [
        { number: { contains: q, mode: 'insensitive' } },
        { user: { OR: [{ firstName: { contains: q, mode: 'insensitive' } }, { lastName: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }, { companyName: { contains: q, mode: 'insensitive' } }] } },
        { items: { some: { title: { contains: q, mode: 'insensitive' } } } },
      ];
    }
    const [list, counts] = await Promise.all([
      this.prisma.backOrder.findMany({ where, include: INCLUDE, orderBy: { createdAt: 'desc' }, take: 300 }),
      this.prisma.backOrder.groupBy({ by: ['status'], _count: true }),
    ]);
    return {
      backOrders: list.map((b) => this.view(b)),
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
    };
  }

  /** One request with what the order would be today: the customer's current prices, stock and saved addresses. */
  async detail(id: string) {
    const b = await this.prisma.backOrder.findUnique({ where: { id }, include: INCLUDE });
    if (!b) throw new NotFoundException('Back order not found');
    const v = this.view(b);
    let current: Record<string, number | null> = {};
    if (b.status === BackOrderStatus.REQUESTED) {
      try {
        const q = await this.orders.adminQuotePrices(b.userId, b.items.map((i) => ({ productId: i.productId, variantId: i.variantId, quantity: i.quantity })));
        current = Object.fromEntries(b.items.map((i, idx) => [i.id, q.prices[idx]?.unitPrice ?? null]));
      } catch (e) {
        this.logger.warn(`Could not price back order ${b.number}: ${e.message}`);
      }
    }
    const addresses = await this.prisma.address.findMany({ where: { userId: b.userId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }] });
    return { ...v, items: v.items.map((i: any) => ({ ...i, currentUnitPrice: current[i.id] ?? null })), addresses };
  }

  async approve(adminId: string, id: string, body: { items?: ConvertLineInput[]; addressId?: string; paymentMethod?: string; comment?: string }) {
    const b = await this.prisma.backOrder.findUnique({ where: { id }, include: INCLUDE });
    if (!b) throw new NotFoundException('Back order not found');
    if (b.status !== BackOrderStatus.REQUESTED) throw new BadRequestException('This back order has already been decided');

    // Lines: the admin's quantities and prices; any line they leave out (or set to 0) is dropped.
    const given = new Map((body.items || []).map((l) => [l.id, l]));
    const lines = [];
    for (const i of b.items) {
      const g = given.get(i.id);
      if (body.items && !g) continue;
      const quantity = g ? Number(g.quantity) : i.quantity;
      if (!Number.isInteger(quantity) || quantity < 0) throw new BadRequestException(`"${i.title}": quantity must be a whole number`);
      if (quantity === 0) continue;
      const unitPrice = g ? Number(g.unitPrice) : NaN;
      if (g && (!Number.isFinite(unitPrice) || unitPrice < 0)) throw new BadRequestException(`"${i.title}": enter a valid price`);
      lines.push({ productId: i.productId, variantId: i.variantId || undefined, quantity, unitPrice: g ? round2(unitPrice) : undefined, title: i.title });
    }
    if (!lines.length) throw new BadRequestException('Keep at least one product to make an order');

    // Prices not given: the customer's price today (not the one from the request).
    const missing = lines.filter((l) => l.unitPrice === undefined);
    if (missing.length) {
      const q = await this.orders.adminQuotePrices(b.userId, missing.map((l) => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity })));
      missing.forEach((l, idx) => {
        const p = q.prices[idx]?.unitPrice;
        if (p == null) throw new BadRequestException(`"${l.title}" can't be priced; enter a price`);
        l.unitPrice = p;
      });
    }

    const address = body.addressId
      ? await this.prisma.address.findFirst({ where: { id: body.addressId, userId: b.userId } })
      : await this.prisma.address.findFirst({ where: { userId: b.userId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }] });
    if (!address) throw new BadRequestException('The customer has no saved address. Ask them to add one under Addresses, then approve.');
    const u = b.user;
    const name = [u.firstName, u.lastName].filter(Boolean).join(' ') || u.companyName || u.email;
    if (!u.phone) throw new BadRequestException('The customer has no phone number on their account, which the order address needs.');
    const shipping = { fullName: name, phone: u.phone, email: u.email, street: address.street, city: address.city, state: address.state, zip: address.zip, country: address.country || 'India' };
    const paymentMethod = PAYMENT_METHODS.includes(body.paymentMethod || '') ? body.paymentMethod! : 'COD';

    // Creates the order (checks and reserves stock). If that fails nothing changes and the admin sees why.
    const order: any = await this.orders.adminCreateOrder(
      adminId,
      {
        userId: b.userId,
        items: lines.map((l) => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity, unitPrice: l.unitPrice })),
        shippingAddress: shipping,
        billingAddress: shipping,
        notes: [`From back order ${b.number}.`, b.note ? `Customer note: ${b.note}` : '', body.comment ? `Admin note: ${body.comment}` : ''].filter(Boolean).join(' '),
      } as any,
      { paymentProvider: paymentMethod },
    );

    const updated = await this.prisma.backOrder.update({
      where: { id },
      data: { status: BackOrderStatus.CONVERTED, orderId: order.id, adminComment: body.comment?.trim() || null, decidedAt: new Date(), decidedBy: adminId },
      include: INCLUDE,
    });
    await this.notifyCustomer(updated, `Your back order ${b.number} has been approved and order #${String(order.orderNumber).slice(0, 8).toUpperCase()} was created for it.${body.comment ? ` Note: ${body.comment}` : ''}`, 'Back order approved');
    return this.view(updated);
  }

  async reject(adminId: string, id: string, comment?: string) {
    const b = await this.prisma.backOrder.findUnique({ where: { id } });
    if (!b) throw new NotFoundException('Back order not found');
    if (b.status !== BackOrderStatus.REQUESTED) throw new BadRequestException('This back order has already been decided');
    const updated = await this.prisma.backOrder.update({
      where: { id },
      data: { status: BackOrderStatus.REJECTED, adminComment: comment?.trim() || null, decidedAt: new Date(), decidedBy: adminId },
      include: INCLUDE,
    });
    await this.notifyCustomer(updated, `Your back order ${b.number} could not be accepted.${comment ? ` Reason: ${comment}` : ''}`, 'Back order not accepted');
    return this.view(updated);
  }

  private async notifyCustomer(b: { id: string; userId: string; status: string; orderId: string | null }, message: string, title: string) {
    try {
      await this.notifications.createNotification(b.userId, 'SYSTEM' as any, title, message, { backOrderId: b.id, status: b.status, orderId: b.orderId });
    } catch (e) {
      this.logger.error(`Back order notification failed: ${e.message}`);
    }
  }

  private async notifyAdmins(b: any) {
    try {
      const admins = await this.prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } });
      const who = [b.user.firstName, b.user.lastName].filter(Boolean).join(' ') || b.user.email;
      for (const a of admins) {
        await this.notifications.createNotification(a.id, 'SYSTEM' as any, 'New back order request', `${who} asked for ${b.items.length} product${b.items.length === 1 ? '' : 's'} on back order (${b.number}).`, { backOrderId: b.id });
      }
    } catch (e) {
      this.logger.error(`Back order admin notification failed: ${e.message}`);
    }
  }
}
