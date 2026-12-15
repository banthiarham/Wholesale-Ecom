import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCouponDto } from './dto/create-coupon.dto';
import { assertDiscountValue, assertDateRange, assertNonNegative, assertWholeNumber, assertPrice } from './validation';

@Injectable()
export class CouponsService {
  constructor(private prisma: PrismaService) {}

  async findAll() {
    // Personal loyalty-reward coupons are managed from the user's Loyalty tab, not the coupon list.
    return this.prisma.coupon.findMany({ where: { userId: null }, orderBy: { createdAt: 'desc' } });
  }

  async findByCode(code: string) {
    const coupon = await this.prisma.coupon.findUnique({ where: { code: code.toUpperCase() } });
    if (!coupon) throw new NotFoundException('Coupon not found');
    return coupon;
  }

  async create(dto: CreateCouponDto) {
    assertDiscountValue(dto.type, dto.value, 'Coupon value');
    assertDateRange(dto.startDate, dto.endDate);
    assertNonNegative('Minimum order value', dto.minOrderValue);
    assertWholeNumber('Maximum uses', dto.maxUses, 1);
    if (!dto.code?.trim()) throw new BadRequestException('Coupon code is required.');
    return this.prisma.coupon.create({
      data: {
        code: dto.code.toUpperCase(),
        type: dto.type,
        value: dto.value,
        minOrderValue: dto.minOrderValue || null,
        maxUses: dto.maxUses || null,
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
      },
    });
  }

  async update(id: string, dto: Partial<CreateCouponDto>) {
    assertDiscountValue(dto.type, dto.value, 'Coupon value');
    assertDateRange(dto.startDate, dto.endDate);
    assertNonNegative('Minimum order value', dto.minOrderValue);
    assertWholeNumber('Maximum uses', dto.maxUses, 1);
    const data: any = { ...dto };
    if (dto.startDate) data.startDate = new Date(dto.startDate);
    if (dto.endDate) data.endDate = new Date(dto.endDate);
    if (dto.code) data.code = dto.code.toUpperCase();
    return this.prisma.coupon.update({ where: { id }, data });
  }

  async remove(id: string) {
    await this.prisma.coupon.delete({ where: { id } });
    return { success: true };
  }
}
