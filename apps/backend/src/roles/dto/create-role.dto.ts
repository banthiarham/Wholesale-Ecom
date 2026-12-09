import { IsString, IsOptional, IsBoolean, IsNotEmpty, Matches, MaxLength } from 'class-validator';

export class CreateRoleDto {
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{1,40}$/, { message: 'Role name must be lowercase letters, numbers and underscores (e.g. key_account)' })
  name: string;

  @IsString()
  @IsNotEmpty({ message: 'Label is required' })
  @MaxLength(60)
  label: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  isSystem?: boolean;

  @IsOptional()
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Colour must be a hex value like #2563EB' })
  color?: string;

  @IsOptional()
  @IsString()
  icon?: string;
}