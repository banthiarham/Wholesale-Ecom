import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  BadRequestException,
  Param,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFiles,
  UploadedFile,
  ForbiddenException,
} from '@nestjs/common';
import { FilesInterceptor, FileInterceptor, FileFieldsInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery, ApiParam, ApiBody, ApiConsumes } from '@nestjs/swagger';
import { ProductsService } from './products.service';
import { ProductsBulkService } from './products-bulk.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';
import * as path from 'path';
import * as fs from 'fs';
import { diskStorage } from 'multer';
import sharp from 'sharp';
import { imageUploadOptions } from '../common/upload-filters';

@ApiTags('Products')
@Controller('products')
export class ProductsController {
  constructor(private productsService: ProductsService, private bulkService: ProductsBulkService) {}

  @Get('export')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Export all products (or one category) as CSV with role prices, ready for bulk edit (Admin only)' })
  @ApiQuery({ name: 'category', required: false, description: 'Category ID — export only that category' })
  async exportCsv(@Query('category') categoryId: string | undefined, @Res() res: any) {
    const csv = await this.bulkService.exportCsv(categoryId || undefined);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="products-export.csv"');
    res.send(csv);
  }

  @Get()
  @ApiOperation({ summary: 'List all published products with optional filters' })
  @ApiResponse({ status: 200, description: 'Products retrieved successfully' })
  @ApiQuery({ name: 'q', required: false, description: 'Search query (title, description, SKU)' })
  @ApiQuery({ name: 'category', required: false, description: 'Filter by category ID' })
  @ApiQuery({ name: 'vendor', required: false, description: 'Filter by vendor ID' })
  @ApiQuery({ name: 'min_price', required: false, description: 'Minimum price filter', type: Number })
  @ApiQuery({ name: 'max_price', required: false, description: 'Maximum price filter', type: Number })
  @ApiQuery({ name: 'in_stock', required: false, description: 'Filter in-stock items only', type: Boolean })
  @ApiQuery({ name: 'tags', required: false, description: 'Comma-separated tags' })
  @ApiQuery({ name: 'status', required: false, description: 'Filter by status (PUBLISHED, DRAFT, ARCHIVED). Leave empty for published only.' })
  @ApiQuery({ name: 'sort', required: false, description: 'Sort order: bestselling, popularity, newest, price_asc, price_desc' })
  @ApiQuery({ name: 'limit', required: false, description: 'Max products to return (default 100, max 2000 — admin tooling that needs the full catalog, e.g. rule/product pickers, should pass a high explicit limit)', type: Number })
  @ApiQuery({ name: 'ids', required: false, description: 'Comma-separated product IDs to fetch specific products' })
  async findAll(
    @Query('q') search?: string,
    @Query('category') categoryId?: string,
    @Query('vendor') vendorId?: string,
    @Query('min_price') minPrice?: string,
    @Query('max_price') maxPrice?: string,
    @Query('in_stock') inStock?: string,
    @Query('tags') tags?: string,
    @Query('status') status?: string,
    @Query('sort') sort?: string,
    @Query('limit') limit?: string,
    @Query('ids') ids?: string,
  ) {
    const filters: any = {};
    if (search) filters.search = search;
    if (categoryId) filters.categoryId = categoryId;
    if (vendorId) filters.vendorId = vendorId;
    if (minPrice) filters.minPrice = parseFloat(minPrice);
    if (maxPrice) filters.maxPrice = parseFloat(maxPrice);
    if (inStock === 'true') filters.inStock = true;
    if (tags) filters.tags = tags.split(',');
    if (status) filters.status = status;
    if (sort) filters.sort = sort;
    if (limit) filters.limit = Math.min(parseInt(limit, 10) || 100, 2000);
    if (ids) filters.ids = ids.split(',').map((id: string) => id.trim()).filter(Boolean);

    const products = await this.productsService.findAll(filters);
    return { products, count: products.length };
  }

  @Get('suggest')
  @ApiOperation({ summary: 'Search-box suggestions: published products matching the text, typos of one letter allowed' })
  @ApiQuery({ name: 'q', required: true })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async suggest(@Query('q') q?: string, @Query('limit') limit?: string) {
    const n = Math.min(20, Math.max(1, Number(limit) || 8));
    return { products: await this.productsService.suggest(q || '', n) };
  }

  @Get(':handle')
  @ApiOperation({ summary: 'Get a single product by its handle (slug)' })
  @ApiResponse({ status: 200, description: 'Product found' })
  @ApiResponse({ status: 404, description: 'Product not found' })
  @ApiParam({ name: 'handle', description: 'Product handle (URL-friendly slug)' })
  async findByHandle(@Param('handle') handle: string) {
    const product = await this.productsService.findByHandle(handle);
    return { product };
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.VENDOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a new product (Admin / Vendor)' })
  @ApiResponse({ status: 201, description: 'Product created' })
  @ApiBody({ type: CreateProductDto })
  async create(@Body() dto: CreateProductDto, @CurrentUser('id') userId: string, @CurrentUser('role') role: string) {
    if (role === UserRole.VENDOR) {
      dto.vendorId = userId;
    }
    const product = await this.productsService.create(dto);
    return { product };
  }

  // ── Static POST routes BEFORE parameterized ones ──

  /**
   * Stores images for variants (resized to WebP like product images) and returns their URLs.
   * Nothing is attached here: the admin form sends the URLs inside each variant on save, which
   * also works for variants that do not exist yet.
   */
  @Post('variant-images')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.VENDOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Upload images for product variants (Admin / Vendor)' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FilesInterceptor('images', 10, {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          const dir = path.join(process.cwd(), 'uploads', 'products');
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
          cb(null, dir);
        },
        filename: (_req, file, cb) => {
          const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname)}`;
          cb(null, unique);
        },
      }),
      ...imageUploadOptions,
    }),
  )
  async uploadVariantImages(@UploadedFiles() files: Express.Multer.File[]) {
    if (!files || files.length === 0) throw new BadRequestException('Choose at least one image');
    const uploaded: string[] = [];
    for (const file of files) {
      const ext = path.extname(file.originalname).toLowerCase();
      const baseName = path.basename(file.filename, ext);
      const resizedFilename = `${baseName}.webp`;
      const resizedPath = path.join(path.dirname(file.path), resizedFilename);
      try {
        await sharp(file.path)
          .resize(1200, null, { withoutEnlargement: true, fit: 'inside' })
          .webp({ quality: 80 })
          .toFile(resizedPath);
        fs.unlinkSync(file.path);
        uploaded.push(`/uploads/products/${resizedFilename}`);
      } catch (err) {
        console.error('Variant image resize failed, using original:', err);
        uploaded.push(`/uploads/products/${file.filename}`);
      }
    }
    return { uploaded };
  }

  @Post('bulk-upload-excel')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Bulk upload/edit products via WooCommerce CSV or Excel file with optional images (Admin only)' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileFieldsInterceptor([
    { name: 'file', maxCount: 1 },
    { name: 'images', maxCount: 50 },
  ]))
  async bulkUploadExcel(
    @UploadedFiles() files: { file?: Express.Multer.File[]; images?: Express.Multer.File[] },
    @Body('imageMapping') imageMappingStr?: string,
  ) {
    const excelBuffer = files.file?.[0]?.buffer;
    if (!excelBuffer) {
      throw new BadRequestException('CSV or Excel file is required');
    }
    let imageMapping: Record<string, string> = {};
    if (imageMappingStr) {
      try { imageMapping = JSON.parse(imageMappingStr); } catch { /* ignore */ }
    }
    const result = await this.productsService.bulkUploadFromExcel(
      excelBuffer,
      files.images || [],
      imageMapping,
    );
    return result;
  }

  @Post('bulk-update')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Bulk update products from an edited Excel/CSV file (Admin only)' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file'))
  async bulkUpdate(
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('File is required');
    }
    return this.bulkService.importCsv(file.buffer);
  }

  // ── Parameterized routes ──

  @Put(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.VENDOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update an existing product (Admin / Vendor)' })
  @ApiResponse({ status: 200, description: 'Product updated' })
  @ApiResponse({ status: 404, description: 'Product not found' })
  @ApiParam({ name: 'id', description: 'Product UUID' })
  @ApiBody({ type: UpdateProductDto })
  async update(@Param('id') id: string, @Body() dto: UpdateProductDto, @CurrentUser('id') userId: string, @CurrentUser('role') role: string) {
    if (role === UserRole.VENDOR) {
      const product = await this.productsService.findById(id);
      if (product.vendorId !== userId) {
        throw new ForbiddenException('You can only update your own products');
      }
    }
    const product = await this.productsService.update(id, dto);
    return { product };
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.VENDOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a product (Admin / Vendor - own products only)' })
  @ApiResponse({ status: 200, description: 'Product deleted' })
  @ApiResponse({ status: 404, description: 'Product not found' })
  @ApiParam({ name: 'id', description: 'Product UUID' })
  async remove(@Param('id') id: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string) {
    if (role === UserRole.VENDOR) {
      const product = await this.productsService.findById(id);
      if (product.vendorId !== userId) {
        throw new ForbiddenException('You can only delete your own products');
      }
    }
    await this.productsService.remove(id);
    return { success: true };
  }

  @Post(':id/images')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.VENDOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Upload product images (Admin / Vendor)' })
  @ApiConsumes('multipart/form-data')
  @ApiParam({ name: 'id', description: 'Product UUID' })
  @UseInterceptors(
    FilesInterceptor('images', 5, {
      ...imageUploadOptions,
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          const dir = path.join(process.cwd(), 'uploads', 'products');
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
          cb(null, dir);
        },
        filename: (_req, file, cb) => {
          const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname)}`;
          cb(null, unique);
        },
      }),
    }),
  )
  async uploadImages(
    @Param('id') id: string,
    @UploadedFiles() files: Express.Multer.File[],
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    if (role === UserRole.VENDOR) {
      const product = await this.productsService.findById(id);
      if (product.vendorId !== userId) {
        throw new ForbiddenException('You can only upload images for your own products');
      }
    }

    // Resize uploaded images to max 1200px width, WebP format for optimization
    const resizedUrls: string[] = [];
    for (const file of files) {
      const originalPath = file.path;
      const ext = path.extname(file.originalname).toLowerCase();
      const baseName = path.basename(file.filename, ext);
      const resizedFilename = `${baseName}.webp`;
      const resizedPath = path.join(path.dirname(originalPath), resizedFilename);

      try {
        await sharp(originalPath)
          .resize(1200, null, { withoutEnlargement: true, fit: 'inside' })
          .webp({ quality: 80 })
          .toFile(resizedPath);

        // Remove the original file after successful resize
        fs.unlinkSync(originalPath);
        resizedUrls.push(`/uploads/products/${resizedFilename}`);
      } catch (err) {
        console.error('Image resize failed, using original:', err);
        // Fall back to original if resize fails
        resizedUrls.push(`/uploads/products/${file.filename}`);
      }
    }

    const product = await this.productsService.addImages(id, resizedUrls);
    return { product, uploaded: resizedUrls };
  }
}
