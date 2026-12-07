import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Fields a signed-in user may change on their OWN account (PATCH /users/me).
 *
 * Deliberately a short allow-list: role, roleId, status, email, password and the
 * referral fields are admin-only (or have their own flow) and must never be
 * settable here — the global ValidationPipe uses `forbidNonWhitelisted`, so any
 * of them in the body is rejected with a 400.
 */
export class UpdateProfileDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) firstName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) lastName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) companyName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) companyAddress?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(50) taxId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) organizationName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) gstin?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) panNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) contactPersonName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) city?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) state?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) pincode?: string;
}
