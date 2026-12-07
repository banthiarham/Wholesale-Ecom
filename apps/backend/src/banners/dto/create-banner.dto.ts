import { IsString, IsOptional, IsInt, IsBoolean, IsDateString, Matches, IsNotEmpty, ValidateIf } from 'class-validator';

/** A site path (/products) or a web address; blocks javascript:, data: and similar links. */
const SAFE_LINK = /^(\/(?!\/)|https?:\/\/)\S*$/i;

export class CreateBannerDto {
  @IsString()
  @IsNotEmpty()
  title: string;

  @IsOptional()
  @IsString()
  subtitle?: string;

  @IsString()
  @Matches(SAFE_LINK, { message: 'Image must be an uploaded file (/uploads/...) or an http(s) address' })
  imageUrl: string;

  @IsOptional()
  @IsString()
  @ValidateIf((o) => !!o.linkUrl)
  @Matches(SAFE_LINK, { message: 'Link must start with / or http(s)://' })
  linkUrl?: string;

  @IsOptional()
  @IsString()
  buttonText?: string;

  @IsOptional()
  @IsInt()
  rank?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  section?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;
}