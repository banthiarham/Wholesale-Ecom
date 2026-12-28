import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrdersModule } from '../orders/orders.module';
import { PricingModule } from '../pricing/pricing.module';
import { BackOrdersController } from './back-orders.controller';
import { BackOrdersService } from './back-orders.service';

@Module({
  imports: [PrismaModule, NotificationsModule, OrdersModule, PricingModule],
  controllers: [BackOrdersController],
  providers: [BackOrdersService],
})
export class BackOrdersModule {}
