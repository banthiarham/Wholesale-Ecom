import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OrderStatus, PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentReceiptsService } from './payment-receipts.service';

export interface AllocationInput { orderId: string; amount: number }

export interface CustomerReceiptInput {
  userId?: string;
  amount: number;
  method: string;
  reference?: string;
  receivedAt?: string;
  note?: string;
  proofUrl?: string;
  proofName?: string;
  removeProof?: boolean;
  allocations?: AllocationInput[];
}

export interface ReceiptListFilters {
  q?: string;
  userId?: string;
  status?: string;
  method?: string;
  from?: string;
  to?: string;
  skip?: number;
  take?: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const orderLabel = (o: { invoiceNumber: string | null; orderNumber: string }) => o.invoiceNumber || `#${o.orderNumber.slice(0, 8).toUpperCase()}`;
const money = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const RECEIPT_INCLUDE = {
  user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, companyName: true, gstin: true } },
  allocations: {
    orderBy: { createdAt: 'asc' as const },
    include: { payment: { select: { orderId: true, order: { select: { id: true, orderNumber: true, invoiceNumber: true, totalAmount: true, createdAt: true } } } } },
  },
} satisfies Prisma.CustomerReceiptInclude;

type ReceiptWithRelations = Prisma.CustomerReceiptGetPayload<{ include: typeof RECEIPT_INCLUDE }>;

/**
 * Receipts recorded against a customer (Admin > Users > Receipts). A receipt can be split across the customer's
 * open orders: each split is a verified PaymentReceipt row linked back to the receipt, so the order's paid status,
 * the invoice and the ledger all follow. Whatever is not allocated stays on account as an advance.
 * A wrong receipt is reversed (kept for the record, no longer counted), never deleted.
 */
@Injectable()
export class CustomerReceiptsService {
  private readonly logger = new Logger(CustomerReceiptsService.name);

  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    private orderReceipts: PaymentReceiptsService,
  ) {}

  // ── Payment methods ──

  listMethods(includeInactive = false) {
    return this.prisma.paymentMethod.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async addMethod(labelInput: string) {
    const label = String(labelInput || '').trim().slice(0, 40);
    if (!label) throw new BadRequestException('Enter a name for the payment method');
    const code = label.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!code) throw new BadRequestException('Enter a name with letters or numbers');
    const existing = await this.prisma.paymentMethod.findUnique({ where: { code } });
    if (existing) {
      if (existing.isActive) throw new BadRequestException(`"${existing.label}" already exists`);
      return this.prisma.paymentMethod.update({ where: { code }, data: { isActive: true } });
    }
    const last = await this.prisma.paymentMethod.findFirst({ orderBy: { sortOrder: 'desc' } });
    return this.prisma.paymentMethod.create({ data: { code, label, sortOrder: (last?.sortOrder ?? 0) + 1 } });
  }

  async setMethodActive(id: string, isActive: boolean) {
    const method = await this.prisma.paymentMethod.findUnique({ where: { id } });
    if (!method) throw new NotFoundException('Payment method not found');
    return this.prisma.paymentMethod.update({ where: { id }, data: { isActive } });
  }

  /** Built-in methods can only be hidden; a custom one that no receipt uses can be removed. */
  async removeMethod(id: string) {
    const method = await this.prisma.paymentMethod.findUnique({ where: { id } });
    if (!method) throw new NotFoundException('Payment method not found');
    const used = await this.prisma.customerReceipt.count({ where: { method: method.code } });
    if (method.isSystem || used > 0) {
      return this.prisma.paymentMethod.update({ where: { id }, data: { isActive: false } });
    }
    await this.prisma.paymentMethod.delete({ where: { id } });
    return { id, deleted: true };
  }

  // ── Reading ──

  private shape(r: ReceiptWithRelations) {
    const live = r.allocations.filter((a) => a.status === 'VERIFIED');
    const allocated = round2(live.reduce((s, a) => s + Number(a.amount), 0));
    const amount = Number(r.amount);
    return {
      ...r,
      amount,
      allocated: r.status === 'ACTIVE' ? allocated : 0,
      unallocated: r.status === 'ACTIVE' ? round2(Math.max(0, amount - allocated)) : 0,
      allocations: live.map((a) => ({
        id: a.id,
        amount: Number(a.amount),
        orderId: a.payment.orderId,
        orderNumber: a.payment.order.orderNumber,
        invoiceNumber: a.payment.order.invoiceNumber,
        orderTotal: Number(a.payment.order.totalAmount),
        orderDate: a.payment.order.createdAt,
      })),
    };
  }

  async list(f: ReceiptListFilters) {
    const where: Prisma.CustomerReceiptWhereInput = {};
    if (f.userId) where.userId = f.userId;
    if (f.status === 'ACTIVE' || f.status === 'REVERSED') where.status = f.status;
    if (f.method) where.method = f.method;
    if (f.from || f.to) {
      where.receivedAt = {};
      if (f.from) (where.receivedAt as any).gte = new Date(f.from);
      if (f.to) { const t = new Date(f.to); t.setHours(23, 59, 59, 999); (where.receivedAt as any).lte = t; }
    }
    const q = f.q?.trim();
    if (q) {
      where.OR = [
        { receiptNumber: { contains: q, mode: 'insensitive' } },
        { reference: { contains: q, mode: 'insensitive' } },
        { user: { firstName: { contains: q, mode: 'insensitive' } } },
        { user: { lastName: { contains: q, mode: 'insensitive' } } },
        { user: { email: { contains: q, mode: 'insensitive' } } },
        { user: { companyName: { contains: q, mode: 'insensitive' } } },
      ];
    }
    const take = Math.min(Math.max(Number(f.take) || 25, 1), 200);
    const skip = Math.max(Number(f.skip) || 0, 0);
    const [rows, total, activeSum] = await Promise.all([
      this.prisma.customerReceipt.findMany({ where, include: RECEIPT_INCLUDE, orderBy: [{ receivedAt: 'desc' }, { createdAt: 'desc' }], skip, take }),
      this.prisma.customerReceipt.count({ where }),
      this.prisma.customerReceipt.aggregate({ where: { ...where, status: 'ACTIVE' }, _sum: { amount: true } }),
    ]);
    return { receipts: rows.map((r) => this.shape(r)), total, activeTotal: Number(activeSum._sum.amount || 0) };
  }

  async get(id: string) {
    const r = await this.prisma.customerReceipt.findUnique({ where: { id }, include: RECEIPT_INCLUDE });
    if (!r) throw new NotFoundException('Receipt not found');
    return this.shape(r);
  }

  /**
   * The customer's orders that can still take money, with what is left to pay. When editing a receipt its own
   * allocations are left out of "paid" so they can be changed, and are returned as `allocated`.
   */
  async openOrders(userId: string, excludeReceiptId?: string) {
    const orders = await this.prisma.order.findMany({
      where: { userId, status: { not: OrderStatus.CANCELLED } },
      include: { payment: { include: { receipts: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const result = [];
    for (const o of orders) {
      if (o.payment && ([PaymentStatus.REFUNDED, PaymentStatus.REFUND_PENDING] as string[]).includes(o.payment.status)) continue;
      const receipts = o.payment?.receipts || [];
      const own = receipts.filter((r) => excludeReceiptId && r.customerReceiptId === excludeReceiptId && r.status === 'VERIFIED');
      const others = o.payment ? { ...o.payment, receipts: receipts.filter((r) => !own.includes(r)) } : null;
      const summary = PaymentReceiptsService.accountSummary(Number(o.totalAmount), others as any);
      const allocated = round2(own.reduce((s, r) => s + Number(r.amount), 0));
      if (summary.balance <= 0 && allocated <= 0) continue;
      result.push({
        id: o.id,
        orderNumber: o.orderNumber,
        invoiceNumber: o.invoiceNumber,
        status: o.status,
        createdAt: o.createdAt,
        total: round2(Number(o.totalAmount)),
        paid: summary.paid,
        balance: summary.balance,
        allocated,
      });
    }
    return result;
  }

  // ── Writing ──

  private async nextNumber(tx: Prisma.TransactionClient) {
    const rows = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('"CustomerReceipt_number_seq"') AS n`;
    return `RCT-${String(rows[0].n).padStart(6, '0')}`;
  }

  private async validateCommon(input: CustomerReceiptInput, currentMethod?: string) {
    const amount = round2(Number(input.amount));
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('Enter an amount greater than 0');
    if (amount > 9999999999) throw new BadRequestException('That amount is too large');
    const code = String(input.method || '').trim().toUpperCase();
    if (!code) throw new BadRequestException('Choose how the payment was made');
    const method = await this.prisma.paymentMethod.findUnique({ where: { code } });
    if (!method || (!method.isActive && code !== currentMethod)) throw new BadRequestException('Choose a valid payment method');
    const receivedAt = input.receivedAt ? new Date(input.receivedAt) : new Date();
    if (isNaN(receivedAt.getTime())) throw new BadRequestException('Enter a valid payment date');
    if (receivedAt.getTime() > Date.now() + 86400000) throw new BadRequestException('The payment date cannot be in the future');
    return { amount, code, receivedAt };
  }

  /** Replaces a receipt's order allocations with the given ones. Returns the payment ids to recompute afterwards. */
  private async setAllocations(
    tx: Prisma.TransactionClient,
    receipt: { id: string; receiptNumber: string; userId: string; amount: Prisma.Decimal | number; method: string; reference: string | null; receivedAt: Date },
    allocations: AllocationInput[],
    adminId: string,
  ): Promise<string[]> {
    const wanted = new Map<string, number>();
    for (const a of allocations) {
      const amt = round2(Number(a.amount));
      if (!a.orderId || !Number.isFinite(amt) || amt < 0) throw new BadRequestException('Check the amounts allocated to orders');
      if (amt === 0) continue;
      wanted.set(a.orderId, round2((wanted.get(a.orderId) || 0) + amt));
    }
    const sum = round2([...wanted.values()].reduce((s, v) => s + v, 0));
    if (sum > Number(receipt.amount) + 0.005) {
      throw new BadRequestException(`You allocated ${money(sum)}, which is more than the receipt amount of ${money(Number(receipt.amount))}`);
    }

    const affected = new Set<string>();
    const existing = await tx.paymentReceipt.findMany({ where: { customerReceiptId: receipt.id } });
    existing.forEach((e) => affected.add(e.paymentId));
    await tx.paymentReceipt.deleteMany({ where: { customerReceiptId: receipt.id } });

    for (const [orderId, amount] of wanted) {
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { payment: { include: { receipts: true } } } });
      if (!order || order.userId !== receipt.userId) throw new BadRequestException('One of the orders does not belong to this customer');
      if (order.status === OrderStatus.CANCELLED) throw new BadRequestException(`Order ${orderLabel(order)} is cancelled`);
      if (order.payment && ([PaymentStatus.REFUNDED, PaymentStatus.REFUND_PENDING] as string[]).includes(order.payment.status)) {
        throw new BadRequestException(`Order ${orderLabel(order)} has been refunded`);
      }
      // Our own old allocations were deleted above, so what remains is what other payments already cover.
      const summary = PaymentReceiptsService.accountSummary(Number(order.totalAmount), order.payment ? { ...order.payment, receipts: order.payment.receipts.filter((r) => r.customerReceiptId !== receipt.id) } as any : null);
      if (amount > summary.balance + 0.005) {
        throw new BadRequestException(`Order ${orderLabel(order)} only has ${money(summary.balance)} left to pay`);
      }
      const payment = order.payment
        ?? (await tx.payment.create({ data: { orderId, provider: receipt.method, amount: Number(order.totalAmount), status: PaymentStatus.PENDING } }));
      await tx.paymentReceipt.create({
        data: {
          paymentId: payment.id,
          amount,
          method: receipt.method,
          reference: receipt.reference,
          receivedAt: receipt.receivedAt,
          note: `Receipt ${receipt.receiptNumber}`,
          status: 'VERIFIED',
          submittedBy: adminId,
          submittedVia: 'ADMIN',
          verifiedBy: adminId,
          verifiedAt: new Date(),
          customerReceiptId: receipt.id,
        },
      });
      affected.add(payment.id);
    }
    return [...affected];
  }

  private async recomputeAll(paymentIds: string[]) {
    for (const id of paymentIds) {
      try { await this.orderReceipts.recompute(id); } catch (err: any) { this.logger.warn(`Recompute failed for payment ${id}: ${err?.message}`); }
    }
  }

  async create(adminId: string, input: CustomerReceiptInput) {
    if (!input.userId) throw new BadRequestException('Choose the customer');
    const user = await this.prisma.user.findUnique({ where: { id: input.userId }, select: { id: true } });
    if (!user) throw new NotFoundException('Customer not found');
    const { amount, code, receivedAt } = await this.validateCommon(input);

    const { id, affected } = await this.prisma.$transaction(async (tx) => {
      const receipt = await tx.customerReceipt.create({
        data: {
          receiptNumber: await this.nextNumber(tx),
          userId: input.userId!,
          amount,
          method: code,
          reference: input.reference?.trim() || null,
          receivedAt,
          note: input.note?.trim() || null,
          proofUrl: input.proofUrl || null,
          proofName: input.proofName || null,
          createdBy: adminId,
        },
      });
      const affected = await this.setAllocations(tx, receipt, input.allocations || [], adminId);
      return { id: receipt.id, affected };
    });
    await this.recomputeAll(affected);

    const created = await this.get(id);
    await this.notify(created.user.id, 'Payment received', `We received ${money(amount)} from you (receipt ${created.receiptNumber}).`, { receiptId: id });
    return created;
  }

  async update(id: string, adminId: string, input: CustomerReceiptInput) {
    const current = await this.prisma.customerReceipt.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Receipt not found');
    if (current.status === 'REVERSED') throw new BadRequestException('A reversed receipt cannot be edited');
    const { amount, code, receivedAt } = await this.validateCommon(input, current.method);

    const affected = await this.prisma.$transaction(async (tx) => {
      const receipt = await tx.customerReceipt.update({
        where: { id },
        data: {
          amount,
          method: code,
          reference: input.reference?.trim() || null,
          receivedAt,
          note: input.note?.trim() || null,
          updatedBy: adminId,
          ...(input.proofUrl ? { proofUrl: input.proofUrl, proofName: input.proofName || null } : input.removeProof ? { proofUrl: null, proofName: null } : {}),
        },
      });
      // Allocations not sent keep what they had (rebuilt so the new method / reference / date carry over).
      const keep = input.allocations
        ?? (await tx.paymentReceipt.findMany({ where: { customerReceiptId: id, status: 'VERIFIED' }, include: { payment: { select: { orderId: true } } } }))
          .map((a) => ({ orderId: a.payment.orderId, amount: Number(a.amount) }));
      return this.setAllocations(tx, receipt, keep, adminId);
    });
    await this.recomputeAll(affected);
    return this.get(id);
  }

  /**
   * Links an existing receipt to one order (from the order page): sets how much of the receipt goes to that order,
   * keeping its other allocations. The money comes out of what the receipt still holds on account.
   */
  async link(id: string, adminId: string, orderId: string, amountInput: number) {
    const amount = round2(Number(amountInput));
    if (!orderId) throw new BadRequestException('Choose the order');
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('Enter an amount greater than 0');
    const receipt = await this.prisma.customerReceipt.findUnique({ where: { id } });
    if (!receipt) throw new NotFoundException('Receipt not found');
    if (receipt.status === 'REVERSED') throw new BadRequestException('A reversed receipt cannot be linked');

    const affected = await this.prisma.$transaction(async (tx) => {
      const current = await tx.paymentReceipt.findMany({ where: { customerReceiptId: id, status: 'VERIFIED' }, include: { payment: { select: { orderId: true } } } });
      const others = current.filter((a) => a.payment.orderId !== orderId).map((a) => ({ orderId: a.payment.orderId, amount: Number(a.amount) }));
      const free = round2(Number(receipt.amount) - others.reduce((s, a) => s + a.amount, 0));
      if (amount > free + 0.005) throw new BadRequestException(`Receipt ${receipt.receiptNumber} only has ${money(Math.max(0, free))} left to apply`);
      return this.setAllocations(tx, receipt, [...others, { orderId, amount }], adminId);
    });
    await this.recomputeAll(affected);
    await this.prisma.customerReceipt.update({ where: { id }, data: { updatedBy: adminId } });
    return this.get(id);
  }

  /** Takes a receipt off one order. The money goes back on the customer's account as an advance. */
  async unlink(id: string, adminId: string, orderId: string) {
    const receipt = await this.prisma.customerReceipt.findUnique({ where: { id } });
    if (!receipt) throw new NotFoundException('Receipt not found');
    if (receipt.status === 'REVERSED') throw new BadRequestException('This receipt is reversed');
    const affected = await this.prisma.$transaction(async (tx) => {
      const current = await tx.paymentReceipt.findMany({ where: { customerReceiptId: id, status: 'VERIFIED' }, include: { payment: { select: { orderId: true } } } });
      if (!current.some((a) => a.payment.orderId === orderId)) throw new BadRequestException('This receipt is not linked to that order');
      const keep = current.filter((a) => a.payment.orderId !== orderId).map((a) => ({ orderId: a.payment.orderId, amount: Number(a.amount) }));
      return this.setAllocations(tx, receipt, keep, adminId);
    });
    await this.recomputeAll(affected);
    await this.prisma.customerReceipt.update({ where: { id }, data: { updatedBy: adminId } });
    return this.get(id);
  }

  async reverse(id: string, adminId: string, reasonInput?: string) {
    const reason = reasonInput?.trim();
    if (!reason) throw new BadRequestException('Give a reason for reversing this receipt');
    const current = await this.prisma.customerReceipt.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Receipt not found');
    if (current.status === 'REVERSED') throw new BadRequestException('This receipt is already reversed');

    const affected = await this.prisma.$transaction(async (tx) => {
      const allocs = await tx.paymentReceipt.findMany({ where: { customerReceiptId: id } });
      await tx.paymentReceipt.updateMany({
        where: { customerReceiptId: id },
        data: { status: 'REJECTED', rejectReason: `Receipt ${current.receiptNumber} reversed: ${reason}`, verifiedBy: adminId, verifiedAt: new Date() },
      });
      await tx.customerReceipt.update({ where: { id }, data: { status: 'REVERSED', reversedAt: new Date(), reversedBy: adminId, reverseReason: reason, updatedBy: adminId } });
      return [...new Set(allocs.map((a) => a.paymentId))];
    });
    await this.recomputeAll(affected);

    await this.notify(current.userId, 'Payment reversed', `Receipt ${current.receiptNumber} for ${money(Number(current.amount))} was reversed: ${reason}`, { receiptId: id });
    return this.get(id);
  }

  private async notify(userId: string, title: string, message: string, data: any) {
    try {
      await this.notifications.createNotification(userId, 'PAYMENT', title, message, data);
    } catch (err: any) {
      this.logger.warn(`Notification failed: ${err?.message}`);
    }
  }
}
