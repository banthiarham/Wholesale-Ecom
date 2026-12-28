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

// ── Programmes: permanent (lifetime points) or periodic (points count per period) ──

export const PERIOD_MONTHS = { MONTHLY: 1, QUARTERLY: 3, HALF_YEARLY: 6, YEARLY: 12 } as const;
export type LoyaltyPeriod = keyof typeof PERIOD_MONTHS;
export const isPeriod = (v: unknown): v is LoyaltyPeriod => typeof v === 'string' && v in PERIOD_MONTHS;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The period holding a date. Periods follow the Indian financial year (from April): quarters are
 * Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar; halves Apr–Sep and Oct–Mar; a year runs Apr–Mar.
 */
export function periodOf(date: Date, period: LoyaltyPeriod) {
  const len = PERIOD_MONTHS[period];
  const mi = date.getFullYear() * 12 + date.getMonth();
  const startIdx = Math.floor((mi - 3) / len) * len + 3;
  return periodAt(startIdx, period);
}

function periodAt(startIdx: number, period: LoyaltyPeriod) {
  const len = PERIOD_MONTHS[period];
  const endIdx = startIdx + len;
  const y = (i: number) => Math.floor(i / 12);
  const m = (i: number) => ((i % 12) + 12) % 12;
  const start = new Date(y(startIdx), m(startIdx), 1);
  const end = new Date(y(endIdx), m(endIdx), 1);
  const last = endIdx - 1;
  const label = len === 1
    ? `${MONTHS[m(startIdx)]} ${y(startIdx)}`
    : y(startIdx) === y(last)
      ? `${MONTHS[m(startIdx)]}–${MONTHS[m(last)]} ${y(startIdx)}`
      : `${MONTHS[m(startIdx)]} ${y(startIdx)} – ${MONTHS[m(last)]} ${y(last)}`;
  return { key: `${period}:${y(startIdx)}-${String(m(startIdx) + 1).padStart(2, '0')}`, label, start, end, startIdx };
}

/** Finished periods from the one holding `from` up to (not including) the current one, newest first, at most `max`. */
export function finishedPeriods(from: Date, period: LoyaltyPeriod, now = new Date(), max = 12) {
  const first = periodOf(from, period).startIdx;
  const current = periodOf(now, period).startIdx;
  const len = PERIOD_MONTHS[period];
  const out: ReturnType<typeof periodAt>[] = [];
  for (let i = current - len; i >= first && out.length < max; i -= len) out.push(periodAt(i, period));
  return out;
}

/** Transaction types that do not count as points earned in a period (spending points, reward records). */
export const NOT_EARNED_TYPES = ['REDEEM', 'REWARD', 'CREDIT_RESTORED'];
