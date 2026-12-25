"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Award, Gift, Pencil, Plus, Repeat, Trash2, Wallet, X, Search, Ticket, Package, Coins } from "lucide-react"
import { formatPrice } from "@/lib/utils"

interface Tier { name: string; points: number }
interface Milestone {
  id: string; title: string | null; points: number; repeat: boolean; rewardType: string; valueType: string | null
  value: number | null; minOrderValue: number | null; productId: string | null; variantId: string | null; productQty: number
  validDays: number; isActive: boolean; productTitle: string | null; reward: string
  reachedCount: number; claimedCount: number; claimable: number; nextAt: number | null; pointsToNext: number
}
interface Claim {
  id: string; occurrence: number; summary: string; createdAt: string; walletAmount: number | null
  coupon: { code: string; endDate: string; used: boolean; expired: boolean } | null
  free: { state: "in_cart" | "available" | "used"; orderId: string | null; orderNumber: string | null } | null
}
interface Program {
  points: number; lifetimePoints: number; walletBalance: number; tier: string; customTiers: boolean; tiers: Tier[]
  tierSource: "user" | "role" | "default"; roleTiers: Tier[] | null
  role: { id: string; label: string; rupeesPerPoint: number | null } | null
  nextTier: string | null; pointsToNextTier: number; tierPercent: number; milestones: Milestone[]; claims: Claim[]
  tierRewards: TierSection
}
interface TierSection {
  program: "PERMANENT" | "PERIODIC"; period: string | null; programSource: "user" | "role" | "default"; rewardSource: "user" | "role" | "none"
  rewards: TierRewardView[]
  current: { label: string; points: number; tier: string; nextTier: string | null; pointsToNext: number; percent: number } | null
  periods: { key: string; label: string; points: number; tier: string | null; rewards: { id: string; reward: string; claimed: boolean }[] }[]
}
interface ProductHit { id: string; title: string; sku: string | null; unitPrice: number; hasVariants: boolean; variants: { id: string; label: string; sku: string; price: number }[] }
/** This user's price for a product / variant (from the admin quote: contract, role price, tiers). */
interface Quote { unitPrice: number | null; listPrice?: number; roleName?: string | null }

const authHeaders = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` })
/** Asks the server what this user would pay for each line. Keyed "productId:variantId". */
async function quoteFor(userId: string | undefined, items: { productId: string; variantId?: string; quantity: number }[]): Promise<Record<string, Quote>> {
  if (!items.length || !userId) return {}
  const res = await fetch("/api/orders/admin/quote", { method: "POST", headers: authHeaders(), body: JSON.stringify({ userId, items }) })
  if (!res.ok) return {}
  const data = await res.json()
  const out: Record<string, Quote> = {}
  for (const p of data.prices || []) out[`${p.productId}:${p.variantId || ""}`] = { unitPrice: p.unitPrice, listPrice: p.listPrice, roleName: p.roleName }
  return out
}

const inputCls = "px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 w-full"
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

const REWARD_LABELS: Record<string, string> = {
  COUPON: "Coupon",
  WALLET: "Wallet money",
  FREE_PRODUCT: "Free product",
}

const emptyMilestone = {
  title: "", points: "", repeat: false, rewardType: "COUPON", valueType: "PERCENTAGE", value: "", minOrderValue: "",
  productId: "", productTitle: "", variantId: "", variants: [] as ProductHit["variants"], productQty: "1", validDays: "90", isActive: true,
  tierName: "",
}

/** Admin → user page → Loyalty tab: this user's own tier ladder, milestones with rewards, and claims. */
export default function UserLoyaltyTab({ userId }: { userId: string }) {
  const [program, setProgram] = useState<Program | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [tiers, setTiers] = useState<{ name: string; points: string }[]>([])
  const [tierMsg, setTierMsg] = useState("")
  const [editing, setEditing] = useState<string | "new" | null>(null)
  const [form, setForm] = useState(emptyMilestone)
  const [formError, setFormError] = useState("")
  const [adjust, setAdjust] = useState({ points: "", description: "" })
  const [adjustMsg, setAdjustMsg] = useState("")

  const headers = useCallback(() => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` }), [])

  const apply = (p: Program) => {
    setProgram(p)
    setTiers(p.tiers.map((t) => ({ name: t.name, points: String(t.points) })))
  }

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/loyalty/admin/users/${userId}/program`, { headers: headers() })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || "Could not load loyalty")
      apply(data)
    } catch (e: any) {
      setError(e.message)
    }
  }, [userId, headers])

  useEffect(() => { load() }, [load])

  const call = async (url: string, method: string, body?: unknown) => {
    const res = await fetch(url, { method, headers: headers(), body: body === undefined ? undefined : JSON.stringify(body) })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Something went wrong")
    return data
  }

  const saveTiers = async (useDefault = false) => {
    setBusy(true); setTierMsg("")
    try {
      const body = useDefault ? { tiers: null } : { tiers: tiers.filter((t) => t.name.trim()).map((t) => ({ name: t.name.trim(), points: Number(t.points) })) }
      apply(await call(`/api/loyalty/admin/users/${userId}/tiers`, "PUT", body))
      setTierMsg(useDefault ? (program?.roleTiers ? `Back to the ${program.role?.label} tiers` : "Back to the default tiers") : "Saved as this user's own tiers")
    } catch (e: any) { setTierMsg(e.message) } finally { setBusy(false) }
  }

  const openForm = (m?: Milestone) => {
    setFormError("")
    if (!m) { setForm(emptyMilestone); setEditing("new"); return }
    setForm({
      tierName: "",
      title: m.title || "", points: String(m.points), repeat: m.repeat, rewardType: m.rewardType,
      valueType: m.valueType || (m.rewardType === "DISCOUNTED_PRODUCT" ? "PERCENT" : "PERCENTAGE"),
      value: m.value != null ? String(m.value) : "", minOrderValue: m.minOrderValue != null ? String(m.minOrderValue) : "",
      productId: m.productId || "", productTitle: m.productTitle || "", variantId: m.variantId || "", variants: [],
      productQty: String(m.productQty), validDays: String(m.validDays), isActive: m.isActive,
    })
    setEditing(m.id)
  }

  const saveMilestone = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setFormError("")
    try {
      const body = {
        title: form.title, points: Number(form.points), repeat: form.repeat, rewardType: form.rewardType, valueType: form.valueType,
        value: form.value === "" ? null : Number(form.value), minOrderValue: form.minOrderValue === "" ? null : Number(form.minOrderValue),
        productId: form.productId || null, variantId: form.variantId || null, productQty: Number(form.productQty || 1),
        validDays: Number(form.validDays || 90), isActive: form.isActive,
      }
      apply(editing === "new"
        ? await call(`/api/loyalty/admin/users/${userId}/milestones`, "POST", body)
        : await call(`/api/loyalty/admin/milestones/${editing}`, "PUT", body))
      setEditing(null)
    } catch (e: any) { setFormError(e.message) } finally { setBusy(false) }
  }

  const removeMilestone = async (m: Milestone) => {
    if (!window.confirm(`Delete the ${m.points}-point milestone? Rewards already claimed from it stay with the user.`)) return
    setBusy(true)
    try { apply(await call(`/api/loyalty/admin/milestones/${m.id}`, "DELETE")) } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }

  const adjustPoints = async (e: React.FormEvent) => {
    e.preventDefault()
    setAdjustMsg("")
    const pts = Number(adjust.points)
    if (!Number.isInteger(pts) || pts === 0) { setAdjustMsg("Enter a whole number of points (negative to remove)"); return }
    setBusy(true)
    try {
      await call("/api/loyalty/earn", "POST", { userId, points: pts, description: adjust.description.trim() || (pts > 0 ? "Points added by admin" : "Points removed by admin") })
      setAdjust({ points: "", description: "" })
      setAdjustMsg(pts > 0 ? `${pts} points added` : `${-pts} points removed`)
      await load()
    } catch (e: any) { setAdjustMsg(e.message) } finally { setBusy(false) }
  }

  if (error) return <div className="admin-card-static p-8 text-center text-sm text-red-600">{error}</div>
  if (!program) return <div className="admin-card-static p-8 text-center text-sm text-gray-500 dark:text-gray-400">Loading loyalty…</div>

  const card = "admin-card-static p-5"
  const h2 = "text-sm font-semibold text-gray-900 dark:text-gray-100"

  return (
    <div className="space-y-6">
      {/* Summary */}
      <div className={`${card} grid gap-5 sm:grid-cols-4`}>
        <Stat label="Tier" value={cap(program.tier)} icon={<Award size={16} className="text-amber-500" />} />
        <Stat label="Points to spend" value={program.points.toLocaleString()} />
        <Stat label="Lifetime points" value={program.lifetimePoints.toLocaleString()} />
        <Stat label="Wallet" value={formatPrice(program.walletBalance)} icon={<Wallet size={16} className="text-green-600" />} />
        <div className="sm:col-span-4">
          <div className="flex justify-between text-xs text-gray-500 dark:text-gray-400 mb-1.5">
            <span>{cap(program.tier)}</span>
            <span>{program.nextTier ? `${program.pointsToNextTier.toLocaleString()} points to ${cap(program.nextTier)}` : "Top tier reached"}</span>
          </div>
          <div className="h-2 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
            <div className="h-full bg-primary-600 rounded-full transition-all" style={{ width: `${program.tierPercent}%` }} />
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Tier ladder */}
        <div className={`${card} space-y-4`}>
          <div>
            <h2 className={h2}>Tier criteria</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              Lifetime points this user needs for each tier.{" "}
              {program.tierSource === "user"
                ? <>This user has their own tiers{program.role ? <> instead of the {program.role.label} tiers</> : null}.</>
                : program.tierSource === "role"
                  ? <>Taken from the <Link href={`/admin/roles/${program.role!.id}?tab=tiers`} className="text-primary-600 hover:underline">{program.role!.label} role</Link>. Change and save them to give this user their own.</>
                  : <>Using the default tiers{program.role ? <> (the <Link href={`/admin/roles/${program.role.id}?tab=tiers`} className="text-primary-600 hover:underline">{program.role.label} role</Link> has none set)</> : null}.</>}
            </p>
          </div>
          <div className="flex items-start gap-2 rounded-lg bg-amber-50 dark:bg-amber-900/20 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            <Coins size={14} className="mt-0.5 shrink-0" />
            <span>
              {program.role?.rupeesPerPoint
                ? <>Earns 1 point per {formatPrice(program.role.rupeesPerPoint)} spent on delivered orders.</>
                : <>Earns no points per rupee spent.</>}{" "}
              {program.role
                ? <>This is set on the <Link href={`/admin/roles/${program.role.id}?tab=points`} className="font-medium underline">{program.role.label} role</Link> and is the same for all its users.</>
                : <>The user has no role, so no rate applies.</>}
            </span>
          </div>
          <div className="space-y-2">
            <div className="grid grid-cols-[1fr_7rem_auto] gap-2 text-xs font-medium text-gray-500 dark:text-gray-400"><span>Tier</span><span>From points</span><span className="w-7" /></div>
            {tiers.map((t, i) => (
              <div key={i} className="grid grid-cols-[1fr_7rem_auto] gap-2 items-center">
                <input value={t.name} onChange={(e) => setTiers((p) => p.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={inputCls} placeholder="e.g. silver" />
                <input type="number" min={0} value={t.points} onChange={(e) => setTiers((p) => p.map((x, j) => (j === i ? { ...x, points: e.target.value } : x)))} className={inputCls} />
                <button type="button" onClick={() => setTiers((p) => p.filter((_, j) => j !== i))} className="p-1.5 text-gray-400 hover:text-red-600" title="Remove tier"><Trash2 size={15} /></button>
              </div>
            ))}
            <button type="button" onClick={() => setTiers((p) => [...p, { name: "", points: "" }])} className="text-xs font-medium text-primary-600 hover:underline">+ Add tier</button>
          </div>
          {tierMsg && <p className="text-xs text-gray-600 dark:text-gray-300">{tierMsg}</p>}
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => saveTiers()} className="px-3 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50">Save tiers</button>
            {program.customTiers && <button type="button" disabled={busy} onClick={() => saveTiers(true)} className="px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm hover:bg-gray-50 dark:hover:bg-gray-800/50 disabled:opacity-50">{program.roleTiers ? `Use ${program.role?.label} tiers` : "Use default tiers"}</button>}
          </div>

          <form onSubmit={adjustPoints} className="border-t border-gray-100 dark:border-gray-800 pt-4 space-y-2">
            <h3 className="text-xs font-semibold text-gray-700 dark:text-gray-300">Add or remove points</h3>
            <div className="grid grid-cols-[6rem_1fr] gap-2">
              <input type="number" value={adjust.points} onChange={(e) => setAdjust({ ...adjust, points: e.target.value })} placeholder="e.g. 500" className={inputCls} />
              <input value={adjust.description} onChange={(e) => setAdjust({ ...adjust, description: e.target.value })} placeholder="Reason (optional)" className={inputCls} />
            </div>
            {adjustMsg && <p className="text-xs text-gray-600 dark:text-gray-300">{adjustMsg}</p>}
            <button type="submit" disabled={busy} className="px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm hover:bg-gray-50 dark:hover:bg-gray-800/50 disabled:opacity-50">Apply</button>
          </form>
        </div>

        {/* Milestones */}
        <div className={`${card} lg:col-span-2 space-y-4`}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className={h2}>Milestones & rewards</h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">When the user&apos;s lifetime points reach a milestone they can claim its reward from Loyalty in their account.</p>
            </div>
            {editing === null && (
              <button type="button" onClick={() => openForm()} className="shrink-0 flex items-center gap-1.5 px-3 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700"><Plus size={14} /> Add milestone</button>
            )}
          </div>

          {editing !== null && (
            <MilestoneForm form={form} setForm={setForm} onSubmit={saveMilestone} onCancel={() => setEditing(null)} busy={busy} error={formError} isNew={editing === "new"} userId={userId} roleLabel={program.role?.label ?? null} />
          )}

          {program.milestones.length === 0 && editing === null ? (
            <p className="text-sm text-gray-500 dark:text-gray-400 py-6 text-center">No milestones yet. Add one, e.g. a ₹500 coupon at 2,000 points.</p>
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-800">
              {program.milestones.map((m) => (
                <li key={m.id} className="py-3 flex items-start gap-3">
                  <div className="w-9 h-9 shrink-0 rounded-lg bg-primary-50 dark:bg-primary-900/20 text-primary-600 flex items-center justify-center">
                    {m.rewardType === "WALLET" ? <Wallet size={16} /> : m.rewardType === "COUPON" ? <Ticket size={16} /> : m.rewardType === "FREE_PRODUCT" ? <Gift size={16} /> : <Package size={16} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                      {m.repeat ? `Every ${m.points.toLocaleString()} points` : `${m.points.toLocaleString()} points`}
                      {m.title && <span className="font-normal text-gray-500"> · {m.title}</span>}
                      {m.repeat && <Repeat size={12} className="inline ml-1.5 text-gray-400" />}
                      {!m.isActive && <span className="ml-2 text-[10px] uppercase rounded bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 text-gray-500">Paused</span>}
                    </p>
                    <p className="text-sm text-gray-600 dark:text-gray-400">{m.reward}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                      Reached {m.reachedCount}× · claimed {m.claimedCount}×
                      {m.claimable > 0 && <span className="ml-1 font-medium text-green-600">· {m.claimable} ready to claim</span>}
                      {m.nextAt != null && <span> · next at {m.nextAt.toLocaleString()} ({m.pointsToNext.toLocaleString()} to go)</span>}
                    </p>
                  </div>
                  <div className="flex shrink-0">
                    <button type="button" onClick={() => openForm(m)} className="p-1.5 text-gray-400 hover:text-primary-600" title="Edit"><Pencil size={15} /></button>
                    <button type="button" onClick={() => removeMilestone(m)} className="p-1.5 text-gray-400 hover:text-red-600" title="Delete"><Trash2 size={15} /></button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Programme and tier rewards */}
      <TierSectionAdmin userId={userId} program={program} onSaved={apply} />

      {/* Claims */}
      <div className="admin-card-static overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-800"><h2 className={h2}>Claimed rewards</h2></div>
        {program.claims.length === 0 ? (
          <p className="p-6 text-center text-sm text-gray-500 dark:text-gray-400">No rewards claimed yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 dark:bg-gray-800/50 text-left text-xs text-gray-500 dark:text-gray-400">
              <tr><th className="px-5 py-2.5 font-medium">Date</th><th className="px-5 py-2.5 font-medium">Reward</th><th className="px-5 py-2.5 font-medium">Coupon</th><th className="px-5 py-2.5 font-medium">State</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {program.claims.map((c) => (
                <tr key={c.id}>
                  <td className="px-5 py-2.5 text-gray-500 whitespace-nowrap">{new Date(c.createdAt).toLocaleDateString()}</td>
                  <td className="px-5 py-2.5 text-gray-900 dark:text-gray-100">{c.summary}</td>
                  <td className="px-5 py-2.5 font-mono text-xs">{c.coupon?.code ?? "—"}</td>
                  <td className="px-5 py-2.5 text-xs">
                    {c.free ? (
                      c.free.state === "used"
                        ? <span className="text-gray-500">Used in order {c.free.orderId ? <Link href={`/admin/orders/${c.free.orderId}`} className="text-primary-600 hover:underline">#{c.free.orderNumber}</Link> : ""}</span>
                        : c.free.state === "in_cart" ? <span className="text-amber-600">In their cart (₹0)</span>
                        : <span className="text-primary-600">Claimed, not in cart</span>
                    ) : c.walletAmount != null ? <span className="text-green-600">Added to wallet</span>
                      : c.coupon?.used ? <span className="text-gray-500">Used</span>
                      : c.coupon?.expired ? <span className="text-red-500">Expired</span>
                      : <span className="text-primary-600">Valid till {c.coupon ? new Date(c.coupon.endDate).toLocaleDateString() : "—"}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

function Stat({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">{label}</p>
      <p className="mt-1 text-xl font-semibold text-gray-900 dark:text-gray-100 flex items-center gap-1.5">{icon}{value}</p>
    </div>
  )
}

function MilestoneForm({ form, setForm, onSubmit, onCancel, busy, error, isNew, userId, roleLabel, tierNames }: {
  form: typeof emptyMilestone
  setForm: React.Dispatch<React.SetStateAction<typeof emptyMilestone>>
  onSubmit: (e: React.FormEvent) => void
  onCancel: () => void
  busy: boolean
  error: string
  isNew: boolean
  /** The customer the reward is for (to show their price). Not set for a role's tier rewards. */
  userId?: string
  roleLabel: string | null
  /** Tier mode: the reward is for reaching one of these tiers instead of a number of points. */
  tierNames?: string[]
}) {
  const set = (patch: Partial<typeof emptyMilestone>) => setForm((f) => ({ ...f, ...patch }))
  const isProduct = form.rewardType === "FREE_PRODUCT"

  // This user's price for the chosen product at the reward quantity (role / contract / quantity tier).
  const [quote, setQuote] = useState<Quote | null>(null)
  const qty = Math.max(1, Math.floor(Number(form.productQty) || 1))
  useEffect(() => {
    setQuote(null)
    if (!isProduct || !form.productId) return
    let live = true
    const t = setTimeout(() => {
      quoteFor(userId, [{ productId: form.productId, variantId: form.variantId || undefined, quantity: qty }])
        .then((q) => { if (live) setQuote(q[`${form.productId}:${form.variantId || ""}`] ?? null) })
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [userId, isProduct, form.productId, form.variantId, qty])

  const unit = quote?.unitPrice ?? null
  const rewardWorth = unit == null ? null : unit * qty
  const label = "block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1"

  return (
    <form onSubmit={onSubmit} className="rounded-lg border border-primary-200 dark:border-primary-900/40 bg-primary-50/30 dark:bg-primary-900/10 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">{tierNames ? (isNew ? "New tier reward" : "Edit tier reward") : isNew ? "New milestone" : "Edit milestone"}</h3>
        <button type="button" onClick={onCancel} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
      </div>
      {error && <div className="bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400 text-sm rounded-lg px-3 py-2">{error}</div>}
      <div className="grid gap-3 sm:grid-cols-3">
        {tierNames ? (
          <div>
            <label className={label}>Tier *</label>
            <select required value={form.tierName} onChange={(e) => set({ tierName: e.target.value })} className={inputCls}>
              <option value="">Choose a tier</option>
              {tierNames.map((t) => <option key={t} value={t}>{cap(t)}</option>)}
              {form.tierName && !tierNames.includes(form.tierName) && <option value={form.tierName}>{cap(form.tierName)} (not in the tiers now)</option>}
            </select>
          </div>
        ) : (
          <div>
            <label className={label}>Points *</label>
            <input type="number" min={1} required value={form.points} onChange={(e) => set({ points: e.target.value })} placeholder="e.g. 2000" className={inputCls} />
          </div>
        )}
        <div className="sm:col-span-2">
          <label className={label}>Name (optional)</label>
          <input value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder={tierNames ? "e.g. Gold quarter gift" : "e.g. Diwali bonus"} className={inputCls} />
        </div>
      </div>
      {!tierNames && (
        <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
          <input type="checkbox" checked={form.repeat} onChange={(e) => set({ repeat: e.target.checked })} className="accent-primary-600" />
          Repeat: give this reward again every {form.points || "N"} points
        </label>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className={label}>Reward</label>
          <select value={form.rewardType} onChange={(e) => set({ rewardType: e.target.value, valueType: "PERCENTAGE", value: "" })} className={inputCls}>
            {Object.entries(REWARD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            {!REWARD_LABELS[form.rewardType] && <option value={form.rewardType} disabled>Discounted product (no longer offered: use a coupon)</option>}
          </select>
        </div>
        {form.rewardType === "WALLET" && (
          <div>
            <label className={label}>Amount (₹) *</label>
            <input type="number" min={0} step="0.01" value={form.value} onChange={(e) => set({ value: e.target.value })} className={inputCls} />
          </div>
        )}
        {form.rewardType === "COUPON" && (
          <>
            <div>
              <label className={label}>Discount *</label>
              <div className="flex gap-1.5">
                <input type="number" min={0} step="0.01" value={form.value} onChange={(e) => set({ value: e.target.value })} className={inputCls} />
                <select value={form.valueType} onChange={(e) => set({ valueType: e.target.value })} className={`${inputCls} !w-20`}>
                  <option value="PERCENTAGE">%</option>
                  <option value="FLAT">₹</option>
                </select>
              </div>
            </div>
            <div>
              <label className={label}>Min. order (₹)</label>
              <input type="number" min={0} step="0.01" value={form.minOrderValue} onChange={(e) => set({ minOrderValue: e.target.value })} placeholder="None" className={inputCls} />
            </div>
          </>
        )}
      </div>

      {isProduct && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className={label}>Product *</label>
            <ProductPicker
              userId={userId}
              value={form.productTitle}
              onPick={(p) => set({ productId: p.id, productTitle: p.title, variants: p.variants, variantId: "" })}
            />
            {form.variants.length > 0 && (
              <select value={form.variantId} onChange={(e) => set({ variantId: e.target.value })} className={`${inputCls} mt-2`}>
                <option value="">Any variant</option>
                {form.variants.map((v) => <option key={v.id} value={v.id}>{v.label} — {v.sku}</option>)}
              </select>
            )}
          </div>
          <div>
            <label className={label}>Quantity</label>
            <input type="number" min={1} value={form.productQty} onChange={(e) => set({ productQty: e.target.value })} className={inputCls} />
          </div>
          {form.productId && userId && (
            <div className="sm:col-span-3 rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 px-3 py-2 text-sm flex flex-wrap items-center gap-x-4 gap-y-1">
              {unit == null ? (
                <span className="text-gray-400">Working out this user&apos;s price…</span>
              ) : (
                <>
                  <span className="text-gray-600 dark:text-gray-300">
                    Price for this user{quote?.roleName || roleLabel ? ` (${roleLabel || quote?.roleName})` : ""}:{" "}
                    <span className="font-semibold text-gray-900 dark:text-gray-100">{formatPrice(unit)}</span>
                    {quote?.listPrice != null && quote.listPrice > unit && <span className="ml-1.5 text-xs text-gray-400 line-through">{formatPrice(quote.listPrice)}</span>}
                    <span className="text-gray-400"> each{qty > 1 ? ` at ${qty} units` : ""}{form.variants.length > 0 && !form.variantId ? " (lowest variant)" : ""}</span>
                  </span>
                  {rewardWorth != null && <span className="text-green-700 dark:text-green-400">Reward worth {formatPrice(rewardWorth)}</span>}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {form.rewardType === "COUPON" && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className={label}>Coupon valid for (days)</label>
            <input type="number" min={1} value={form.validDays} onChange={(e) => set({ validDays: e.target.value })} className={inputCls} />
          </div>
          <p className="sm:col-span-2 text-xs text-gray-500 dark:text-gray-400 self-end pb-2">
            Claiming gives the user a coupon code that works once, only on their account, and only when its conditions (like the minimum order) are met.
          </p>
        </div>
      )}
      {form.rewardType === "WALLET" && (
        <p className="text-xs text-gray-500 dark:text-gray-400">Claiming adds the amount to the user&apos;s wallet money. They can spend it at checkout on all or part of an order and pay the rest another way.</p>
      )}
      {isProduct && (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Claiming puts the product in the user&apos;s cart for ₹0 with this quantity (they can&apos;t change it). If they remove it they can add it again from Loyalty,
          but once an order is placed with it, it is used up, even if that order is later cancelled or returned.
          {form.variants.length > 0 && !form.variantId ? " With \"Any variant\", the user picks the variant when claiming." : ""}
        </p>
      )}

      <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
        <input type="checkbox" checked={form.isActive} onChange={(e) => set({ isActive: e.target.checked })} className="accent-primary-600" />
        Active (the user can see and claim it)
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm hover:bg-gray-50 dark:hover:bg-gray-800/50">Cancel</button>
        <button type="submit" disabled={busy} className="px-3 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : tierNames ? "Save tier reward" : "Save milestone"}</button>
      </div>
    </form>
  )
}

function ProductPicker({ value, onPick, userId }: { value: string; onPick: (p: ProductHit) => void; userId?: string }) {
  const [q, setQ] = useState("")
  const [open, setOpen] = useState(false)
  const [hits, setHits] = useState<ProductHit[]>([])
  const [prices, setPrices] = useState<Record<string, Quote>>({})
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    let live = true
    const t = setTimeout(async () => {
      try {
        const d = await fetch(`/api/orders/admin/product-search?q=${encodeURIComponent(q)}`, { headers: authHeaders() }).then((r) => r.json())
        const list: ProductHit[] = (d.products || []).slice(0, 30)
        if (!live) return
        setHits(list)
        // Then this user's own price for each product (each variant for variant products).
        const items = list.flatMap((p) => p.hasVariants && p.variants.length
          ? p.variants.map((v) => ({ productId: p.id, variantId: v.id, quantity: 1 }))
          : [{ productId: p.id, quantity: 1 }])
        const qs = await quoteFor(userId, items)
        if (live) setPrices(qs)
      } catch { if (live) setHits([]) }
    }, 200)
    return () => { live = false; clearTimeout(t) }
  }, [q, open, userId])

  /** The user's price for a hit: its own price, or the lowest variant price. */
  const priceOf = (p: ProductHit) => {
    // No customer (a role's reward): the normal price.
    if (!userId) {
      const list = p.hasVariants && p.variants.length ? p.variants.map((v) => Number(v.price)) : [Number(p.unitPrice)]
      return { unitPrice: Math.min(...list), listPrice: undefined, from: list.length > 1 } as Quote & { from: boolean }
    }
    if (p.hasVariants && p.variants.length) {
      const list = p.variants.map((v) => prices[`${p.id}:${v.id}`]).filter((x): x is Quote => x?.unitPrice != null)
      if (!list.length) return null
      const best = list.reduce((a, b) => (b.unitPrice! < a.unitPrice! ? b : a))
      return { ...best, from: list.length > 1 }
    }
    const x = prices[`${p.id}:`]
    return x?.unitPrice != null ? { ...x, from: false } : null
  }

  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener("mousedown", close)
    return () => document.removeEventListener("mousedown", close)
  }, [])

  return (
    <div ref={box} className="relative">
      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
      <input
        value={open ? q : value}
        onChange={(e) => { setQ(e.target.value); setOpen(true) }}
        onFocus={() => { setQ(""); setOpen(true) }}
        placeholder="Search a product by name or SKU…"
        className={`${inputCls} pl-8`}
      />
      {open && (
        <ul className="absolute z-20 mt-1 w-full max-h-60 overflow-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-lg">
          {hits.length === 0 && <li className="px-3 py-2 text-sm text-gray-400">No products found</li>}
          {hits.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => { onPick(p); setOpen(false) }} className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 flex items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-gray-900 dark:text-gray-100">{p.title}</span>
                  <span className="block text-xs text-gray-500">{p.sku ? `SKU ${p.sku}` : ""}{p.hasVariants ? ` · ${p.variants.length} variants` : ""}</span>
                </span>
                {(() => {
                  const pr = priceOf(p)
                  if (!pr) return <span className="shrink-0 text-xs text-gray-400">…</span>
                  return (
                    <span className="shrink-0 text-right">
                      <span className="block font-semibold text-gray-900 dark:text-gray-100">{pr.from ? <span className="text-xs font-normal text-gray-500">from </span> : null}{formatPrice(pr.unitPrice!)}</span>
                      {pr.listPrice != null && pr.listPrice > pr.unitPrice! && <span className="block text-xs text-gray-400 line-through">{formatPrice(pr.listPrice)}</span>}
                    </span>
                  )
                })()}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ── Tier rewards and programme type (shared by the role page and the user's Loyalty tab) ──

export interface TierRewardView {
  id: string; tierName: string; title: string | null; rewardType: string; valueType: string | null; value: number | null
  minOrderValue: number | null; productId: string | null; variantId: string | null; productQty: number; validDays: number
  isActive: boolean; productTitle: string | null; reward: string
  claimable?: { periodKey: string; label: string | null }[]; claimed?: boolean; reached?: boolean; inLadder?: boolean
}

export const PERIOD_LABELS: Record<string, { label: string; every: string }> = {
  MONTHLY: { label: "Monthly", every: "month" },
  QUARTERLY: { label: "Quarterly", every: "quarter" },
  HALF_YEARLY: { label: "Half-yearly", every: "half-year" },
  YEARLY: { label: "Yearly", every: "year" },
}

/**
 * Permanent programme (tiers from lifetime points, each tier's rewards once) or a repeating one (points count
 * per period; at the end of each period the user gets the rewards of the highest tier reached, only that tier).
 * With followRole, "Same as role" is offered too (for a single user).
 */
export function ProgramSettings({ program, period, onSave, followRole, roleLabel, roleProgram, compact = false }: {
  program: "PERMANENT" | "PERIODIC" | null
  period: string | null
  onSave: (program: "PERMANENT" | "PERIODIC" | null, period: string | null) => Promise<void>
  followRole?: boolean
  roleLabel?: string | null
  roleProgram?: string | null
  /** Narrow column: one choice per line, short descriptions. */
  compact?: boolean
}) {
  const [choice, setChoice] = useState<string>(program === null ? "ROLE" : program === "PERIODIC" ? (period || "QUARTERLY") : "PERMANENT")
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => { setChoice(program === null ? "ROLE" : program === "PERIODIC" ? (period || "QUARTERLY") : "PERMANENT") }, [program, period])
  const current = program === null ? "ROLE" : program === "PERIODIC" ? (period || "QUARTERLY") : "PERMANENT"

  const save = async () => {
    setBusy(true); setMsg(null)
    try {
      if (choice === "ROLE") await onSave(null, null)
      else if (choice === "PERMANENT") await onSave("PERMANENT", null)
      else await onSave("PERIODIC", choice)
      setMsg({ ok: true, text: "Programme saved" })
    } catch (e: any) { setMsg({ ok: false, text: e.message }) } finally { setBusy(false) }
  }

  const opt = (value: string, title: string, text: string) => (
    <label key={value} className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer ${choice === value ? "border-primary-400 bg-primary-50/50 dark:bg-primary-900/10" : "border-gray-200 dark:border-gray-700"}`}>
      <input type="radio" name="loyalty-program" className="mt-0.5 accent-primary-600" checked={choice === value} onChange={() => setChoice(value)} />
      <span><span className="block text-sm font-medium text-gray-900 dark:text-gray-100">{title}</span><span className="block text-xs text-gray-500 dark:text-gray-400">{text}</span></span>
    </label>
  )

  return (
    <div className="space-y-3">
      <div className={compact ? "grid gap-1.5" : "grid gap-2 sm:grid-cols-2"}>
        {followRole && opt("ROLE", `Same as ${roleLabel || "role"}`, roleProgram ? `Currently: ${roleProgram}` : "Follow the role's programme")}
        {opt("PERMANENT", "Permanent", compact ? "Lifetime points; each tier's rewards once." : "Tiers from lifetime points. Each tier's rewards can be claimed once, when the tier is reached.")}
        {Object.entries(PERIOD_LABELS).map(([k, v]) => opt(k, `Repeating: ${v.label}`, compact ? `Highest tier's rewards after each ${v.every}.` : `Points count from zero every ${v.every}. When a ${v.every} ends, the customer gets the rewards of the highest tier reached in it, only that tier.`))}
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">Repeating periods follow the financial year: quarters Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar; halves Apr–Sep and Oct–Mar; years Apr–Mar. Turning one on starts counting with the current period.</p>
      {msg && <p className={`text-sm ${msg.ok ? "text-green-600" : "text-red-600"}`}>{msg.text}</p>}
      <button type="button" disabled={busy || choice === current} onClick={save} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save programme"}</button>
    </div>
  )
}

/** Rewards per tier: add, edit and delete. Calls the server and hands its answer to onSaved. */
export function TierRewardsEditor({ tiers, rewards, createUrl, onSaved, userId, roleLabel, periodic }: {
  tiers: Tier[]
  rewards: TierRewardView[]
  createUrl: string
  onSaved: (data: any) => void
  userId?: string
  roleLabel?: string | null
  periodic: boolean
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null)
  const [form, setForm] = useState(emptyMilestone)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const tierNames = tiers.map((t) => t.name)

  const call = async (url: string, method: string, body?: unknown) => {
    const res = await fetch(url, { method, headers: authHeaders(), body: body === undefined ? undefined : JSON.stringify(body) })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Something went wrong")
    return data
  }
  const open = (r?: TierRewardView, tierName = "") => {
    setError("")
    if (!r) { setForm({ ...emptyMilestone, tierName }); setEditing("new"); return }
    setForm({
      ...emptyMilestone, title: r.title || "", tierName: r.tierName, rewardType: r.rewardType, valueType: r.valueType || "PERCENTAGE",
      value: r.value != null ? String(r.value) : "", minOrderValue: r.minOrderValue != null ? String(r.minOrderValue) : "",
      productId: r.productId || "", productTitle: r.productTitle || "", variantId: r.variantId || "", productQty: String(r.productQty),
      validDays: String(r.validDays), isActive: r.isActive,
    })
    setEditing(r.id)
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setError("")
    try {
      const body = {
        tierName: form.tierName, title: form.title, rewardType: form.rewardType, valueType: form.valueType,
        value: form.value === "" ? null : Number(form.value), minOrderValue: form.minOrderValue === "" ? null : Number(form.minOrderValue),
        productId: form.productId || null, variantId: form.variantId || null, productQty: Number(form.productQty || 1),
        validDays: Number(form.validDays || 90), isActive: form.isActive,
      }
      onSaved(editing === "new" ? await call(createUrl, "POST", body) : await call(`/api/loyalty/admin/tier-rewards/${editing}`, "PUT", body))
      setEditing(null)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  const remove = async (r: TierRewardView) => {
    if (!window.confirm(`Delete this ${cap(r.tierName)} reward? Rewards already claimed from it stay with the customers.`)) return
    try { onSaved(await call(`/api/loyalty/admin/tier-rewards/${r.id}`, "DELETE")) } catch (e: any) { setError(e.message) }
  }

  const orphans = rewards.filter((r) => !tierNames.includes(r.tierName))
  return (
    <div className="space-y-3">
      {editing !== null && (
        <MilestoneForm form={form} setForm={setForm} onSubmit={submit} onCancel={() => setEditing(null)} busy={busy} error={error} isNew={editing === "new"} userId={userId} roleLabel={roleLabel ?? null} tierNames={tierNames} />
      )}
      {error && editing === null && <p className="text-sm text-red-600">{error}</p>}
      <ul className="divide-y divide-gray-100 dark:divide-gray-800 rounded-lg border border-gray-100 dark:border-gray-800">
        {[...tiers.map((t) => ({ name: t.name, points: t.points as number | null })), ...Array.from(new Set(orphans.map((o) => o.tierName))).map((n) => ({ name: n, points: null }))].map((t) => {
          const list = rewards.filter((r) => r.tierName === t.name)
          return (
            <li key={t.name} className="px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                  <Award size={14} className="inline mr-1 text-amber-500" />{cap(t.name)}
                  <span className="ml-1.5 text-xs font-normal text-gray-500">{t.points === null ? "not in the tiers any more (never given)" : `from ${t.points.toLocaleString()} points${periodic ? " in a period" : ""}`}</span>
                </p>
                {t.points !== null && editing === null && <button type="button" onClick={() => open(undefined, t.name)} className="text-xs font-medium text-primary-600 hover:underline flex items-center gap-1"><Plus size={12} /> Add reward</button>}
              </div>
              {list.length === 0 ? (
                <p className="text-xs text-gray-400 mt-1">No reward</p>
              ) : (
                <ul className="mt-1.5 space-y-1.5">
                  {list.map((r) => (
                    <li key={r.id} className="flex items-center gap-2 text-sm">
                      {r.rewardType === "WALLET" ? <Wallet size={14} className="text-green-600" /> : r.rewardType === "COUPON" ? <Ticket size={14} className="text-primary-600" /> : <Gift size={14} className="text-pink-600" />}
                      <span className="text-gray-700 dark:text-gray-300 flex-1">{r.reward}{r.title && <span className="text-gray-400"> · {r.title}</span>}{!r.isActive && <span className="ml-2 text-[10px] uppercase rounded bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 text-gray-500">Paused</span>}</span>
                      <button type="button" onClick={() => open(r)} className="p-1 text-gray-400 hover:text-primary-600" title="Edit"><Pencil size={13} /></button>
                      <button type="button" onClick={() => remove(r)} className="p-1 text-gray-400 hover:text-red-600" title="Delete"><Trash2 size={13} /></button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** User page → Loyalty: this user's programme (or their role's), tier rewards and what they earned per period. */
function TierSectionAdmin({ userId, program, onSaved }: { userId: string; program: Program; onSaved: (p: Program) => void }) {
  const t = program.tierRewards
  const [ownRewards, setOwnRewards] = useState(false)
  const call = async (url: string, method: string, body?: unknown) => {
    const res = await fetch(url, { method, headers: authHeaders(), body: body === undefined ? undefined : JSON.stringify(body) })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Something went wrong")
    return data
  }
  const progLabel = t.program === "PERIODIC" && t.period ? `Repeating ${PERIOD_LABELS[t.period]?.label.toLowerCase()}` : "Permanent"
  const editingOwn = t.rewardSource === "user" || ownRewards
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="admin-card-static p-5 space-y-3">
        <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Programme</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {progLabel}{t.programSource === "role" ? <> · from the {program.role?.label} role</> : t.programSource === "user" ? " · set for this user" : ""}.
        </p>
        {t.current && (
          <div className="rounded-lg bg-gray-50 dark:bg-gray-800/60 px-3 py-2 text-sm">
            <p className="text-xs text-gray-500">This {PERIOD_LABELS[t.period || ""]?.every} ({t.current.label})</p>
            <p className="font-semibold text-gray-900 dark:text-gray-100">{t.current.points.toLocaleString()} points · {cap(t.current.tier)}</p>
            <p className="text-xs text-gray-500">{t.current.nextTier ? `${t.current.pointsToNext.toLocaleString()} to ${cap(t.current.nextTier)}` : "Top tier reached"}</p>
          </div>
        )}
        <ProgramSettings
          followRole compact roleLabel={program.role?.label} roleProgram={t.programSource !== "user" ? progLabel : null}
          program={t.programSource === "user" ? t.program : null} period={t.programSource === "user" ? t.period : null}
          onSave={async (prog, period) => onSaved(await call(`/api/loyalty/admin/users/${userId}/program`, "PUT", { program: prog, period }))}
        />
      </div>

      <div className="admin-card-static p-5 space-y-4 lg:col-span-2">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Tier rewards</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {t.rewardSource === "user" ? "This user has their own tier rewards (the role's are not used for them)."
                : t.rewardSource === "role" ? <>From the <Link href={`/admin/roles/${program.role!.id}?tab=tiers`} className="text-primary-600 hover:underline">{program.role!.label} role</Link>.</>
                : "No tier rewards yet."}{" "}
              {t.program === "PERIODIC" ? "Only the highest tier reached in a period gives its rewards, after the period ends." : "Each tier's rewards can be claimed once, when the tier is reached."}
            </p>
          </div>
          {!editingOwn && <button type="button" onClick={() => setOwnRewards(true)} className="shrink-0 px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm hover:bg-gray-50 dark:hover:bg-gray-800/50">Give own tier rewards</button>}
        </div>
        {editingOwn ? (
          <TierRewardsEditor
            tiers={program.tiers}
            rewards={t.rewardSource === "user" ? t.rewards : []}
            createUrl={`/api/loyalty/admin/users/${userId}/tier-rewards`}
            onSaved={onSaved}
            userId={userId}
            roleLabel={program.role?.label}
            periodic={t.program === "PERIODIC"}
          />
        ) : t.rewards.length > 0 && (
          <ul className="space-y-1.5 text-sm">
            {t.rewards.map((r) => (
              <li key={r.id} className="flex items-center gap-2">
                <Award size={14} className="text-amber-500" /><span className="font-medium">{cap(r.tierName)}</span>
                <span className="text-gray-600 dark:text-gray-400 flex-1">{r.reward}</span>
                {t.program === "PERMANENT" && (r.claimed ? <span className="text-xs text-gray-500">Claimed</span> : r.claimable?.length ? <span className="text-xs text-green-600">Ready to claim</span> : <span className="text-xs text-gray-400">Not reached</span>)}
              </li>
            ))}
          </ul>
        )}
        {t.program === "PERIODIC" && t.periods.length > 0 && (
          <div>
            <h3 className="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">Finished periods</h3>
            <table className="w-full text-sm">
              <thead className="text-xs text-gray-500"><tr><th className="text-left py-1 font-medium">Period</th><th className="text-right py-1 font-medium">Points</th><th className="text-left py-1 pl-4 font-medium">Highest tier</th><th className="text-left py-1 font-medium">Reward</th></tr></thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {t.periods.map((p) => (
                  <tr key={p.key}>
                    <td className="py-1.5">{p.label}</td>
                    <td className="py-1.5 text-right">{p.points.toLocaleString()}</td>
                    <td className="py-1.5 pl-4">{p.tier ? cap(p.tier) : "—"}</td>
                    <td className="py-1.5 text-xs">{p.rewards.length === 0 ? <span className="text-gray-400">None</span> : p.rewards.map((r) => <span key={r.id} className="block">{r.reward} · {r.claimed ? <span className="text-gray-500">claimed</span> : <span className="text-green-600">ready to claim</span>}</span>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
