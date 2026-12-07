import { IsString, IsOptional, IsBoolean, IsObject, IsArray, ValidateNested, IsNotEmpty, Matches, MaxLength, IsEmail, ValidateIf } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

class CredentialFieldDto {
  @ApiProperty()
  @IsString()
  key: string;

  @ApiProperty()
  @IsString()
  label: string;

  @ApiProperty()
  @IsBoolean()
  required: boolean;
}

export class CreateDeliveryPartnerDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'Name is required' })
  @MaxLength(100)
  name: string;

  @ApiProperty()
  @IsString()
  @Matches(/^[A-Za-z0-9_]{2,40}$/, { message: 'Code must be 2-40 letters, numbers or underscores (e.g. SHIPROCKET)' })
  code: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  // Shown as a link to admins and customers: only real web addresses.
  @ValidateIf((o) => !!o.trackingUrlTemplate)
  @Matches(/^https?:\/\/\S+$/i, { message: 'Tracking URL must start with http:// or https://' })
  trackingUrlTemplate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @ValidateIf((o) => !!o.contactEmail)
  @IsEmail({}, { message: 'Enter a valid contact email' })
  contactEmail?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  contactPhone?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  logo?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  apiEnabled?: boolean;

  @ApiProperty({ type: 'object', required: false })
  @IsOptional()
  @IsObject()
  credentials?: Record<string, string>;

  @ApiPropertyOptional({ description: 'Custom credential field definitions' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CredentialFieldDto)
  credentialFields?: CredentialFieldDto[];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @ValidateIf((o) => !!o.apiBaseUrl)
  @Matches(/^https?:\/\/\S+$/i, { message: 'API base URL must start with http:// or https://' })
  apiBaseUrl?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  testMode?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  webhookUrl?: string;

  @ApiPropertyOptional({ type: 'object' })
  @IsOptional()
  @IsObject()
  settings?: Record<string, any>;
}