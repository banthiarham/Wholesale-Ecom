import {
  IsString,
  IsOptional,
  IsBoolean,
  IsInt,
  IsArray,
  ValidateNested,
  IsNumber,
  Min,
  Max,
  ArrayMinSize,
  IsObject,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreatePackageGroupDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  required?: boolean = true;

  @IsOptional()
  @IsInt()
  @Min(1)
  minSelect?: number = 1;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxSelect?: number = 1;

  @IsOptional()
  @IsInt()
  sortOrder?: number = 0;

  @IsOptional()
  @IsString()
  discountType?: string; // "PERCENTAGE" | "FLAT"

  @IsOptional()
  @IsNumber()
  discountValue?: number;

  @IsOptional()
  @IsNumber()
  maxDiscount?: number;

  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  productIds?: string[];

  /** For products with variants: productId → the variant ids this group offers (missing / empty = all). */
  @IsOptional()
  @IsObject()
  productVariantIds?: Record<string, string[]>;

  /** Customer may choose a quantity for each picked product. */
  @IsOptional()
  @IsBoolean()
  allowQuantity?: boolean;

  /** Most units the customer may pick in this group in total (null / empty = no limit). */
  @IsOptional()
  @IsInt()
  @Min(1)
  maxQuantity?: number | null;

  @IsOptional()
  @IsString()
  defaultProductId?: string;
}

export class CreatePackageTemplateDto {
  @IsString()
  title: string;

  @IsString()
  handle: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  basePrice?: number = 0;

  @IsOptional()
  @IsString()
  thumbnail?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  images?: string[];

  @IsOptional()
  @IsString()
  status?: string = 'DRAFT';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreatePackageGroupDto)
  groups: CreatePackageGroupDto[];
}

export class UpdatePackageGroupDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  minSelect?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxSelect?: number;

  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @IsOptional()
  @IsString()
  discountType?: string;

  @IsOptional()
  @IsNumber()
  discountValue?: number;

  @IsOptional()
  @IsNumber()
  maxDiscount?: number;

  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  productIds?: string[];

  /** For products with variants: productId → the variant ids this group offers (missing / empty = all). */
  @IsOptional()
  @IsObject()
  productVariantIds?: Record<string, string[]>;

  /** Customer may choose a quantity for each picked product. */
  @IsOptional()
  @IsBoolean()
  allowQuantity?: boolean;

  /** Most units the customer may pick in this group in total (null / empty = no limit). */
  @IsOptional()
  @IsInt()
  @Min(1)
  maxQuantity?: number | null;

  @IsOptional()
  @IsString()
  defaultProductId?: string;
}

export class UpdatePackageTemplateDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  handle?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  basePrice?: number;

  @IsOptional()
  @IsString()
  thumbnail?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  images?: string[];

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdatePackageGroupDto)
  groups?: UpdatePackageGroupDto[];
}

export class PackageSelectionDto {
  @IsString()
  groupId: string;

  @IsString()
  productId: string;

  /** Units of this product in one package (only when the group allows quantities). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  quantity?: number;

  /** Required when the product has variants. */
  @IsOptional()
  @IsString()
  variantId?: string;
}

export class AddPackageToCartDto {
  @IsString()
  packageId: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PackageSelectionDto)
  selections: PackageSelectionDto[];

  @IsOptional()
  @IsInt()
  @Min(1)
  quantity?: number = 1;

  @IsOptional()
  @IsString()
  sessionId?: string;
}

export class CalculatePackagePriceDto {
  @IsString()
  packageId: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PackageSelectionDto)
  selections: PackageSelectionDto[];

  /** How many of the whole package (role / tier prices depend on the total units). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  quantity?: number;
}