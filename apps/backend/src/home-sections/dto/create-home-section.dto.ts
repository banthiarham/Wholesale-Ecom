import { IsString, IsOptional, IsInt, IsBoolean, IsJSON, IsIn } from 'class-validator';

export const HOME_SECTION_TYPES = ['hero_carousel', 'announcement', 'category_icons', 'top_selling', 'trust_badges', 'shop_by_category', 'promotional', 'cta', 'category'];

export class CreateHomeSectionDto {
  @IsString()
  @IsIn(HOME_SECTION_TYPES, { message: `type must be one of: ${HOME_SECTION_TYPES.join(', ')}` })
  type: string;

  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  subtitle?: string;

  @IsOptional()
  config?: any;

  @IsOptional()
  @IsInt()
  rank?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  categoryId?: string;
}