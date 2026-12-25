import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';

export class BackOrderLineDto {
  @IsUUID() productId: string;
  @IsOptional() @IsUUID() variantId?: string | null;
  @Type(() => Number) @IsInt() @Min(1) quantity: number;
}

export class BackOrderItemsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => BackOrderLineDto)
  items: BackOrderLineDto[];
}

export class CreateBackOrderDto extends BackOrderItemsDto {
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class ConvertLineDto {
  @IsUUID() id: string;
  @Type(() => Number) @IsInt() @Min(0) quantity: number;
  @Type(() => Number) @IsNumber() @Min(0) unitPrice: number;
}

export class ApproveBackOrderDto {
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ConvertLineDto) items?: ConvertLineDto[];
  @IsOptional() @IsUUID() addressId?: string;
  @IsOptional() @IsIn(['COD', 'BANK_TRANSFER', 'UPI']) paymentMethod?: string;
  @IsOptional() @IsString() @MaxLength(1000) comment?: string;
}

export class RejectBackOrderDto {
  @IsOptional() @IsString() @MaxLength(1000) comment?: string;
}
