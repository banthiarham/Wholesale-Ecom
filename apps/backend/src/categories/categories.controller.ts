import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname, join } from 'path';
import { mkdirSync } from 'fs';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam, ApiBody } from '@nestjs/swagger';
import { CategoriesService } from './categories.service';
import { CategoryMarginsService } from './category-margins.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { AdjustCategoryRolePriceDto } from './dto/adjust-category-role-price.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { UserRole } from '@prisma/client';

@ApiTags('Categories')
@Controller('categories')
export class CategoriesController {
  constructor(private categoriesService: CategoriesService, private margins: CategoryMarginsService) {}

  @Get()
  @ApiOperation({ summary: 'Get active category tree with product counts' })
  @ApiResponse({ status: 200, description: 'Category tree retrieved' })
  async findTree() {
    const categories = await this.categoriesService.findTree();
    return { categories };
  }

  @Get('admin/:id/margins')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Category margin view: path, subcategories, margins and products with cost/price/margin (Admin)' })
  @ApiParam({ name: 'id', description: 'Category UUID' })
  async marginView(@Param('id') id: string) {
    return this.margins.getView(id);
  }

  @Put('admin/:id/margins')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Set or clear the margin % (normal price and per role) and reprice the products under the category (Admin)' })
  @ApiParam({ name: 'id', description: 'Category UUID' })
  async setMargins(@Param('id') id: string, @Body() body: { base?: number | null; roles?: { roleId: string; marginPercent: number | null }[]; applyTo?: string[]; replace?: string[] }) {
    return this.margins.setMargins(id, body);
  }

  @Post('admin/:id/margins/preview')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Preview a margin change: subcategories with their own margin, and every price that would change (Admin)' })
  @ApiParam({ name: 'id', description: 'Category UUID' })
  async previewMargins(@Param('id') id: string, @Body() body: { base?: number | null; roles?: { roleId: string; marginPercent: number | null }[]; applyTo?: string[] }) {
    return this.margins.previewMargins(id, body);
  }

  @Put('admin/products/:productId/prices')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Set a product's selling prices by hand (normal, per variant, per role) or put them back on the margin (Admin)" })
  async setProductPrices(@Param('productId') productId: string, @Body() body: { base?: number; variants?: { id: string; price: number }[]; roles?: { roleId: string; price: number | null }[]; useMargin?: string[]; cost?: number | null; variantCosts?: { id: string; cost: number | null }[] }) {
    return this.margins.setProductPrices(productId, body);
  }

  @Post('admin/products/reprice')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Reprice products from their margins, replacing the listed hand-typed prices (Admin)' })
  async repriceProducts(@Body() body: { productIds: string[]; replace?: string[] }) {
    if (!Array.isArray(body?.productIds) || !body.productIds.length || body.productIds.length > 500) throw new BadRequestException('Give 1 to 500 product ids');
    const r = await this.margins.repriceProducts(body.productIds, Array.isArray(body.replace) ? body.replace : []);
    return { repriced: r.repriced, skippedNoCost: r.skippedNoCost, kept: r.kept };
  }

  @Get(':handle')
  @ApiOperation({ summary: 'Get category by handle with its products' })
  @ApiResponse({ status: 200, description: 'Category found' })
  @ApiResponse({ status: 404, description: 'Category not found' })
  @ApiParam({ name: 'handle', description: 'Category handle (slug)' })
  async findByHandle(@Param('handle') handle: string) {
    const category = await this.categoriesService.findByHandle(handle);
    return { category };
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.VENDOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a new category (Admin/Vendor)' })
  @ApiResponse({ status: 201, description: 'Category created' })
  @ApiBody({ type: CreateCategoryDto })
  async create(@Body() dto: CreateCategoryDto) {
    const category = await this.categoriesService.create(dto);
    return { category };
  }

  @Put(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a category (Admin only)' })
  @ApiResponse({ status: 200, description: 'Category updated' })
  @ApiResponse({ status: 404, description: 'Category not found' })
  @ApiParam({ name: 'id', description: 'Category UUID' })
  @ApiBody({ type: UpdateCategoryDto })
  async update(@Param('id') id: string, @Body() dto: UpdateCategoryDto) {
    const category = await this.categoriesService.update(id, dto);
    return { category };
  }

  @Post('upload')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Upload a category image (Admin only); returns its URL to save on the category' })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 },
      fileFilter: (_req: any, file: any, cb: any) => {
        if (/^image\/(jpe?g|png|webp|gif|avif)$/i.test(file.mimetype)) cb(null, true);
        else cb(new BadRequestException('Only JPG, PNG, WebP, GIF or AVIF images are allowed'), false);
      },
      storage: diskStorage({
        destination: (_req: any, _file: any, cb: any) => {
          const dir = join(process.cwd(), 'uploads', 'categories');
          mkdirSync(dir, { recursive: true });
          cb(null, dir);
        },
        filename: (_req: any, file: any, cb: any) => {
          cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${extname(file.originalname).toLowerCase()}`);
        },
      }),
    }),
  )
  uploadImage(@UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('No image file received');
    return { url: `/uploads/categories/${file.filename}` };
  }

  @Post(':id/role-price-adjust')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Adjust existing role prices for every product in a category by a % or flat amount (Admin only)" })
  @ApiResponse({ status: 200, description: 'Role prices adjusted' })
  @ApiResponse({ status: 400, description: 'Invalid change, or it would bring a price to zero or below' })
  @ApiResponse({ status: 404, description: 'Category or role not found' })
  @ApiParam({ name: 'id', description: 'Category UUID' })
  @ApiBody({ type: AdjustCategoryRolePriceDto })
  async adjustRolePrices(@Param('id') id: string, @Body() dto: AdjustCategoryRolePriceDto) {
    return this.categoriesService.adjustRolePrices(id, dto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a category (Admin only)' })
  @ApiResponse({ status: 200, description: 'Category deleted' })
  @ApiResponse({ status: 404, description: 'Category not found' })
  @ApiParam({ name: 'id', description: 'Category UUID' })
  async remove(@Param('id') id: string) {
    await this.categoriesService.remove(id);
    return { success: true };
  }
}
