import { IsString, IsArray, IsNumber, IsOptional, IsInt, IsBoolean, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class RolePriceEntryDto {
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

export class BulkRolePriceDto {
  @IsString()
  productId: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RolePriceEntryDto)
  prices: RolePriceEntryDto[];

  @IsOptional()
  @IsBoolean()
  replaceExisting?: boolean;
}
