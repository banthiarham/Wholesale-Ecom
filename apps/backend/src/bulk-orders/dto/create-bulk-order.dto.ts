import { IsString, IsNotEmpty, IsEmail, IsOptional, IsUUID, IsDateString, Matches, IsIn, MaxLength } from 'class-validator';

/** Ways to pay for an order made from a bulk request (paid after the team accepts it). */
export const BULK_PAYMENT_METHODS = ['COD', 'BANK_TRANSFER', 'UPI'] as const;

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

  // ── Order details (sent by the bulk order form). Multipart forms carry these as JSON text. ──

  /** JSON: [{ productId, variantId?, quantity }]. With these the request can be turned into an order. */
  @IsOptional()
  @IsString()
  @MaxLength(50000)
  items?: string;

  /** JSON address, same fields as checkout (fullName, phone, email, street, apartment, landmark, city, state, zip, country). */
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  shippingAddress?: string;

  /** JSON address; left out = same as the shipping address. */
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  billingAddress?: string;

  @IsOptional()
  @IsIn(BULK_PAYMENT_METHODS as unknown as string[], { message: 'Choose Cash on Delivery, Bank Transfer or UPI' })
  paymentMethod?: string;
}

