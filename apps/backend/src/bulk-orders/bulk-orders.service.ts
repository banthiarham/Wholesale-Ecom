import { Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BulkOrderStatus } from '@prisma/client';
import { CreateBulkOrderDto } from './dto/create-bulk-order.dto';
import { OrdersService } from '../orders/orders.service';
import { PricingService } from '../pricing/pricing.service';
import { AddressDto } from '../orders/dto/create-order.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { NotificationsService } from '../notifications/notifications.service';
import { EmailService } from '../notifications/email.service';

const PRODUCT_SELECT = { id: true, title: true, handle: true, thumbnail: true, sku: true };
const USER_SELECT = { id: true, firstName: true, lastName: true, email: true, companyName: true };
const ORDER_SELECT = { id: true, orderNumber: true, status: true, totalAmount: true, createdAt: true };
const INCLUDE = { user: { select: USER_SELECT }, product: { select: PRODUCT_SELECT }, order: { select: ORDER_SELECT } };

export interface BulkOrderLine {
  productId: string;
  variantId: string | null;
  quantity: number;
  /** Price per unit (excl. GST) for this customer at this quantity, worked out when the request was made. */
  unitPrice: number;
  lineTotal: number;
  title: string;
  variantLabel: string | null;
  sku: string | null;
}

@Injectable()
export class BulkOrdersService {
  private readonly logger = new Logger(BulkOrdersService.name);

  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService,
    private emailService: EmailService,
    private ordersService: OrdersService,
    private pricingService: PricingService,
  ) {}

  private parseJson(text: string | undefined, what: string) {
    if (text == null || text === '') return undefined;
    try {
      return JSON.parse(text);
    } catch {
      throw new BadRequestException(`${what} is not valid`);
    }
  }

  /** Checks an address the same way checkout does; returns it cleaned. */
  private async checkAddress(raw: any, what: string) {
    if (!raw || typeof raw !== 'object') throw new BadRequestException(`${what} is required`);
    const dto = plainToInstance(AddressDto, raw);
    const errors = await validate(dto, { whitelist: true });
    if (errors.length) {
      const first = Object.values(errors[0].constraints || {})[0] || 'is not valid';
      throw new BadRequestException(`${what}: ${first}`);
    }
    const pick = ['fullName', 'phone', 'email', 'street', 'apartment', 'landmark', 'city', 'state', 'zip', 'country'];
    return Object.fromEntries(pick.filter((k) => dto[k] != null && dto[k] !== '').map((k) => [k, String(dto[k]).trim()]));
  }

  /** Products, variants and this customer's price for each line. */
  private async priceLines(raw: any, userId: string): Promise<BulkOrderLine[]> {
    if (!Array.isArray(raw) || raw.length === 0) throw new BadRequestException('Add at least one product');
    if (raw.length > 100) throw new BadRequestException('At most 100 products per bulk request');
    const lines: BulkOrderLine[] = [];
    const seen = new Set<string>();
    for (const r of raw) {
      const quantity = Number(r?.quantity);
      if (!r?.productId || typeof r.productId !== 'string') throw new BadRequestException('Each line needs a product');
      if (!Number.isInteger(quantity) || quantity < 1) throw new BadRequestException('Quantities must be whole numbers of 1 or more');
      const product = await this.prisma.product.findUnique({ where: { id: r.productId } });
      if (!product || product.status !== 'PUBLISHED') throw new BadRequestException('A selected product is no longer available');
      let variant: any = null;
      if (product.hasVariants) {
        if (!r.variantId) throw new BadRequestException(`Choose an option (e.g. size or colour) for "${product.title}"`);
        variant = await this.prisma.productVariant.findFirst({ where: { id: r.variantId, productId: product.id, isActive: true } });
        if (!variant) throw new BadRequestException(`That option of "${product.title}" is not available`);
      }
      const key = `${product.id}:${variant?.id || ''}`;
      if (seen.has(key)) throw new BadRequestException(`"${product.title}" is listed twice; change the quantity of one line instead`);
      seen.add(key);
      if (quantity < (product.moq || 1)) throw new BadRequestException(`"${product.title}": minimum order quantity is ${product.moq}`);
      const price = await this.pricingService.calculateEffectivePrice(product.id, quantity, userId, variant?.id);
      const unitPrice = Math.round(Number(price.finalPrice) * 100) / 100;
      lines.push({
        productId: product.id,
        variantId: variant?.id || null,
        quantity,
        unitPrice,
        lineTotal: Math.round(unitPrice * quantity * 100) / 100,
        title: product.title,
        variantLabel: variant ? Object.values((variant.options as Record<string, string>) || {}).join(' / ') : null,
        sku: variant?.sku || product.sku || null,
      });
    }
    return lines;
  }

  private generateBulkOrderNumber(): string {
    const rand = Math.random().toString(36).substring(2, 7).toUpperCase();
    return `BULK-${Date.now()}-${rand}`;
  }

  async create(dto: CreateBulkOrderDto, userId: string | null, attachmentUrl?: string) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (new Date(dto.expectedDeliveryDate) < today) throw new BadRequestException('Expected delivery date cannot be in the past');
    if (/^\s*-/.test(dto.quantity)) throw new BadRequestException('Quantity cannot be negative');
    if (dto.productId) {
      const product = await this.prisma.product.findUnique({ where: { id: dto.productId } });
      if (!product) throw new BadRequestException('Selected product was not found');
    }

    // A request with products, addresses and payment can be turned into an order when it is accepted.
    let items: BulkOrderLine[] | undefined;
    let shippingAddress: any;
    let billingAddress: any;
    const rawItems = this.parseJson(dto.items, 'Products');
    if (rawItems !== undefined) {
      if (!userId) throw new BadRequestException('Sign in to place a bulk order request');
      items = await this.priceLines(rawItems, userId);
      shippingAddress = await this.checkAddress(this.parseJson(dto.shippingAddress, 'Shipping address'), 'Shipping address');
      const rawBilling = this.parseJson(dto.billingAddress, 'Billing address');
      billingAddress = rawBilling ? await this.checkAddress(rawBilling, 'Billing address') : shippingAddress;
      if (!dto.paymentMethod) throw new BadRequestException('Choose how you will pay');
    }

    return this.prisma.bulkOrder.create({
      data: {
        bulkOrderNumber: this.generateBulkOrderNumber(),
        userId: userId || undefined,
        companyName: dto.companyName,
        contactPerson: dto.contactPerson,
        mobileNumber: dto.mobileNumber,
        email: dto.email,
        gstNumber: dto.gstNumber || null,
        businessAddress: dto.businessAddress,
        productId: dto.productId || null,
        products: dto.products,
        quantity: dto.quantity,
        budget: dto.budget,
        expectedDeliveryDate: new Date(dto.expectedDeliveryDate),
        message: dto.message,
        attachmentUrl: attachmentUrl || null,
        status: BulkOrderStatus.PENDING,
        ...(items
          ? {
              items: items as any,
              shippingAddress,
              billingAddress,
              paymentMethod: dto.paymentMethod,
              // Budget = what these lines cost the customer (excl. GST), so the list and the order agree.
              budget: `₹${items.reduce((s, l) => s + l.lineTotal, 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            }
          : {}),
      },
      include: INCLUDE,
    });
  }

  async findAll(status?: BulkOrderStatus, search?: string) {
    const where: any = {};
    if (status) where.status = status;
    if (search) {
      where.OR = [
        { bulkOrderNumber: { contains: search, mode: 'insensitive' } },
        { companyName: { contains: search, mode: 'insensitive' } },
        { contactPerson: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { mobileNumber: { contains: search, mode: 'insensitive' } },
      ];
    }

    return this.prisma.bulkOrder.findMany({
      where,
      include: INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findById(id: string) {
    const bulkOrder = await this.prisma.bulkOrder.findUnique({
      where: { id },
      include: INCLUDE,
    });
    if (!bulkOrder) throw new NotFoundException('Bulk order request not found');
    return bulkOrder;
  }

  async updateStatus(id: string, status: BulkOrderStatus, comment?: string, changedBy?: string) {
    const bulkOrder = await this.prisma.bulkOrder.findUnique({ where: { id } });
    if (!bulkOrder) throw new NotFoundException('Bulk order request not found');

    if (status === BulkOrderStatus.PENDING) throw new BadRequestException('Choose Accept or Reject');
    if (bulkOrder.status !== BulkOrderStatus.PENDING) {
      throw new BadRequestException('This request has already been decided');
    }

    // Accepting a request that has products and addresses creates the order straight away. If that fails
    // (e.g. not enough stock) nothing changes and the admin sees why.
    let orderId: string | undefined;
    if (status === BulkOrderStatus.ACCEPTED && Array.isArray(bulkOrder.items) && bulkOrder.items.length && !bulkOrder.orderId) {
      orderId = await this.createOrderFrom(bulkOrder, changedBy);
    }

    const updated = await this.prisma.bulkOrder.update({
      where: { id },
      data: { status, adminComment: comment ?? null, ...(orderId ? { orderId } : {}) },
      include: INCLUDE,
    });

    await this.prisma.bulkOrderStatusHistory.create({
      data: { bulkOrderId: id, status, comment: comment ?? null, changedBy: changedBy ?? null },
    });

    await this.notifyDecision(updated);

    return updated;
  }

  private async notifyDecision(bulkOrder: { id: string; userId: string | null; bulkOrderNumber: string; email: string; status: BulkOrderStatus; adminComment: string | null; order?: { id: string; orderNumber: string } | null }) {
    if (bulkOrder.userId) {
      try {
        await this.notificationsService.createNotification(
          bulkOrder.userId,
          'SYSTEM',
          `Bulk order request ${bulkOrder.status === BulkOrderStatus.ACCEPTED ? 'accepted' : 'rejected'}`,
          `Your bulk order request #${bulkOrder.bulkOrderNumber} has been ${bulkOrder.status === BulkOrderStatus.ACCEPTED ? 'accepted' : 'rejected'}.${bulkOrder.order ? ` Order #${bulkOrder.order.orderNumber.slice(0, 8).toUpperCase()} has been created for it.` : ''}${bulkOrder.adminComment ? ` Note: ${bulkOrder.adminComment}` : ''}`,
          { bulkOrderId: bulkOrder.id, status: bulkOrder.status, orderId: bulkOrder.order?.id || null },
        );
      } catch (err) {
        this.logger.error(`Failed to send in-app notification for bulk order ${bulkOrder.id}: ${err.message}`);
      }
    }

    try {
      await this.emailService.sendBulkOrderDecisionEmail(bulkOrder.email, bulkOrder.bulkOrderNumber, bulkOrder.status, bulkOrder.adminComment);
    } catch (err) {
      this.logger.error(`Failed to send decision email for bulk order ${bulkOrder.id}: ${err.message}`);
    }
  }

  /** Makes the order for an accepted request: same lines and prices, addresses and payment method. */
  private async createOrderFrom(bulkOrder: any, adminId?: string) {
    if (!bulkOrder.userId) throw new BadRequestException('This request has no customer account, so no order can be made from it');
    if (!bulkOrder.shippingAddress) throw new BadRequestException('This request has no shipping address');
    const lines = bulkOrder.items as BulkOrderLine[];
    const expected = new Date(bulkOrder.expectedDeliveryDate).toLocaleDateString('en-IN');
    const order = await this.ordersService.adminCreateOrder(
      adminId || bulkOrder.userId,
      {
        userId: bulkOrder.userId,
        items: lines.map((l) => ({ productId: l.productId, variantId: l.variantId || undefined, quantity: l.quantity, unitPrice: l.unitPrice })),
        shippingAddress: bulkOrder.shippingAddress,
        billingAddress: bulkOrder.billingAddress || bulkOrder.shippingAddress,
        notes: [
          `From bulk request ${bulkOrder.bulkOrderNumber}.`,
          `Company: ${bulkOrder.companyName}${bulkOrder.gstNumber ? `, GSTIN ${bulkOrder.gstNumber}` : ''}.`,
          `Contact: ${bulkOrder.contactPerson}, ${bulkOrder.mobileNumber}.`,
          `Expected delivery: ${expected}.`,
        ].join(' '),
      } as any,
      { paymentProvider: bulkOrder.paymentMethod || 'COD' },
    );
    // The invoice shows the customer's company and GSTIN from their account: fill them in if they're missing.
    const user = await this.prisma.user.findUnique({ where: { id: bulkOrder.userId }, select: { companyName: true, gstin: true } });
    const patch: any = {};
    if (user && !user.companyName && bulkOrder.companyName) patch.companyName = bulkOrder.companyName;
    if (user && !user.gstin && bulkOrder.gstNumber) patch.gstin = bulkOrder.gstNumber;
    if (Object.keys(patch).length) await this.prisma.user.update({ where: { id: bulkOrder.userId }, data: patch });
    return (order as any).id as string;
  }

  async findMineByUser(userId: string) {
    return this.prisma.bulkOrder.findMany({
      where: { userId },
      include: { product: { select: PRODUCT_SELECT }, order: { select: ORDER_SELECT } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getHistory(id: string) {
    const bulkOrder = await this.prisma.bulkOrder.findUnique({ where: { id } });
    if (!bulkOrder) throw new NotFoundException('Bulk order request not found');
    return this.prisma.bulkOrderStatusHistory.findMany({
      where: { bulkOrderId: id },
      orderBy: { createdAt: 'desc' },
    });
  }
}
