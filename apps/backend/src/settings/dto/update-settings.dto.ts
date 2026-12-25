import { IsString, IsOptional, Matches, MaxLength, IsIn, IsEmail, ValidateIf } from 'class-validator';
import { INDIAN_STATES } from '../../common/indian-states';

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const HEX_MSG = { message: 'Colours must be hex codes like #1a2b3c' };
import { ApiProperty } from '@nestjs/swagger';

export class UpdateSettingsDto {
  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  siteName?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  tagline?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  logoUrl?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  faviconUrl?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  @Matches(HEX, HEX_MSG)
  primaryColor?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  @Matches(HEX, HEX_MSG)
  secondaryColor?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  @Matches(HEX, HEX_MSG)
  accentColor?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  headingFont?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  bodyFont?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  headingFontSize?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  bodyFontSize?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  heroBannerUrl?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  heroHeadline?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  heroSubtext?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  heroCtaText?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  @ValidateIf((o) => !!o.contactEmail)
  @IsEmail({}, { message: 'Enter a valid contact email' })
  contactEmail?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  contactPhone?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  socialLinks?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  copyrightText?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  announcementBarEnabled?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  announcementBarText?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  @Matches(HEX, HEX_MSG)
  announcementBarColor?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  @Matches(HEX, HEX_MSG)
  announcementBarBgColor?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  heroCarouselSpeed?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  heroCarouselAutoplay?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  roundOffEnabled?: string;

  @ApiProperty({ required: false, description: "The business's own GST-registered state, e.g. Maharashtra — used to determine CGST+SGST vs IGST" })
  @IsString()
  @IsOptional()
  @ValidateIf((o) => !!o.businessState)
  @IsIn(INDIAN_STATES as string[], { message: 'Business state must be an Indian state or union territory' })
  businessState?: string;

  @ApiProperty({ required: false, description: 'Days after delivery a customer can request a return/replacement (0 = off)' })
  @IsString()
  @IsOptional()
  @Matches(/^\d{1,3}$/, { message: 'Return window must be a whole number of days (0-999)' })
  returnWindowDays?: string;

  @ApiProperty({ required: false, description: 'Terms & conditions printed on every invoice (one per line)' })
  @IsString()
  @IsOptional()
  invoiceTerms?: string;

  @ApiProperty({ required: false, description: 'ID of the Bank Transfer payment gateway whose details are printed on invoices ("" = none)' })
  @IsString()
  @IsOptional()
  invoiceBankGatewayId?: string;

  @ApiProperty({ required: false, description: 'Business address printed on invoices' })
  @IsString()
  @IsOptional()
  @MaxLength(300)
  businessAddress?: string;

  @ApiProperty({ required: false, description: 'GSTIN/UIN printed on invoices' })
  @IsString()
  @IsOptional()
  @MaxLength(15)
  @Matches(/^$|^[0-9]{2}[A-Z0-9]{13}$/, { message: 'GSTIN must be 15 characters, starting with the 2-digit state code' })
  businessGstin?: string;

  @ApiProperty({ required: false, description: "Company's PAN printed on invoices" })
  @IsString()
  @IsOptional()
  @MaxLength(10)
  @Matches(/^$|^[A-Z]{5}[0-9]{4}[A-Z]$/, { message: 'PAN must look like ABCDE1234F' })
  businessPan?: string;

  @ApiProperty({ required: false, description: 'Business name printed on invoices (empty: the site name)' })
  @IsString()
  @IsOptional()
  @MaxLength(150)
  invoiceBusinessName?: string;

  @ApiProperty({ required: false, description: 'Phone printed on invoices (empty: the contact phone)' })
  @IsString()
  @IsOptional()
  @MaxLength(60)
  invoicePhone?: string;

  @ApiProperty({ required: false, description: 'E-mail printed on invoices (empty: the contact e-mail)' })
  @IsString()
  @IsOptional()
  @MaxLength(120)
  invoiceEmail?: string;

  @ApiProperty({ required: false, description: 'Jurisdiction printed on invoices' })
  @IsString()
  @IsOptional()
  @MaxLength(120)
  invoiceJurisdiction?: string;

  @ApiProperty({ required: false, description: 'Terms of delivery printed in the invoice header' })
  @IsString()
  @IsOptional()
  @MaxLength(500)
  invoiceDeliveryTerms?: string;

  @ApiProperty({ required: false, description: 'Logo printed at the top left of invoices ("" = use the site logo)' })
  @IsString()
  @IsOptional()
  invoiceLogoUrl?: string;
}
