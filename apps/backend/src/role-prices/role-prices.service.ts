import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRolePriceDto } from './dto/create-role-price.dto';
import { UpdateRolePriceDto } from './dto/update-role-price.dto';
import { BulkRolePriceDto } from './dto/bulk-role-price.dto';

@Injectable()
export class RolePricesService {
  constructor(private prisma: PrismaService) {}

  async findAll(productId?: string, roleId?: string) {
    const where: any = {};
    if (productId) where.productId = productId;
    if (roleId) where.roleId = roleId;

    const rolePrices = await this.prisma.rolePrice.findMany({
      where,
      include: {
        product: { select: { id: true, title: true, handle: true } },
        role: { select: { id: true, name: true, label: true, color: true, icon: true } },
      },
      orderBy: [{ productId: 'asc' }, { roleId: 'asc' }],
    });
    return rolePrices;
  }

  async findById(id: string) {
    const rolePrice = await this.prisma.rolePrice.findUnique({
      where: { id },
      include: {
        product: { select: { id: true, title: true, handle: true } },
        role: { select: { id: true, name: true, label: true, color: true, icon: true } },
      },
    });
    if (!rolePrice) throw new NotFoundException(`Role price "${id}" not found`);
    return rolePrice;
  }

  async create(dto: CreateRolePriceDto) {
    // Verify product and role exist
    const product = await this.prisma.product.findUnique({ where: { id: dto.productId } });
    if (!product) throw new NotFoundException(`Product "${dto.productId}" not found`);

    const role = await this.prisma.role.findUnique({ where: { id: dto.roleId } });
    if (!role) throw new NotFoundException(`Role "${dto.roleId}" not found`);

    // A role can have multiple quantity tiers per product now — uniqueness is scoped to
    // the specific tier (same productId+roleId+minQty), not the whole role anymore.
    const minQty = dto.minQty ?? 1;
    const existing = await this.prisma.rolePrice.findUnique({
      where: { productId_roleId_minQty: { productId: dto.productId, roleId: dto.roleId, minQty } },
    });
    if (existing) {
      throw new ConflictException(
        `A tier at minimum quantity ${minQty} already exists for product "${product.title}" and role "${role.label}". Use PUT to update it.`,
      );
    }

    return this.prisma.rolePrice.create({
      data: {
        productId: dto.productId,
        roleId: dto.roleId,
        price: dto.price,
        minQty: dto.minQty ?? 1,
        isActive: dto.isActive ?? true,
        // Typed by the admin: an own price, so a later margin reprice (e.g. saving the product) keeps it.
        priceManual: true,
      },
      include: {
        product: { select: { id: true, title: true, handle: true } },
        role: { select: { id: true, name: true, label: true, color: true, icon: true } },
      },
    });
  }

  async update(id: string, dto: UpdateRolePriceDto) {
    const existing = await this.prisma.rolePrice.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Role price "${id}" not found`);

    if (dto.minQty !== undefined && dto.minQty !== existing.minQty) {
      const duplicateTier = await this.prisma.rolePrice.findUnique({
        where: {
          productId_roleId_minQty: {
            productId: existing.productId,
            roleId: existing.roleId,
            minQty: dto.minQty,
          },
        },
      });
      if (duplicateTier) {
        throw new ConflictException(
          `A tier at minimum quantity ${dto.minQty} already exists for this product and role.`,
        );
      }
    }

    return this.prisma.rolePrice.update({
      where: { id },
      data: {
        ...(dto.price !== undefined && { price: dto.price }),
        // A changed price is now the admin's own price: margin repricing must not overwrite it.
        ...(dto.price !== undefined && Number(dto.price) !== Number(existing.price) && { priceManual: true }),
        ...(dto.minQty !== undefined && { minQty: dto.minQty }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      },
      include: {
        product: { select: { id: true, title: true, handle: true } },
        role: { select: { id: true, name: true, label: true, color: true, icon: true } },
      },
    });
  }

  async remove(id: string) {
    const existing = await this.prisma.rolePrice.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Role price "${id}" not found`);
    return this.prisma.rolePrice.delete({ where: { id } });
  }

  async bulkSet(dto: BulkRolePriceDto) {
    // Verify product exists
    const product = await this.prisma.product.findUnique({ where: { id: dto.productId } });
    if (!product) throw new NotFoundException(`Product "${dto.productId}" not found`);

    const seenTiers = new Set<string>();
    for (const entry of dto.prices) {
      const minQty = entry.minQty ?? 1;
      const key = `${entry.roleId}:${minQty}`;
      if (seenTiers.has(key)) {
        throw new BadRequestException(`Duplicate minimum quantity ${minQty} for the same role is not allowed`);
      }
      seenTiers.add(key);
    }

    // Matrix saves are authoritative for the selected product: removing a quantity row or
    // clearing a role cell in the modal must remove that stored tier too. Keep the original
    // upsert behavior as the default for any older callers of this endpoint.
    if (dto.replaceExisting) {
      const roleIds = [...new Set(dto.prices.map((entry) => entry.roleId))];
      if (roleIds.length > 0) {
        const validRoleCount = await this.prisma.role.count({ where: { id: { in: roleIds } } });
        if (validRoleCount !== roleIds.length) {
          throw new NotFoundException('One or more selected roles no longer exist');
        }
      }

      return this.prisma.$transaction(async (tx) => {
        await tx.rolePrice.deleteMany({ where: { productId: dto.productId } });
        if (dto.prices.length > 0) {
          await tx.rolePrice.createMany({
            data: dto.prices.map((entry) => ({
              productId: dto.productId,
              roleId: entry.roleId,
              price: entry.price,
              minQty: entry.minQty ?? 1,
              isActive: entry.isActive ?? true,
              priceManual: true,
            })),
          });
        }
        return tx.rolePrice.findMany({
          where: { productId: dto.productId },
          include: { role: { select: { id: true, name: true, label: true, color: true } } },
          orderBy: [{ minQty: 'asc' }, { roleId: 'asc' }],
        });
      });
    }

    const results = [];

    for (const entry of dto.prices) {
      // Verify role exists
      const role = await this.prisma.role.findUnique({ where: { id: entry.roleId } });
      if (!role) {
        throw new NotFoundException(`Role "${entry.roleId}" not found`);
      }

      // Upsert one tier (keyed by minQty, default 1) per role — this bulk tool remains a
      // quick "set the base price for every role" action; per-role multi-tier management
      // happens via create()/update() on individual tiers.
      const minQty = entry.minQty ?? 1;
      const result = await this.prisma.rolePrice.upsert({
        where: { productId_roleId_minQty: { productId: dto.productId, roleId: entry.roleId, minQty } },
        update: {
          price: entry.price,
          isActive: true,
          priceManual: true,
        },
        create: {
          productId: dto.productId,
          roleId: entry.roleId,
          price: entry.price,
          minQty,
          isActive: true,
          priceManual: true,
        },
        include: {
          role: { select: { id: true, name: true, label: true, color: true } },
        },
      });
      results.push(result);
    }

    return results;
  }
}
