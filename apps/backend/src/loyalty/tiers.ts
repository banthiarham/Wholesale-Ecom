/** One step of a tier ladder: reaching `points` lifetime points puts the user in tier `name`. */
export interface TierStep { name: string; points: number }

/** Used when a user has no ladder of their own. Everyone starts in "bronze" at 0 points. */
export const DEFAULT_TIERS: TierStep[] = [
  { name: 'bronze', points: 0 },
  { name: 'silver', points: 1000 },
  { name: 'gold', points: 5000 },
  { name: 'platinum', points: 10000 },
];

/** The user's ladder (their own one, or the default), sorted by points, always starting at 0. */
export function tierLadder(custom: unknown): TierStep[] {
  const list = Array.isArray(custom)
    ? (custom as any[])
        .map((t) => ({ name: String(t?.name ?? '').trim().toLowerCase(), points: Math.floor(Number(t?.points)) }))
        .filter((t) => t.name && Number.isFinite(t.points) && t.points >= 0)
    : [];
  const ladder = (list.length ? list : DEFAULT_TIERS).slice().sort((a, b) => a.points - b.points);
  if (ladder[0].points > 0) ladder.unshift({ name: 'bronze', points: 0 });
  return ladder;
}

/** Tier for a lifetime-points total on the given ladder. */
export function tierFor(lifetimePoints: number, custom?: unknown): string {
  let tier = tierLadder(custom)[0].name;
  for (const t of tierLadder(custom)) if (lifetimePoints >= t.points) tier = t.name;
  return tier;
}

/** Current tier, the next one and how far along the user is (for progress bars). */
export function tierProgress(lifetimePoints: number, custom?: unknown) {
  const ladder = tierLadder(custom);
  let idx = 0;
  ladder.forEach((t, i) => { if (lifetimePoints >= t.points) idx = i; });
  const current = ladder[idx];
  const next = ladder[idx + 1] || null;
  return {
    ladder,
    current: current.name,
    next: next ? next.name : null,
    pointsToNext: next ? Math.max(0, next.points - lifetimePoints) : 0,
    percent: next ? Math.min(100, Math.round(((lifetimePoints - current.points) / (next.points - current.points)) * 100)) : 100,
  };
}

/** Has this ladder value any steps? (null / [] mean "not set"). */
export const hasLadder = (v: unknown) => Array.isArray(v) && v.length > 0;

/** The ladder that applies to a user: their own one, else their role's, else the default. */
export function effectiveLadderSource(own: unknown, roleTiers: unknown): unknown {
  return hasLadder(own) ? own : hasLadder(roleTiers) ? roleTiers : null;
}

/** Validates an admin-entered ladder and returns it cleaned and sorted (starting at 0). */
export function cleanLadder(tiers: unknown): TierStep[] {
  if (!Array.isArray(tiers) || tiers.length === 0) throw new Error('Add at least one tier');
  if (tiers.length > 20) throw new Error('At most 20 tiers');
  const clean = tiers.map((t: any) => ({ name: String(t?.name ?? '').trim().toLowerCase(), points: Number(t?.points) }));
  for (const t of clean) {
    if (!t.name || t.name.length > 30) throw new Error('Every tier needs a name (up to 30 characters)');
    if (!Number.isInteger(t.points) || t.points < 0) throw new Error(`Points for "${t.name}" must be a whole number of 0 or more`);
  }
  if (new Set(clean.map((t) => t.name)).size !== clean.length) throw new Error('Tier names must be different');
  if (new Set(clean.map((t) => t.points)).size !== clean.length) throw new Error('Two tiers cannot start at the same points');
  return tierLadder(clean);
}

/** The role-level ladder for a user (null when the role has none or the user has no role). */
export async function roleTiersFor(prisma: { user: { findUnique: (a: any) => Promise<any> } }, userId: string): Promise<unknown> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { roleRel: { select: { loyaltyTiers: true } } } });
  return u?.roleRel?.loyaltyTiers ?? null;
}
