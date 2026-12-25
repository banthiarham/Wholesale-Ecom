import { Controller, Get, Post, Put, Delete, Body, UseGuards, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import { LoyaltyService } from './loyalty.service';
import { LoyaltyMilestonesService, MilestoneInput } from './loyalty-milestones.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';
import { AdminAdjustPointsDto, RedeemPointsDto, CashbackDto } from './dto/loyalty-points.dto';

@ApiTags('Loyalty')
@Controller('loyalty')
export class LoyaltyController {
  constructor(private readonly loyaltyService: LoyaltyService, private readonly milestones: LoyaltyMilestonesService) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get my loyalty account' })
  getMyAccount(@CurrentUser('id') userId: string) {
    return this.loyaltyService.getAccount(userId);
  }

  @Get('me/program')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'My tier progress, milestones and claimed rewards' })
  getMyProgram(@CurrentUser('id') userId: string) {
    return this.milestones.getProgram(userId, true);
  }

  @Post('me/milestones/:id/claim')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Claim the reward of a reached milestone' })
  claimReward(@CurrentUser('id') userId: string, @Param('id') id: string, @Body() body: { variantId?: string } = {}) {
    return this.milestones.claim(userId, id, body?.variantId || null);
  }

  @Post('me/claims/:id/cart')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Put a claimed free-product reward (back) into the cart for ₹0' })
  addRewardToCart(@CurrentUser('id') userId: string, @Param('id') id: string, @Body() body: { variantId?: string } = {}) {
    return this.milestones.addToCart(userId, id, body?.variantId || null);
  }

  @Get('admin/users/:userId/program')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "A user's tier ladder, milestones and claims (admin)" })
  getUserProgram(@Param('userId') userId: string) {
    return this.milestones.getProgram(userId);
  }

  @Get('admin/roles/:roleId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "A role's loyalty settings: rupees per point and its default tier ladder (admin)" })
  getRoleLoyalty(@Param('roleId') roleId: string) {
    return this.milestones.getRoleLoyalty(roleId);
  }

  @Put('admin/roles/:roleId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Set a role's rupees per point and/or default tier ladder (null clears) (admin)" })
  setRoleLoyalty(@Param('roleId') roleId: string, @Body() body: { rupeesPerPoint?: number | null; tiers?: { name: string; points: number }[] | null }) {
    return this.milestones.setRoleLoyalty(roleId, body || {});
  }

  @Put('admin/users/:userId/tiers')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Set a user's own tier ladder, or null to follow their role's ladder (admin)" })
  setUserTiers(@Param('userId') userId: string, @Body() body: { tiers: { name: string; points: number }[] | null }) {
    return this.milestones.setTiers(userId, body?.tiers ?? null);
  }

  @Post('admin/users/:userId/milestones')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Add a milestone with its reward for a user (admin)' })
  createMilestone(@Param('userId') userId: string, @Body() body: MilestoneInput) {
    return this.milestones.createMilestone(userId, body);
  }

  @Put('admin/milestones/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Edit a milestone (admin)' })
  updateMilestone(@Param('id') id: string, @Body() body: MilestoneInput) {
    return this.milestones.updateMilestone(id, body);
  }

  @Delete('admin/milestones/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a milestone; rewards already claimed stay (admin)' })
  deleteMilestone(@Param('id') id: string) {
    return this.milestones.deleteMilestone(id);
  }

  @Post('me/tier-rewards/:id/claim')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Claim a tier reward (periodKey "ALL" for a permanent programme, else the finished period)' })
  claimTierReward(@CurrentUser('id') userId: string, @Param('id') id: string, @Body() body: { periodKey?: string; variantId?: string } = {}) {
    return this.milestones.claimTierReward(userId, id, body?.periodKey || 'ALL', body?.variantId || null);
  }

  @Put('admin/roles/:roleId/program')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Set a role's loyalty programme: PERMANENT, or PERIODIC with a period (admin)" })
  setRoleProgram(@Param('roleId') roleId: string, @Body() body: { program: string; period?: string | null }) {
    return this.milestones.setRoleProgram(roleId, body || ({} as any));
  }

  @Put('admin/users/:userId/program')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Set a user's own loyalty programme, or program null to follow their role (admin)" })
  setUserProgram(@Param('userId') userId: string, @Body() body: { program: string | null; period?: string | null }) {
    return this.milestones.setUserProgram(userId, body || { program: null });
  }

  @Post('admin/roles/:roleId/tier-rewards')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Add a reward for reaching a tier, for every user of a role (admin)' })
  createRoleTierReward(@Param('roleId') roleId: string, @Body() body: MilestoneInput & { tierName?: string }) {
    return this.milestones.createTierReward({ roleId }, body);
  }

  @Post('admin/users/:userId/tier-rewards')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Add a tier reward for one user (their own tier rewards replace their role's) (admin)" })
  createUserTierReward(@Param('userId') userId: string, @Body() body: MilestoneInput & { tierName?: string }) {
    return this.milestones.createTierReward({ userId }, body);
  }

  @Put('admin/tier-rewards/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Edit a tier reward (admin)' })
  updateTierReward(@Param('id') id: string, @Body() body: MilestoneInput & { tierName?: string }) {
    return this.milestones.updateTierReward(id, body);
  }

  @Delete('admin/tier-rewards/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a tier reward; rewards already claimed stay (admin)' })
  deleteTierReward(@Param('id') id: string) {
    return this.milestones.deleteTierReward(id);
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
