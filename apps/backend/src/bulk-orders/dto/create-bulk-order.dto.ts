import { IsString, IsNotEmpty, IsEmail, IsOptional, IsUUID, IsDateString, Matches } from 'class-validator';

export class CreateBulkOrderDto {
  @IsString()
  @IsNotEmpty()
  companyName: string;

  @IsString()
  @IsNotEmpty()
  contactPerson: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^\+?[0-9][0-9\s-]{6,16}$/, { message: 'Enter a valid mobile number' })
  mobileNumber: string;

  @IsEmail()
  email: string;

  @IsOptional()
  @IsString()
  gstNumber?: string;

  @IsString()
  @IsNotEmpty()
  businessAddress: string;

  @IsOptional()
  @IsUUID()
  productId?: string;

  @IsString()
  @IsNotEmpty()
  products: string;

  @IsString()
  @IsNotEmpty()
  quantity: string;

  @IsString()
  @IsNotEmpty()
  budget: string;

  @IsDateString()
  expectedDeliveryDate: string;

  @IsString()
  @IsNotEmpty()
  message: string;
}
