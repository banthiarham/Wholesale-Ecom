import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { BackOrdersService } from './back-orders.service';
import { ApproveBackOrderDto, BackOrderItemsDto, CreateBackOrderDto, RejectBackOrderDto } from './back-orders.dto';

@ApiTags('Back orders')
@ApiBearerAuth()
@Controller('back-orders')
@UseGuards(JwtAuthGuard)
export class BackOrdersController {
  constructor(private readonly service: BackOrdersService) {}

  @Post('quote')
  @ApiOperation({ summary: "The customer's price for each line of a back-order list (nothing is saved)" })
  quote(@CurrentUser('id') userId: string, @Body() body: BackOrderItemsDto) {
    return this.service.quote(userId, body.items);
  }

  @Post()
  @ApiOperation({ summary: 'Send a back-order request' })
  create(@CurrentUser('id') userId: string, @Body() body: CreateBackOrderDto) {
    return this.service.create(userId, body.items, body.note);
  }

  @Get('mine')
  mine(@CurrentUser('id') userId: string) {
    return this.service.mine(userId);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.service.cancel(userId, id);
  }

  @Get('admin')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  list(@Query('status') status?: string, @Query('search') search?: string) {
    return this.service.list(status, search);
  }

  @Get('admin/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  detail(@Param('id') id: string) {
    return this.service.detail(id);
  }

  @Post('admin/:id/approve')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Approve: creates the order now (prices as given, else the customer\'s price today)' })
  approve(@CurrentUser('id') adminId: string, @Param('id') id: string, @Body() body: ApproveBackOrderDto) {
    return this.service.approve(adminId, id, body);
  }

  @Post('admin/:id/reject')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  reject(@CurrentUser('id') adminId: string, @Param('id') id: string, @Body() body: RejectBackOrderDto) {
    return this.service.reject(adminId, id, body.comment);
  }
}
