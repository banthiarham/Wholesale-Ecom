import { IsString, IsNumber, IsUUID, Min, IsNotEmpty } from 'class-validator';

export class CreatePaymentDto {
  @IsUUID()
  orderId: string;

  @IsString()
  @IsNotEmpty()
  provider: string;

  @IsNumber()
  @Min(0.01)
  amount: number;
}
