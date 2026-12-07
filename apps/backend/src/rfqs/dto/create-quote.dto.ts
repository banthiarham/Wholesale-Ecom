import { IsString, IsOptional, IsArray, ValidateNested, IsNumber, IsInt, Min, ArrayMinSize } from 'class-validator';
import { Type } from 'class-transformer';

class CreateQuoteItemDto {
  @IsString()
  rfqItemId: string;

  @IsNumber()
  @Min(0, { message: 'Unit price cannot be negative' })
  @Type(() => Number)
  unitPrice: number;

  @IsInt()
  @Min(1, { message: 'Quantity must be at least 1' })
  @Type(() => Number)
  quantity: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  totalPrice?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  leadTimeDays?: number;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateQuoteDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Quote at least one item' })
  @ValidateNested({ each: true })
  @Type(() => CreateQuoteItemDto)
  items: CreateQuoteItemDto[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  totalAmount?: number;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  terms?: string;
}
