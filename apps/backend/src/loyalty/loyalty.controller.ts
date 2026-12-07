import { Controller, Get, Post, Body, UseGuards, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import { LoyaltyService } from './loyalty.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';
import { AdminAdjustPointsDto, RedeemPointsDto, CashbackDto } from './dto/loyalty-points.dto';

@ApiTags('Loyalty')
@Controller('loyalty')
export class LoyaltyController {
  constructor(private readonly loyaltyService: LoyaltyService) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get my loyalty account' })
  getMyAccount(@CurrentUser('id') userId: string) {
    return this.loyaltyService.getAccount(userId);
  }

  @Get('leaderboard')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get loyalty leaderboard' })
  async getLeaderboard(@CurrentUser() user: any, @Query('limit') limit?: string) {
    const n = Math.min(Math.max(parseInt(limit || '20', 10) || 20, 1), 100);
    const rows = await this.loyaltyService.getLeaderboard(n);
    if (user?.role === UserRole.ADMIN) return rows;
    // Other customers only see a first name + initial, never someone's email or wallet balance.
    return rows.map((r: any) => ({
      id: r.id,
      points: r.points,
      lifetimePoints: r.lifetimePoints,
      tier: r.tier,
      user: { firstName: r.user?.firstName, lastName: r.user?.lastName ? `${r.user.lastName[0]}.` : '' },
    }));
  }

  @Post('earn')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Manually add points (admin)' })
  earnPoints(
    @Body() dto: AdminAdjustPointsDto,
  ) {
    return this.loyaltyService.earnPoints(dto.userId, dto.points, dto.description, dto.amount);
  }

  @Post('redeem')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Redeem points' })
  redeemPoints(
    @CurrentUser('id') userId: string,
    @Body() dto: RedeemPointsDto,
  ) {
    return this.loyaltyService.redeemPoints(userId, dto.points, dto.description);
  }

  @Post('cashback')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Add cashback to wallet (admin)' })
  addCashback(
    @Body() dto: CashbackDto,
  ) {
    return this.loyaltyService.addCashback(dto.userId, dto.amount, dto.description);
  }
}
