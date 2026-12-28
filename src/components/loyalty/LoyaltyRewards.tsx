"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Gift, Ticket, Wallet, Package, Check, Copy, Repeat, ShoppingCart, Lock, Award } from "lucide-react"
import { getCartSessionId } from "@/lib/utils"

interface Milestone {
  id: string; title: string | null; points: number; repeat: boolean; rewardType: string; reward: string
  product: { id: string; handle: string; title: string; thumbnail: string | null } | null
  reachedCount: number; claimedCount: number; claimable: number; nextAt: number | null; pointsToNext: number
  variantChoices: { id: string; label: string }[]
}
interface FreeReward {
  productId: string; variantId: string | null; quantity: number; title: string; handle: string | null; thumbnail: string | null
  state: "in_cart" | "available" | "used"; orderId: string | null; orderNumber: string | null; usedAt: string | null
  variantChoices: { id: string; label: string }[]
}
interface Claim {
  id: string; summary: string; createdAt: string; walletAmount: number | null
  coupon: { code: string; endDate: string; used: boolean; expired: boolean } | null
  product: { id: string; variantId: string | null; qty: number; hasVariants: boolean; handle: string; title: string } | null
  free: FreeReward | null
}
export interface LoyaltyProgram {
  points: number; lifetimePoints: number; walletBalance: number; tier: string
  tiers: { name: string; points: number }[]; nextTier: string | null; pointsToNextTier: number; tierPercent: number
  milestones: Milestone[]; claims: Claim[]
  tierRewards?: TierSection
}
interface TierReward {
  id: string; tierName: string; title: string | null; rewardType: string; reward: string; isActive: boolean
  reached: boolean; claimed: boolean; inLadder: boolean; claimable: { periodKey: string; label: string | null }[]
  variantChoices: { id: string; label: string }[]
}
interface TierSection {
  program: "PERMANENT" | "PERIODIC"; period: string | null
  rewards: TierReward[]
  current: { label: string; end: string; points: number; tier: string; nextTier: string | null; pointsToNext: number; percent: number } | null
  periods: { key: string; label: string; points: number; tier: string | null; rewards: { id: string; reward: string; claimed: boolean }[] }[]
}
const EVERY: Record<string, string> = { MONTHLY: "month", QUARTERLY: "quarter", HALF_YEARLY: "half-year", YEARLY: "year" }

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const icon = (t: string) => (t === "WALLET" ? <Wallet size={18} /> : t === "COUPON" ? <Ticket size={18} /> : t === "FREE_PRODUCT" ? <Gift size={18} /> : <Package size={18} />)
// Note: "Product at a special discount" rewards are no longer offered; ones already claimed keep their coupon.

/**
 * Account → Loyalty: the user's tier ladder and progress, their milestones (claim a reward once it is
 * reached) and the rewards they have claimed, with coupon codes to use at checkout.
 */
export default function LoyaltyRewards({ onChange }: { onChange?: () => void }) {
  const [program, setProgram] = useState<LoyaltyProgram | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  // Variant picked for a free product (by milestone id when claiming, by claim id when adding again).
  const [variantPick, setVariantPick] = useState<Record<string, string>>({})

  const token = () => localStorage.getItem("token")

  const load = useCallback(async () => {
    const t = token()
    if (!t) return
    const res = await fetch("/api/loyalty/me/program", { headers: { Authorization: `Bearer ${t}` } })
    if (res.ok) setProgram(await res.json())
  }, [])

  useEffect(() => { load() }, [load])

  const claim = async (m: Milestone) => {
    if (m.variantChoices.length && !variantPick[m.id]) { setMsg({ ok: false, text: "Choose which variant you want first." }); return }
    setBusy(m.id); setMsg(null)
    try {
      const res = await fetch(`/api/loyalty/me/milestones/${m.id}/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` },
        body: JSON.stringify(variantPick[m.id] ? { variantId: variantPick[m.id] } : {}),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || "Could not claim the reward")
      setProgram(data)
      const c = data.claims?.[0]
      if (m.rewardType === "FREE_PRODUCT") {
        if (data.addedToCart) window.dispatchEvent(new Event("cart-updated"))
        setMsg({ ok: data.addedToCart !== false, text: data.notice || "Reward claimed." })
      } else {
        setMsg({ ok: true, text: c?.coupon ? `Reward claimed! Your coupon code is ${c.coupon.code}. It works once, only on your account.` : "Reward claimed! The money is in your wallet: use all or part of it at checkout." })
      }
      onChange?.()
    } catch (e: any) {
      setMsg({ ok: false, text: e.message })
    } finally { setBusy(null) }
  }

  const claimTier = async (r: TierReward, periodKey: string) => {
    const key = `${r.id}|${periodKey}`
    if (r.variantChoices.length && !variantPick[key]) { setMsg({ ok: false, text: "Choose which variant you want first." }); return }
    setBusy(key); setMsg(null)
    try {
      const res = await fetch(`/api/loyalty/me/tier-rewards/${r.id}/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ periodKey, ...(variantPick[key] ? { variantId: variantPick[key] } : {}) }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || "Could not claim the reward")
      setProgram(data)
      const c = data.claims?.[0]
      if (r.rewardType === "FREE_PRODUCT") {
        if (data.addedToCart) window.dispatchEvent(new Event("cart-updated"))
        setMsg({ ok: data.addedToCart !== false, text: data.notice || "Reward claimed." })
      } else {
        setMsg({ ok: true, text: c?.coupon ? `Reward claimed! Your coupon code is ${c.coupon.code}. It works once, only on your account.` : "Reward claimed! The money is in your wallet: use all or part of it at checkout." })
      }
      onChange?.()
    } catch (e: any) {
      setMsg({ ok: false, text: e.message })
    } finally { setBusy(null) }
  }

  /** Puts a claimed free product (back) into the cart for ₹0. */
  const addFreeToCart = async (c: Claim) => {
    if (!c.free) return
    const variantId = variantPick[c.id] || c.free.variantId
    if (c.free.variantChoices.length && !variantId) { setMsg({ ok: false, text: "Choose which variant you want first." }); return }
    setBusy(c.id); setMsg(null)
    try {
      const res = await fetch(`/api/loyalty/me/claims/${c.id}/cart`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` },
        body: JSON.stringify(variantId ? { variantId } : {}),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || "Could not add the reward to your cart")
      setProgram(data)
      window.dispatchEvent(new Event("cart-updated"))
      setMsg({ ok: true, text: `${c.free.title} is in your cart for free.` })
    } catch (e: any) {
      setMsg({ ok: false, text: e.message })
    } finally { setBusy(null) }
  }

  const addToCart = async (c: Claim) => {
    if (!c.product) return
    setBusy(c.id); setMsg(null)
    try {
      const res = await fetch("/api/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-id": getCartSessionId(), Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ productId: c.product.id, quantity: c.product.qty, ...(c.product.variantId ? { variantId: c.product.variantId } : {}) }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || "Could not add the product to your cart")
      window.dispatchEvent(new Event("cart-updated"))
      setMsg({ ok: true, text: `Added to your cart. Enter code ${c.coupon?.code} at checkout to get the reward.` })
    } catch (e: any) {
      setMsg({ ok: false, text: e.message })
    } finally { setBusy(null) }
  }

  const copy = (code: string) => {
    navigator.clipboard.writeText(code)
    setCopied(code)
    setTimeout(() => setCopied(null), 2000)
  }

  if (!program) return null
  const usable = program.claims.filter((c) => c.coupon && !c.coupon.used && !c.coupon.expired)

  return (
    <div className="space-y-8 mb-8">
      {/* Tier ladder */}
      <div className="card-base-static p-6">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xl font-semibold">Your tier: <span className="text-primary-600">{cap(program.tier)}</span></h2>
          <span className="text-sm text-gray-500">{program.lifetimePoints.toLocaleString()} lifetime points</span>
        </div>
        <div className="w-full bg-gray-200 rounded-full h-3">
          <div className="bg-primary-600 h-3 rounded-full transition-all" style={{ width: `${program.tierPercent}%` }} />
        </div>
        <p className="text-xs text-gray-500 mt-2">
          {program.nextTier ? `Earn ${program.pointsToNextTier.toLocaleString()} more lifetime points to reach ${cap(program.nextTier)}.` : "You are at the top tier."}
        </p>
        <div className="flex flex-wrap gap-2 mt-4">
          {program.tiers.map((t) => {
            const reached = program.lifetimePoints >= t.points
            return (
              <span key={t.name} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${t.name === program.tier ? "bg-primary-600 text-white" : reached ? "bg-primary-50 text-primary-700" : "bg-gray-100 text-gray-500"}`}>
                {reached ? <Check size={12} /> : <Lock size={12} />} {cap(t.name)} · {t.points.toLocaleString()}
              </span>
            )
          })}
        </div>
      </div>

      {msg && <div className={`p-3 rounded-lg text-sm border ${msg.ok ? "bg-green-50 text-green-700 border-green-200" : "bg-red-50 text-red-700 border-red-200"}`}>{msg.text}</div>}

      {/* Milestones */}
      {program.milestones.length > 0 && (
        <div className="card-base-static p-6">
          <div className="flex items-center gap-2 mb-4">
            <Gift size={20} className="text-primary-600" />
            <h2 className="text-xl font-semibold">Milestone rewards</h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {program.milestones.map((m) => {
              const pct = m.nextAt ? Math.min(100, Math.round(((m.nextAt - m.pointsToNext) / m.nextAt) * 100)) : 100
              return (
                <div key={m.id} className={`rounded-xl border p-4 ${m.claimable > 0 ? "border-primary-300 bg-primary-50/40" : "border-gray-100"}`}>
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 shrink-0 rounded-xl bg-primary-50 text-primary-600 flex items-center justify-center">{icon(m.rewardType)}</div>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-gray-900">{m.reward}</p>
                      <p className="text-xs text-gray-500 mt-0.5 flex items-center gap-1">
                        {m.repeat ? <><Repeat size={11} /> Every {m.points.toLocaleString()} points</> : `At ${m.points.toLocaleString()} points`}
                        {m.title && <> · {m.title}</>}
                      </p>
                    </div>
                  </div>
                  {m.claimable > 0 ? (
                    <div className="mt-3 space-y-2">
                      {m.variantChoices.length > 0 && (
                        <select value={variantPick[m.id] || ""} onChange={(e) => setVariantPick((p) => ({ ...p, [m.id]: e.target.value }))} className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white">
                          <option value="">Choose a variant…</option>
                          {m.variantChoices.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                        </select>
                      )}
                      <button onClick={() => claim(m)} disabled={busy === m.id} className="w-full py-2 bg-primary-600 text-white rounded-lg text-sm font-semibold hover:bg-primary-700 disabled:opacity-50">
                        {busy === m.id ? "Claiming…" : m.rewardType === "FREE_PRODUCT" ? "Claim & add to cart" : m.claimable > 1 ? `Claim reward (${m.claimable} ready)` : "Claim reward"}
                      </button>
                    </div>
                  ) : m.nextAt != null ? (
                    <div className="mt-3">
                      <div className="w-full bg-gray-200 rounded-full h-1.5"><div className="bg-primary-500 h-1.5 rounded-full" style={{ width: `${pct}%` }} /></div>
                      <p className="text-xs text-gray-500 mt-1">{m.pointsToNext.toLocaleString()} more points to unlock</p>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs font-medium text-green-600 flex items-center gap-1"><Check size={12} /> Claimed</p>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Tier rewards */}
      {program.tierRewards && program.tierRewards.rewards.some((r) => r.isActive || r.claimed || r.claimable.length) && (() => {
        const t = program.tierRewards!
        const periodic = t.program === "PERIODIC"
        const every = EVERY[t.period || ""] || "period"
        const byTier = program.tiers.map((tier) => ({ tier, list: t.rewards.filter((r) => r.tierName === tier.name && (r.isActive || r.claimed || r.claimable.length)) })).filter((x) => x.list.length)
        const ready = t.rewards.flatMap((r) => r.claimable.map((c) => ({ r, c })))
        return (
          <div className="card-base-static p-6">
            <div className="flex items-center gap-2 mb-1">
              <Award size={20} className="text-amber-500" />
              <h2 className="text-xl font-semibold">Tier rewards</h2>
            </div>
            <p className="text-sm text-gray-500 mb-4">
              {periodic
                ? `Your points start from zero every ${every}. When a ${every} ends, you get the rewards of the highest tier you reached in it.`
                : "Reach a tier to unlock its rewards. Each tier's rewards can be claimed once."}
            </p>

            {periodic && t.current && (
              <div className="rounded-xl border border-gray-100 p-4 mb-4">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <p className="text-sm font-semibold text-gray-900">This {every}: {t.current.label}</p>
                  <span className="text-xs text-gray-500">reward claimable from {new Date(t.current.end).toLocaleDateString()}</span>
                </div>
                <p className="text-sm text-gray-700">{t.current.points.toLocaleString()} points · tier <span className="font-semibold text-primary-600">{cap(t.current.tier)}</span></p>
                <div className="w-full bg-gray-200 rounded-full h-2 mt-2"><div className="bg-primary-600 h-2 rounded-full" style={{ width: `${t.current.percent}%` }} /></div>
                <p className="text-xs text-gray-500 mt-1">{t.current.nextTier ? `${t.current.pointsToNext.toLocaleString()} more points this ${every} to reach ${cap(t.current.nextTier)}.` : `Top tier reached for this ${every}.`}</p>
              </div>
            )}

            {ready.length > 0 && (
              <div className="space-y-2 mb-4">
                {ready.map(({ r, c }) => {
                  const key = `${r.id}|${c.periodKey}`
                  return (
                    <div key={key} className="rounded-xl border border-primary-300 bg-primary-50/40 p-3 flex flex-col sm:flex-row sm:items-center gap-3">
                      <div className="w-10 h-10 shrink-0 rounded-xl bg-primary-50 text-primary-600 flex items-center justify-center">{icon(r.rewardType)}</div>
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-gray-900">{r.reward}</p>
                        <p className="text-xs text-gray-500">{cap(r.tierName)} reward{c.label ? ` for ${c.label}` : ""}{r.title ? ` · ${r.title}` : ""}</p>
                      </div>
                      {r.variantChoices.length > 0 && (
                        <select value={variantPick[key] || ""} onChange={(e) => setVariantPick((p) => ({ ...p, [key]: e.target.value }))} className="px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white">
                          <option value="">Choose a variant…</option>
                          {r.variantChoices.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                        </select>
                      )}
                      <button onClick={() => claimTier(r, c.periodKey)} disabled={busy === key} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-semibold hover:bg-primary-700 disabled:opacity-50">
                        {busy === key ? "Claiming…" : r.rewardType === "FREE_PRODUCT" ? "Claim & add to cart" : "Claim reward"}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              {byTier.map(({ tier, list }) => {
                const reached = !periodic && program.lifetimePoints >= tier.points
                return (
                  <div key={tier.name} className="rounded-xl border border-gray-100 p-4">
                    <p className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
                      {periodic ? <Award size={14} className="text-amber-500" /> : reached ? <Check size={14} className="text-green-600" /> : <Lock size={14} className="text-gray-400" />}
                      {cap(tier.name)} <span className="text-xs font-normal text-gray-500">· {tier.points.toLocaleString()} points{periodic ? ` in a ${every}` : ""}</span>
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {list.map((r) => (
                        <li key={r.id} className="flex items-center gap-2 text-sm text-gray-700">
                          <span className="text-primary-600">{icon(r.rewardType)}</span>
                          <span className="flex-1">{r.reward}</span>
                          {!periodic && (r.claimed ? <span className="text-xs text-green-600 flex items-center gap-1"><Check size={12} /> Claimed</span> : r.claimable.length ? <span className="text-xs text-primary-600 font-medium">Ready</span> : null)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              })}
            </div>

            {periodic && t.periods.length > 0 && (
              <div className="mt-5">
                <h3 className="text-sm font-semibold text-gray-900 mb-2">Past {every}s</h3>
                <ul className="divide-y divide-gray-100 text-sm">
                  {t.periods.map((p) => (
                    <li key={p.key} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-medium text-gray-900 w-32">{p.label}</span>
                      <span className="text-gray-500">{p.points.toLocaleString()} points · {p.tier ? cap(p.tier) : "no tier"}</span>
                      <span className="ml-auto text-xs">
                        {p.rewards.length === 0 ? <span className="text-gray-400">No reward</span>
                          : p.rewards.every((r) => r.claimed) ? <span className="text-green-600 flex items-center gap-1"><Check size={12} /> Claimed</span>
                          : <span className="text-primary-600 font-medium">Reward ready above</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )
      })()}

      {/* Claimed rewards */}
      {program.claims.length > 0 && (
        <div className="card-base-static p-6">
          <div className="flex items-center gap-2 mb-1">
            <Ticket size={20} className="text-primary-600" />
            <h2 className="text-xl font-semibold">My rewards</h2>
          </div>
          <p className="text-sm text-gray-500 mb-4">
            {usable.length ? "Enter a coupon code at checkout. Each code works once, only on your account. " : "Rewards you have claimed. "}
            {program.claims.some((c) => c.free) && "A free product goes into your cart for ₹0; once you place an order with it, it's used up."}
          </p>
          <ul className="divide-y divide-gray-100">
            {program.claims.map((c) => {
              const state = c.free ? `free_${c.free.state}` : c.walletAmount != null ? "wallet" : c.coupon?.used ? "used" : c.coupon?.expired ? "expired" : "ready"
              return (
                <li key={c.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-gray-900">{c.summary}</p>
                    <p className="text-xs text-gray-500">
                      Claimed {new Date(c.createdAt).toLocaleDateString()}
                      {state === "ready" && c.coupon && <> · valid till {new Date(c.coupon.endDate).toLocaleDateString()}</>}
                      {state === "wallet" && " · added to your wallet"}
                      {state === "used" && " · used"}
                      {state === "expired" && " · expired"}
                      {state === "free_in_cart" && " · in your cart for ₹0"}
                      {state === "free_available" && " · not in your cart"}
                      {state === "free_used" && <> · used in order {c.free?.orderId ? <Link href={`/orders/${c.free.orderId}`} className="text-primary-600 hover:underline">#{c.free.orderNumber}</Link> : null}</>}
                    </p>
                  </div>
                  {c.free && c.free.state === "in_cart" && (
                    <Link href="/cart" className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-primary-200 text-primary-700 rounded-lg text-sm hover:bg-primary-50">
                      <ShoppingCart size={14} /> View cart
                    </Link>
                  )}
                  {c.free && c.free.state === "available" && (
                    <div className="flex items-center gap-2">
                      {c.free.variantChoices.length > 0 && (
                        <select value={variantPick[c.id] || c.free.variantId || ""} onChange={(e) => setVariantPick((p) => ({ ...p, [c.id]: e.target.value }))} className="px-2 py-1.5 border border-gray-200 rounded-lg text-sm bg-white">
                          <option value="">Variant…</option>
                          {c.free.variantChoices.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                        </select>
                      )}
                      <button onClick={() => addFreeToCart(c)} disabled={busy === c.id} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50">
                        <ShoppingCart size={14} /> {busy === c.id ? "Adding…" : "Add to cart"}
                      </button>
                    </div>
                  )}
                  {c.coupon && state === "ready" && (
                    <div className="flex items-center gap-2">
                      <button onClick={() => copy(c.coupon!.code)} className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-dashed border-primary-300 rounded-lg font-mono text-sm text-primary-700 hover:bg-primary-50">
                        {c.coupon.code} {copied === c.coupon.code ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                      {c.product && (c.product.variantId || !c.product.hasVariants ? (
                        <button onClick={() => addToCart(c)} disabled={busy === c.id} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50">
                          <ShoppingCart size={14} /> Add to cart
                        </button>
                      ) : (
                        <Link href={`/products/${c.product.handle}`} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700">
                          <ShoppingCart size={14} /> Choose & add
                        </Link>
                      ))}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}
