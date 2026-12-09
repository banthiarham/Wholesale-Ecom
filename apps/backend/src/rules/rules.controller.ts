import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  BadRequestException,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam, ApiQuery } from '@nestjs/swagger';
import { RulesService } from './rules.service';
import { RulesEngineService } from './rules-engine.service';
import { RulesAuditService } from './rules-audit.service';
import { SettingsService } from '../settings/settings.service';
import { CreateRuleDto } from './dto/create-rule.dto';
import { UpdateRuleDto } from './dto/update-rule.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../common/guards/optional-jwt-auth.guard';

/** The signed-in buyer's role name (rules target roles by name), or undefined for guests. */
const roleOf = (req: any): string | undefined =>
  req?.user ? req.user.effectiveRole || req.user.roleRel?.name || req.user.role : undefined;
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';

@ApiTags('Dynamic Rules')
@Controller('rules')
export class RulesController {
  constructor(
    private readonly rulesService: RulesService,
    private readonly rulesEngine: RulesEngineService,
    private readonly auditService: RulesAuditService,
    private readonly settingsService: SettingsService,
  ) {}

  @Get('product-offers')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({ summary: 'Offers available on a product and the one currently applied (public)' })
  @ApiQuery({ name: 'productId', required: true })
  @ApiQuery({ name: 'quantity', required: false })
  @ApiQuery({ name: 'choice', required: false, description: 'Rule id the shopper picked, or "none"' })
  @ApiQuery({ name: 'inCart', required: false, description: 'Units of this product already in the cart (e.g. other variants)' })
  async productOffers(
    @Req() req: any,
    @Query('productId') productId: string,
    @Query('quantity') quantity?: string,
    @Query('choice') choice?: string,
    @Query('inCart') inCart?: string,
  ) {
    if (!productId) throw new BadRequestException('productId is required');
    const qty = quantity ? parseInt(quantity, 10) : undefined;
    const already = inCart ? parseInt(inCart, 10) : undefined;
    return this.rulesEngine.getProductOffers({
      productId,
      quantity: Number.isFinite(qty as number) ? qty : undefined,
      offerChoice: choice || undefined,
      inCart: Number.isFinite(already as number) ? already : undefined,
      userRole: roleOf(req),
    });
  }

  @Get('tax-rates')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({ summary: 'Active GST rules (public) — lets the storefront show GST-inclusive prices' })
  async taxRates(@Req() req: any) {
    return { rules: await this.rulesEngine.getPublicTaxRates(roleOf(req)) };
  }

  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List all dynamic rules (Admin only)' })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  @ApiResponse({ status: 200, description: 'Rules retrieved' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — Admin only' })
  async findAll(
    @Query('type') type?: string,
    @Query('isActive') isActive?: string,
  ) {
    const active = isActive === undefined ? undefined : isActive === 'true';
    const rules = await this.rulesService.findAll(type, active);
    return { rules, count: rules.length };
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get rule by ID (Admin only)' })
  @ApiParam({ name: 'id', description: 'Rule UUID' })
  @ApiResponse({ status: 200, description: 'Rule found' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden — Admin only' })
  @ApiResponse({ status: 404, description: 'Rule not found' })
  async findById(@Param('id') id: string) {
    const rule = await this.rulesService.findById(id);
    return { rule };
  }

  @Get(':id/history')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get audit history for a rule (Admin only)' })
  @ApiParam({ name: 'id', description: 'Rule UUID' })
  @ApiResponse({ status: 200, description: 'Audit history retrieved' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getHistory(@Param('id') id: string) {
    const history = await this.auditService.getHistory(id);
    return { history };
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a dynamic rule (Admin only)' })
  @ApiResponse({ status: 201, description: 'Rule created' })
  @ApiResponse({ status: 400, description: 'Validation error in conditions/actions' })
  async create(@Body() dto: CreateRuleDto, @CurrentUser() user: any) {
    const rule = await this.rulesService.create(dto, user?.id, user?.email);
    return { rule };
  }

  @Put(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a dynamic rule (Admin only)' })
  @ApiParam({ name: 'id', description: 'Rule UUID' })
  @ApiResponse({ status: 200, description: 'Rule updated' })
  @ApiResponse({ status: 400, description: 'Validation error in conditions/actions' })
  async update(@Param('id') id: string, @Body() dto: UpdateRuleDto, @CurrentUser() user: any) {
    const rule = await this.rulesService.update(id, dto, user?.id, user?.email);
    return { rule };
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a dynamic rule (Admin only)' })
  @ApiParam({ name: 'id', description: 'Rule UUID' })
  @ApiResponse({ status: 200, description: 'Rule deleted' })
  async remove(@Param('id') id: string, @CurrentUser() user: any) {
    return this.rulesService.remove(id, user?.id, user?.email);
  }

  @Patch(':id/toggle')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Toggle rule active/inactive (Admin only)' })
  @ApiParam({ name: 'id', description: 'Rule UUID' })
  @ApiResponse({ status: 200, description: 'Rule toggled' })
  async toggleActive(@Param('id') id: string, @CurrentUser() user: any) {
    const rule = await this.rulesService.toggleActive(id, user?.id, user?.email);
    return { rule };
  }

  @Post('evaluate')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Evaluate active rules for current cart context' })
  @ApiResponse({ status: 200, description: 'Rules evaluated' })
  async evaluate(
    @Body() context: Record<string, any>,
    @CurrentUser('id') userId?: string,
    @CurrentUser('effectiveRole') userRole?: string,
  ) {
    const settings = await this.settingsService.findAll();
    const ruleContext = {
      ...context,
      userId,
      userRole,
      sellerState: settings.businessState || undefined,
    };
    const result = await this.rulesEngine.evaluateRules(ruleContext);
    return { result };
  }
}