import { BadRequestException } from '@nestjs/common';

/** Shared sanity checks for coupons, seasonal discounts, payment offers and contract prices. */

const toDate = (label: string, v: string): Date => {
  const d = new Date(v);
  if (isNaN(d.getTime())) throw new BadRequestException(`${label} is not a valid date.`);
  return d;
};

/** A discount amount must be positive; a percentage can't exceed 100. */
export function assertDiscountValue(type: string | undefined, value: number | undefined, label = 'Discount value') {
  if (value === undefined || value === null) return;
  if (!Number.isFinite(Number(value)) || Number(value) <= 0) throw new BadRequestException(`${label} must be greater than 0.`);
  if (type === 'PERCENTAGE' && Number(value) > 100) throw new BadRequestException('A percentage discount cannot be more than 100%.');
  if (Number(value) > 1e9) throw new BadRequestException(`${label} is too large.`);
}

/** Both dates must parse, and the end can't be before the start. */
export function assertDateRange(start?: string, end?: string) {
  const s = start ? toDate('Start date', start) : undefined;
  const e = end ? toDate('End date', end) : undefined;
  if (s && e && e < s) throw new BadRequestException('End date cannot be before the start date.');
}

/** Optional numbers (min order value, max uses, min quantity …) can't be negative. */
export function assertNonNegative(label: string, value: number | undefined | null) {
  if (value === undefined || value === null) return;
  if (!Number.isFinite(Number(value)) || Number(value) < 0) throw new BadRequestException(`${label} cannot be negative.`);
}

/** Whole numbers only (counts, quantities). */
export function assertWholeNumber(label: string, value: number | undefined | null, min = 0) {
  if (value === undefined || value === null) return;
  if (!Number.isInteger(Number(value)) || Number(value) < min) throw new BadRequestException(`${label} must be a whole number of ${min} or more.`);
}

/** A price: finite, not negative, and small enough for the DECIMAL(12,2) column. */
export function assertPrice(label: string, value: number | undefined | null, { allowZero = true } = {}) {
  if (value === undefined || value === null) return;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0)) throw new BadRequestException(`${label} must be ${allowZero ? '0 or more' : 'greater than 0'}.`);
  if (n >= 1e10) throw new BadRequestException(`${label} is too large.`);
}
