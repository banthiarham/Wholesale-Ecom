import { Type } from 'class-transformer';
import { IsString, IsNumber, IsOptional, IsBoolean, IsInt, Min } from 'class-validator';

export class CreateRolePriceDto {
  @IsString()
  productId: string;

  @IsString()
  roleId: string;

  @Type(() => Number)

  @IsNumber()
  @Min(0)
  price: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  minQty?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}