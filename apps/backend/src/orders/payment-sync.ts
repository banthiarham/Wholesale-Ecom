import { PaymentStatus } from '@prisma/client';

/**
 * Keeps the payment record in step with the order: once an order is Confirmed, Processing, Shipped or Delivered
 * an online payment counts as received. Money paid outside the site (cash, bank, UPI, cheque) is only paid once a
 * receipt is recorded. Captured and refunded payments are never touched.
 */
export const OFFLINE_PROVIDERS = new Set(['COD', 'BANK_TRANSFER', 'UPI', 'CASH', 'CHEQUE']);

export async function syncPaymentWithOrderStatus(db: { payment: any; order: any; paymentReceipt?: any }, orderId: string, orderStatus: string) {
  if (!['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED'].includes(orderStatus)) return;
  let payment = await db.payment.findUnique({ where: { orderId } });
  if (!payment) {
    // An order without a payment record (e.g. made by an admin before records were created): add one as Cash on Delivery.
    const order = await db.order.findUnique({ where: { id: orderId }, select: { totalAmount: true } });
    if (!order) return;
    payment = await db.payment.create({ data: { orderId, provider: 'COD', amount: order.totalAmount, status: PaymentStatus.PENDING } });
  }
  if (!([PaymentStatus.PENDING, PaymentStatus.AUTHORIZED, PaymentStatus.FAILED, PaymentStatus.CANCELLED] as string[]).includes(payment.status)) return;
  // Part payments recorded: the receipts decide when the order is paid, not its delivery progress.
  if (db.paymentReceipt && (await db.paymentReceipt.count({ where: { paymentId: payment.id, status: { not: 'REJECTED' } } })) > 0) return;
  if (OFFLINE_PROVIDERS.has(String(payment.provider).toUpperCase())) return;
  await db.payment.update({ where: { orderId }, data: { status: PaymentStatus.CAPTURED } });
}
