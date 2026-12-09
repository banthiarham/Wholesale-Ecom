import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { diskStorage } from 'multer';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CustomerReceiptsService, AllocationInput } from './customer-receipts.service';

const PROOF_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'];
const PROOF_DIR = 'payment-proofs';

const proofUpload = FileInterceptor('proof', {
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) =>
    PROOF_TYPES.includes(file.mimetype) ? cb(null, true) : cb(new BadRequestException('Proof must be an image (JPG, PNG, WEBP) or a PDF'), false),
  storage: diskStorage({
    destination: (_req, _file, cb) => {
      const dir = path.join(process.cwd(), 'uploads', PROOF_DIR);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    // Unguessable name: proofs can show bank details.
    filename: (_req, file, cb) => cb(null, `${randomUUID()}${path.extname(file.originalname).toLowerCase().slice(0, 8)}`),
  }),
});

/** Multipart bodies arrive as strings: allocations are sent as a JSON array. */
function parseAllocations(raw?: string): AllocationInput[] | undefined {
  if (raw === undefined || raw === '') return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error();
    return parsed.map((a: any) => ({ orderId: String(a.orderId), amount: Number(a.amount) }));
  } catch {
    throw new BadRequestException('The order allocations could not be read');
  }
}

function toInput(body: Record<string, string>, file?: Express.Multer.File) {
  return {
    userId: body.userId,
    amount: Number(body.amount),
    method: body.method,
    reference: body.reference,
    receivedAt: body.receivedAt,
    note: body.note,
    proofUrl: file ? `/uploads/${PROOF_DIR}/${file.filename}` : undefined,
    proofName: file ? file.originalname.slice(0, 200) : undefined,
    removeProof: body.removeProof === 'true',
    allocations: parseAllocations(body.allocations),
  };
}

@ApiTags('Customer receipts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('receipts')
export class CustomerReceiptsController {
  constructor(private receipts: CustomerReceiptsService) {}

  @Get()
  @ApiOperation({ summary: 'List customer receipts with filters (Admin)' })
  list(
    @Query('q') q?: string,
    @Query('userId') userId?: string,
    @Query('status') status?: string,
    @Query('method') method?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('skip') skip?: string,
    @Query('take') take?: string,
  ) {
    return this.receipts.list({ q, userId, status, method, from, to, skip: Number(skip), take: Number(take) });
  }

  // ── Payment methods (before ':id' so the paths don't clash) ──

  @Get('methods')
  @ApiOperation({ summary: 'Payment methods (Admin)' })
  methods(@Query('all') all?: string) {
    return this.receipts.listMethods(all === 'true');
  }

  @Post('methods')
  @ApiOperation({ summary: 'Add a payment method (Admin)' })
  addMethod(@Body('label') label: string) {
    return this.receipts.addMethod(label);
  }

  @Patch('methods/:id')
  @ApiOperation({ summary: 'Show or hide a payment method (Admin)' })
  setMethodActive(@Param('id') id: string, @Body('isActive') isActive: boolean) {
    return this.receipts.setMethodActive(id, !!isActive);
  }

  @Delete('methods/:id')
  @ApiOperation({ summary: 'Remove a custom payment method, or hide a built-in / used one (Admin)' })
  removeMethod(@Param('id') id: string) {
    return this.receipts.removeMethod(id);
  }

  @Get('open-orders/:userId')
  @ApiOperation({ summary: "A customer's orders that can still take payment, with balances (Admin)" })
  openOrders(@Param('userId') userId: string, @Query('excludeReceiptId') excludeReceiptId?: string) {
    return this.receipts.openOrders(userId, excludeReceiptId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One receipt with its order allocations (Admin)' })
  get(@Param('id') id: string) {
    return this.receipts.get(id);
  }

  @Post()
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Record a receipt from a customer and allocate it to orders (Admin)' })
  @UseInterceptors(proofUpload)
  create(@CurrentUser() admin: any, @Body() body: Record<string, string>, @UploadedFile() file?: Express.Multer.File) {
    return this.receipts.create(admin.id, toInput(body, file));
  }

  @Put(':id')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Edit a receipt and/or change its order allocations (Admin)' })
  @UseInterceptors(proofUpload)
  update(@Param('id') id: string, @CurrentUser() admin: any, @Body() body: Record<string, string>, @UploadedFile() file?: Express.Multer.File) {
    return this.receipts.update(id, admin.id, toInput(body, file));
  }

  @Post(':id/link')
  @ApiOperation({ summary: 'Apply part of an existing receipt to an order (Admin)' })
  link(@Param('id') id: string, @CurrentUser() admin: any, @Body('orderId') orderId: string, @Body('amount') amount: number) {
    return this.receipts.link(id, admin.id, orderId, Number(amount));
  }

  @Delete(':id/allocations/:orderId')
  @ApiOperation({ summary: 'Take a receipt off an order; the money goes back on account (Admin)' })
  unlink(@Param('id') id: string, @Param('orderId') orderId: string, @CurrentUser() admin: any) {
    return this.receipts.unlink(id, admin.id, orderId);
  }

  @Post(':id/reverse')
  @ApiOperation({ summary: 'Reverse a receipt: it stays on record but no longer counts (Admin)' })
  reverse(@Param('id') id: string, @CurrentUser() admin: any, @Body('reason') reason: string) {
    return this.receipts.reverse(id, admin.id, reason);
  }
}
