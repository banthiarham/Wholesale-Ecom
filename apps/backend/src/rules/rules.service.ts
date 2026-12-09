import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRuleDto } from './dto/create-rule.dto';
import { UpdateRuleDto } from './dto/update-rule.dto';
import { RulesAuditService } from './rules-audit.service';
import { validateRuleConditionsActions } from './dto/rule-validation';

@Injectable()
export class RulesService {
  constructor(
    private prisma: PrismaService,
    private auditService: RulesAuditService,
  ) {}

  async findAll(type?: string, isActive?: boolean) {
    const where: any = {};
    if (type) where.type = type;
    if (isActive !== undefined) where.isActive = isActive;
    const rules = await this.prisma.dynamicRule.findMany({
      where,
      orderBy: [{ priority: 'asc' }, { createdAt: 'desc' }],
    });
    return rules;
  }

  async findById(id: string) {
    const rule = await this.prisma.dynamicRule.findUnique({ where: { id } });
    if (!rule) throw new NotFoundException(`Rule ${id} not found`);
    return rule;
  }

  private assertRuleDates(start?: string | null, end?: string | null) {
    const s = start ? new Date(start) : null;
    const e = end ? new Date(end) : null;
    if ((s && isNaN(s.getTime())) || (e && isNaN(e.getTime()))) throw new BadRequestException('Start / end date is not a valid date.');
    if (s && e && e < s) throw new BadRequestException('End date cannot be before the start date.');
  }

  /**
   * "Applies to": conditions.roleIds holds role names; none = all customers. Checks every name is a
   * real role, stores them de-duplicated, and drops an empty list so "all customers" is stored one way.
   */
  private async normalizeAudience(conditions: any) {
    if (!conditions || typeof conditions !== 'object' || !('roleIds' in conditions)) return conditions;
    const raw = conditions.roleIds;
    if (raw !== null && raw !== undefined && !Array.isArray(raw)) throw new BadRequestException('Applies to: roles must be a list');
    const names = [...new Set(((raw as any[]) || []).map((r) => String(r).trim()).filter(Boolean))];
    const { roleIds: _drop, ...rest } = conditions;
    if (names.length === 0) return rest;
    const found = await this.prisma.role.findMany({ where: { name: { in: names } }, select: { name: true } });
    const missing = names.filter((n) => !found.some((f) => f.name === n));
    if (missing.length) throw new BadRequestException(`Applies to: unknown role ${missing.map((m) => `"${m}"`).join(', ')}`);
    return { ...rest, roleIds: names };
  }

  async create(dto: CreateRuleDto, userId?: string, userEmail?: string) {
    dto.conditions = await this.normalizeAudience(dto.conditions);
    // Validate conditions/actions against the rule type
    await validateRuleConditionsActions(dto.type, dto.conditions, dto.actions);
    this.assertRuleDates(dto.startDate, dto.endDate);

    const duplicate = await this.prisma.dynamicRule.findFirst({
      where: { name: { equals: dto.name, mode: 'insensitive' } },
    });
    if (duplicate) {
      throw new ConflictException(`A rule named "${dto.name}" already exists`);
    }

    const data: any = {
      name: dto.name,
      type: dto.type,
      description: dto.description,
      priority: dto.priority ?? 0,
      isActive: dto.isActive ?? true,
      conditions: dto.conditions,
      actions: dto.actions,
      startDate: dto.startDate ? new Date(dto.startDate) : null,
      endDate: dto.endDate ? new Date(dto.endDate) : null,
      badgeLabel: dto.badgeLabel || null,
      badgeColor: dto.badgeColor || null,
      createdBy: userId || null,
    };
    const rule = await this.prisma.dynamicRule.create({ data });

    // Create audit log
    await this.auditService.logChange({
      entityType: 'DynamicRule',
      entityId: rule.id,
      action: 'CREATE',
      userId,
      userEmail,
      changes: { name: rule.name, type: rule.type, priority: rule.priority, isActive: rule.isActive },
    });

    return rule;
  }

  async update(id: string, dto: UpdateRuleDto, userId?: string, userEmail?: string) {
    const existing = await this.findById(id);
    if (dto.conditions !== undefined) dto.conditions = await this.normalizeAudience(dto.conditions);

    // Validate conditions/actions if type is provided or if conditions/actions are being updated
    const effectiveType = dto.type || existing.type;
    const effectiveConditions = dto.conditions !== undefined ? dto.conditions : existing.conditions;
    const effectiveActions = dto.actions !== undefined ? dto.actions : existing.actions;
    await validateRuleConditionsActions(effectiveType as any, effectiveConditions, effectiveActions);
    this.assertRuleDates(dto.startDate ?? existing.startDate?.toISOString(), dto.endDate ?? existing.endDate?.toISOString());

    if (dto.name !== undefined && dto.name.toLowerCase() !== existing.name.toLowerCase()) {
      const duplicate = await this.prisma.dynamicRule.findFirst({
        where: { name: { equals: dto.name, mode: 'insensitive' }, id: { not: id } },
      });
      if (duplicate) {
        throw new ConflictException(`A rule named "${dto.name}" already exists`);
      }
    }

    const data: any = { updatedBy: userId || null };
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.type !== undefined) data.type = dto.type;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.priority !== undefined) data.priority = dto.priority;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.conditions !== undefined) data.conditions = dto.conditions;
    if (dto.actions !== undefined) data.actions = dto.actions;
    if (dto.startDate !== undefined) data.startDate = dto.startDate ? new Date(dto.startDate) : null;
    if (dto.endDate !== undefined) data.endDate = dto.endDate ? new Date(dto.endDate) : null;
    if (dto.badgeLabel !== undefined) data.badgeLabel = dto.badgeLabel || null;
    if (dto.badgeColor !== undefined) data.badgeColor = dto.badgeColor || null;

    const rule = await this.prisma.dynamicRule.update({ where: { id }, data });

    // Compute diff for audit log
    const changes: Record<string, any> = {};
    for (const key of Object.keys(dto as any)) {
      if ((dto as any)[key] !== undefined) {
        const oldVal = (existing as any)[key];
        const newVal = (rule as any)[key];
        if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) {
          changes[key] = { from: oldVal, to: newVal };
        }
      }
    }

    await this.auditService.logChange({
      entityType: 'DynamicRule',
      entityId: id,
      action: 'UPDATE',
      userId,
      userEmail,
      changes: Object.keys(changes).length > 0 ? changes : undefined,
    });

    return rule;
  }

  async remove(id: string, userId?: string, userEmail?: string) {
    const existing = await this.findById(id);

    // Create audit log before deletion
    await this.auditService.logChange({
      entityType: 'DynamicRule',
      entityId: id,
      action: 'DELETE',
      userId,
      userEmail,
      changes: { name: existing.name, type: existing.type },
    });

    await this.prisma.dynamicRule.delete({ where: { id } });
    return { success: true };
  }

  async toggleActive(id: string, userId?: string, userEmail?: string) {
    const rule = await this.findById(id);
    const updated = await this.prisma.dynamicRule.update({
      where: { id },
      data: { isActive: !rule.isActive, updatedBy: userId || null },
    });

    await this.auditService.logChange({
      entityType: 'DynamicRule',
      entityId: id,
      action: 'TOGGLE',
      userId,
      userEmail,
      changes: { isActive: { from: rule.isActive, to: updated.isActive } },
    });

    return updated;
  }
}