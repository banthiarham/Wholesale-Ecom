import { IsString, IsOptional, ValidateNested, IsEmail, Matches, IsNotEmpty, IsDefined, IsIn, MaxLength, ValidateIf, IsNumber, Min, Max } from 'class-validator';
import { INDIAN_STATES } from '../../common/indian-states';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AddressDto {
  @ApiProperty({ example: 'John Doe' })
  @IsString()
  @IsNotEmpty({ message: 'Full name is required' })
  @MaxLength(150)
  fullName: string;

  @ApiProperty({ example: '+919876543210' })
  @IsString()
  @Matches(/^\+?[\d\s-]{7,15}$/, { message: 'Enter a valid phone number' })
  phone: string;

  @ApiPropertyOptional({ example: 'john@example.com' })
  @ValidateIf((o) => o.email !== undefined && o.email !== null && o.email !== '')
  @IsEmail({}, { message: 'Enter a valid email address' })
  email?: string;

  @ApiProperty({ example: '123 Main Street' })
  @IsString()
  @IsNotEmpty({ message: 'Street address is required' })
  @MaxLength(300)
  street: string;

  @ApiPropertyOptional({ example: 'Apt 4B, Building 5' })
  @IsOptional()
  @IsString()
  apartment?: string;

  @ApiPropertyOptional({ example: 'Near City Mall' })
  @IsOptional()
  @IsString()
  landmark?: string;

  @ApiProperty({ example: 'Mumbai' })
  @IsString()
  @IsNotEmpty({ message: 'City is required' })
  @MaxLength(100)
  city: string;

  @ApiProperty({ example: 'Maharashtra' })
  @IsString()
  @IsIn(INDIAN_STATES as string[], { message: 'Select a valid state' })
  state: string;

  @ApiProperty({ example: '400001' })
  @IsString()
  @Matches(/^[1-9][0-9]{5}$/, { message: 'Enter a valid 6-digit PIN code' })
  zip: string;

  @ApiProperty({ example: 'India' })
  @IsString()
  @IsNotEmpty({ message: 'Country is required' })
  country: string;
}

export class CreateOrderDto {
  @ApiPropertyOptional({ description: 'Loyalty wallet credit (₹) to spend on this order; capped server-side at the balance and the order total' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10000000)
  loyaltyCredit?: number;

  @ApiProperty()
  @IsString()
  cartId: string;

  @ApiProperty({ type: AddressDto })
  @IsDefined({ message: 'Shipping address is required' })
  @ValidateNested()
  @Type(() => AddressDto)
  shippingAddress: AddressDto;

  @ApiPropertyOptional({ type: AddressDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AddressDto)
  billingAddress?: AddressDto;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  notes?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  couponCode?: string;

  @ApiPropertyOptional({ description: 'Payment method the customer chose (COD, BANK_TRANSFER, ...) — COD/BANK_TRANSFER are refused if an admin disabled them' })
  @IsString()
  @IsOptional()
  paymentMethod?: string;

  @ApiPropertyOptional({ description: 'Selected bank/UPI payment offer to apply — re-validated server-side' })
  @IsString()
  @IsOptional()
  bankOfferId?: string;
}