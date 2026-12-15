import { Module } from '@nestjs/common';
import { ProductsService } from './products.service';
import { ProductsBulkService } from './products-bulk.service';
import { ProductsController } from './products.controller';
import { PricingModule } from '../pricing/pricing.module';
import { CategoriesModule } from '../categories/categories.module';

@Module({
  imports: [PricingModule, CategoriesModule],
  controllers: [ProductsController],
  providers: [ProductsService, ProductsBulkService],
  exports: [ProductsService],
})
export class ProductsModule {}
