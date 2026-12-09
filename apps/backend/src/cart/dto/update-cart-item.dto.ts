import { IsString, IsNumber, IsInt, Min } from 'class-validator';

export class UpdateCartItemDto {
  @IsString()
  itemId: string;

  @IsNumber()
  quantity: number;
}
