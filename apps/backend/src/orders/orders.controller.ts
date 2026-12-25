import {
  Controller,
  BadRequestException,
  Get,
  Post,
  Put,
  Body,
  Param,
  Query,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam, ApiQuery, ApiBody, ApiConsumes } from '@nestjs/swagger';
import { OrdersService } from './orders.service';
import { CsvOrderParserService } from './csv-order-parser.service';
import { ExcelOrderParserService } from './excel-order-parser.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { AdminCreateOrderDto, AdminUpdateOrderDto } from './dto/admin-order.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { UserRole, OrderStatus, DeliveryStatus } from '@prisma/client';
import { UpdateTrackingDto } from './dto/update-tracking.dto';
import { CreateTrackingEventDto } from './dto/create-tracking-event.dto';
import { DeliveryPartnersService } from '../delivery-partners/delivery-partners.service';

@ApiTags('Orders')
@Controller('orders')
export class OrdersController {
  constructor(
    private ordersService: OrdersService,
    private csvParser: CsvOrderParserService,
    private excelParser: ExcelOrderParserService,
    private deliveryPartnersService: DeliveryPartnersService,
  ) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Place an order from the current cart' })
  @ApiResponse({ status: 201, description: 'Order placed successfully' })
  @ApiResponse({ status: 400, description: 'Cart is empty' })
  @ApiBody({ type: CreateOrderDto })
  async create(
    @Body() body: CreateOrderDto,
    @CurrentUser() user: any,
  ) {
    const order = await this.ordersService.createFromCart(
      user.id,
      body.cartId,
      {
        shippingAddress: body.shippingAddress,
        billingAddress: body.billingAddress,
        notes: body.notes,
        couponCode: body.couponCode,
        bankOfferId: body.bankOfferId,
        paymentMethod: body.paymentMethod,
        loyaltyCredit: body.loyaltyCredit,
      },
    );
    return { order };
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List orders (Admins see all, users see their own)' })
  @ApiResponse({ status: 200, description: 'Orders retrieved' })
  @ApiQuery({ name: 'status', enum: OrderStatus, required: false })
  @ApiQuery({ name: 'userId', type: String, required: false, description: 'Admin only: limit to one customer orders' })
  async findAll(
    @CurrentUser() user: any,
    @Query('status') status?: OrderStatus,
    @Query('userId') userId?: string,
  ) {
    const isAdmin = user.role === UserRole.ADMIN;
    const orders = await this.ordersService.findAll(
      isAdmin ? userId || undefined : user.id,
      status,
    );
    return { orders };
  }

  @Get('admin/product-search')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Search products (with variants) for the admin order forms' })
  @ApiQuery({ name: 'q', required: false })
  async searchProducts(@Query('q') q?: string) {
    return { products: await this.ordersService.adminSearchProducts(q) };
  }

  @Get('admin/by-product/:productId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Orders that contain a product, with the quantity of it in each (Admin)' })
  @ApiParam({ name: 'productId', description: 'Product UUID' })
  async ordersByProduct(@Param('productId') productId: string) {
    return this.ordersService.ordersContainingProduct(productId);
  }

  @Post('admin/quote')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Product prices for a customer's role, contract and quantities (Admin)" })
  async adminQuote(@Body() body: { userId?: string; items: { productId: string; variantId?: string; quantity: number; offerChoice?: string; unitPrice?: number | null }[] }) {
    return this.ordersService.adminQuotePrices(body.userId || undefined, Array.isArray(body.items) ? body.items : []);
  }

  @Post('admin/pricing')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'GST rates and default shipping the rules give a new admin-made order (Admin)' })
  async adminPricing(@Body() body: { userId: string; state?: string; items: { productId: string; quantity: number; unitPrice: number }[] }) {
    return this.ordersService.adminPricingRules(body.userId, body.state, Array.isArray(body.items) ? body.items : []);
  }

  @Post('admin')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create an order on behalf of a customer (Admin)' })
  async adminCreate(@Body() body: AdminCreateOrderDto, @CurrentUser() user: any) {
    const order = await this.ordersService.adminCreateOrder(user.id, body);
    return { order };
  }

  @Put(':id/edit')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Edit an order: items, prices, shipping/discount/total and addresses (Admin)' })
  @ApiParam({ name: 'id', description: 'Order UUID' })
  async adminUpdate(@Param('id') id: string, @Body() body: AdminUpdateOrderDto, @CurrentUser() user: any) {
    const order = await this.ordersService.adminUpdateOrder(user.id, id, body);
    return { order };
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get order details by ID' })
  @ApiResponse({ status: 200, description: 'Order found' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiParam({ name: 'id', description: 'Order UUID' })
  async findById(@Param('id') id: string, @CurrentUser() user: any) {
    const isAdmin = user.role === UserRole.ADMIN;
    const order = await this.ordersService.findById(
      id,
      isAdmin ? undefined : user.id,
    );
    return { order };
  }

  @Put(':id/status')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.VENDOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update order status (Admin / Vendor)' })
  @ApiResponse({ status: 200, description: 'Order status updated' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiParam({ name: 'id', description: 'Order UUID' })
  async updateStatus(@Param('id') id: string, @Body('status') status: OrderStatus) {
    const order = await this.ordersService.updateStatus(id, status);
    return { order };
  }

  @Put(':id/tracking')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.VENDOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update order tracking info (Admin / Vendor)' })
  @ApiResponse({ status: 200, description: 'Tracking info updated' })
  async updateTracking(
    @Param('id') id: string,
    @Body() body: UpdateTrackingDto,
  ) {
    const order = await this.ordersService.updateTracking(id, body);
    return { order };
  }

  @Get(':id/delivery-tracking')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get delivery tracking for an order (Admin)' })
  async getDeliveryTracking(@Param('id') id: string) {
    return this.ordersService.getDeliveryTracking(id);
  }

  @Post(':id/delivery-tracking/events')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.VENDOR)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Add delivery tracking event (Admin / Vendor)' })
  async addTrackingEvent(@Param('id') id: string, @Body() body: CreateTrackingEventDto) {
    return this.ordersService.addTrackingEvent(id, body);
  }

  @Post(':id/create-shipment')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create shipment via delivery partner API (Admin)' })
  async createShipmentViaPartner(@Param('id') id: string) {
    const order = await this.ordersService.findById(id);
    if (!order.deliveryPartnerId) {
      throw new BadRequestException('Assign a delivery partner to this order first');
    }
    return this.deliveryPartnersService.createShipment(order.deliveryPartnerId, id);
  }

  @Put(':id/cancel')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cancel an order (its owner, or an admin)' })
  @ApiResponse({ status: 200, description: 'Order cancelled' })
  @ApiResponse({ status: 400, description: 'Cannot cancel delivered/cancelled order' })
  @ApiParam({ name: 'id', description: 'Order UUID' })
  async cancel(@Param('id') id: string, @CurrentUser() user: any) {
    const isAdmin = (user.effectiveRole || user.roleRel?.name || user.role) === UserRole.ADMIN;
    const order = await this.ordersService.cancelOrder(id, isAdmin ? undefined : user.id, user.id);
    return { order };
  }

  @Put(':id/refund/approve')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Approve a pending refund for an order (Admin)' })
  @ApiParam({ name: 'id', description: 'Order UUID' })
  async approveRefund(@Param('id') id: string) {
    const order = await this.ordersService.approveRefund(id);
    return { order };
  }

  @Put(':id/refund/reject')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Reject a pending refund for an order (Admin)' })
  @ApiParam({ name: 'id', description: 'Order UUID' })
  async rejectRefund(@Param('id') id: string, @Body('reason') reason?: string) {
    const order = await this.ordersService.rejectRefund(id, reason);
    return { order };
  }

  @Put(':id/refund/mark-refunded')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Mark an approved refund as refunded (Admin) - the actual Razorpay refund is issued manually' })
  @ApiParam({ name: 'id', description: 'Order UUID' })
  async markRefunded(@Param('id') id: string) {
    const order = await this.ordersService.markRefunded(id);
    return { order };
  }
}
