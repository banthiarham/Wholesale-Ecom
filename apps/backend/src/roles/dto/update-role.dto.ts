import { IsString, IsOptional, Matches, MaxLength } from 'class-validator';

export class UpdateRoleDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  label?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Colour must be a hex value like #2563EB' })
  color?: string;

  @IsOptional()
  @IsString()
  icon?: string;
}