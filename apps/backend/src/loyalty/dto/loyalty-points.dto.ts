import { IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, NotEquals } from 'class-validator';

/** Admin: add points (or, with a negative number, remove them). */
export class AdminAdjustPointsDto {
  @IsUUID() userId: string;
  @IsInt({ message: 'Points must be a whole number' })
  @NotEquals(0, { message: 'Points cannot be 0' })
  @Min(-1_000_000) @Max(1_000_000)
  points: number;
  @IsString() @MaxLength(300) description: string;
  @IsOptional() @IsNumber() @Min(0) @Max(1e9) amount?: number;
}

/** A buyer redeeming their own points: positive whole numbers only. */
export class RedeemPointsDto {
  @IsInt({ message: 'Points must be a whole number' })
  @Min(1, { message: 'Redeem at least 1 point' })
  @Max(10_000_000)
  points: number;
  @IsString() @MaxLength(300) description: string;
}

export class CashbackDto {
  @IsUUID() userId: string;
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'Cashback must be greater than 0' })
  @Max(10_000_000)
  amount: number;
  @IsString() @MaxLength(300) description: string;
}
