"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { ArrowLeft, Coins, Search, Trash2, Users, Award, Info } from "lucide-react"
import { formatPrice } from "@/lib/utils"
import { AdminStatusBadge } from "@/lib/adminStatusBadge"
import { ProgramSettings, TierRewardsEditor, PERIOD_LABELS, type TierRewardView } from "@/components/admin/UserLoyaltyTab"

type Tab = "users" | "points" | "tiers"
interface Tier { name: string; points: number }
interface RoleLoyalty {
  role: { id: string; name: string; label: string; color: string | null }
  rupeesPerPoint: number | null
  tiers: Tier[] | null
  defaultTiers: Tier[]
  userCount: number
  usersWithOwnTiers: number
  program: "PERMANENT" | "PERIODIC"
  period: string | null
  currentPeriod: { label: string } | null
  tierRewards: TierRewardView[]
}
interface RoleUser {
  id: string; name: string; email: string; phone: string | null; companyName: string | null; status: string; createdAt: string
  orders: number; spent: number; points: number; lifetimePoints: number; tier: string; ownTiers: boolean
}

const inputCls = "px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 w-full"
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const authHeaders = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` })

async function call(url: string, method = "GET", body?: unknown) {
  const res = await fetch(url, { method, headers: authHeaders(), body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Something went wrong")
  return data
}

/** Admin → Roles → one role: its users, how many rupees earn a point, and its default tier ladder. */
export default function RoleDetailPage() {
  const params = useParams()
  const roleId = String(params?.id || "")
  const [tab, setTab] = useState<Tab>("users")
  const [loyalty, setLoyalty] = useState<RoleLoyalty | null>(null)
  const [description, setDescription] = useState<string | null>(null)
  const [error, setError] = useState("")

  // Deep links such as ?tab=tiers (from a user's Loyalty tab).
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab")
    if (t === "users" || t === "points" || t === "tiers") setTab(t)
  }, [])

  const selectTab = (t: Tab) => {
    setTab(t)
    const url = new URL(window.location.href)
    url.searchParams.set("tab", t)
    window.history.replaceState(null, "", url.toString())
  }

  const load = useCallback(async () => {
    try {
      setLoyalty(await call(`/api/loyalty/admin/roles/${roleId}`))
      const role = await call(`/api/roles/${roleId}`).catch(() => null)
      setDescription(role?.description ?? null)
    } catch (e: any) { setError(e.message) }
  }, [roleId])

  useEffect(() => { if (roleId) load() }, [roleId, load])

  if (error) return <div className="admin-card-static p-8 text-center text-sm text-red-600">{error}</div>
  if (!loyalty) return <div className="admin-card-static p-8 text-center text-sm text-gray-500 dark:text-gray-400">Loading role…</div>

  const { role } = loyalty
  const tabBtn = (id: Tab, label: string, icon: React.ReactNode, badge?: string) => (
    <button
      key={id}
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => selectTab(id)}
      className={`flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition ${tab === id ? "border-primary-600 text-primary-700 dark:text-primary-400" : "border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"}`}
    >
      {icon}{label}
      {badge && <span className="ml-1 text-[10px] font-semibold rounded-full bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300 px-1.5 py-0.5">{badge}</span>}
    </button>
  )

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Link href="/admin/roles" className="inline-flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-600 dark:hover:text-primary-400">
          <ArrowLeft size={14} /> Back to roles
        </Link>
        <div className="admin-card-static">
          <div className="p-5 flex items-center gap-4">
            <span className="w-12 h-12 rounded-xl flex items-center justify-center text-white text-lg font-bold" style={{ backgroundColor: role.color || "#6366f1" }}>
              {role.label.charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-100">{role.label}</h1>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                <span className="font-mono">{role.name}</span> · {loyalty.userCount} {loyalty.userCount === 1 ? "user" : "users"}
                {description ? ` · ${description}` : ""}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-3 border-t border-gray-100 dark:border-gray-800 divide-x divide-gray-100 dark:divide-gray-800">
            <Figure label="Users" value={String(loyalty.userCount)} />
            <Figure label="Points rate" value={loyalty.rupeesPerPoint ? `1 pt / ${formatPrice(loyalty.rupeesPerPoint)}` : "Not set"} />
            <Figure label="Tier levels" value={(loyalty.tiers || loyalty.defaultTiers).map((t) => cap(t.name)).join(" → ")} small />
          </div>
          <div className="flex gap-1 px-3 border-t border-gray-100 dark:border-gray-800 overflow-x-auto" role="tablist">
            {tabBtn("users", "Users", <Users size={15} />, String(loyalty.userCount))}
            {tabBtn("points", "Points earning", <Coins size={15} />)}
            {tabBtn("tiers", "Tier levels", <Award size={15} />)}
          </div>
        </div>
      </div>

      {tab === "users" && <UsersTab roleId={roleId} />}
      {tab === "points" && <PointsTab loyalty={loyalty} onSaved={setLoyalty} />}
      {tab === "tiers" && <TiersTab loyalty={loyalty} onSaved={setLoyalty} />}
    </div>
  )
}

function Figure({ label, value, small }: { label: string; value: string; small?: boolean }) {
  return (
    <div className="px-5 py-3 min-w-0">
      <p className="text-[11px] font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">{label}</p>
      <p className={`mt-0.5 font-semibold text-gray-900 dark:text-gray-100 truncate ${small ? "text-sm" : "text-lg"}`}>{value}</p>
    </div>
  )
}

// ── Users ──

function UsersTab({ roleId }: { roleId: string }) {
  const [users, setUsers] = useState<RoleUser[] | null>(null)
  const [error, setError] = useState("")
  const [q, setQ] = useState("")

  useEffect(() => {
    call(`/api/roles/${roleId}/users`).then((d) => setUsers(d.users || [])).catch((e) => setError(e.message))
  }, [roleId])

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (users || []).filter((u) => !t || [u.name, u.email, u.phone, u.companyName].some((x) => x?.toLowerCase().includes(t)))
  }, [users, q])

  if (error) return <div className="admin-card-static p-8 text-center text-sm text-red-600">{error}</div>

  return (
    <div className="admin-card-static overflow-hidden">
      <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 dark:border-gray-800">
        <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Users in this role</h2>
        <div className="relative w-full sm:w-72">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, phone, company…" className={`${inputCls} pl-8`} />
        </div>
      </div>
      {users === null ? (
        <p className="p-8 text-center text-sm text-gray-500">Loading users…</p>
      ) : shown.length === 0 ? (
        <p className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">{users.length ? "No users match your search." : "No users have this role yet."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 dark:bg-gray-800/50 text-left text-xs text-gray-500 dark:text-gray-400">
              <tr>
                <th className="px-5 py-2.5 font-medium">User</th>
                <th className="px-5 py-2.5 font-medium">Company</th>
                <th className="px-5 py-2.5 font-medium">Status</th>
                <th className="px-5 py-2.5 font-medium text-right">Orders</th>
                <th className="px-5 py-2.5 font-medium text-right">Spent</th>
                <th className="px-5 py-2.5 font-medium text-right">Points</th>
                <th className="px-5 py-2.5 font-medium">Tier</th>
                <th className="px-5 py-2.5 font-medium">Joined</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {shown.map((u) => (
                <tr key={u.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
                  <td className="px-5 py-2.5">
                    <Link href={`/admin/users/${u.id}`} className="font-medium text-gray-900 dark:text-gray-100 hover:text-primary-600">{u.name || u.email}</Link>
                    <span className="block text-xs text-gray-500">{u.email}{u.phone ? ` · ${u.phone}` : ""}</span>
                  </td>
                  <td className="px-5 py-2.5 text-gray-600 dark:text-gray-300">{u.companyName || "—"}</td>
                  <td className="px-5 py-2.5">
                    <AdminStatusBadge status={u.status} variant={u.status === "ACTIVE" ? "success" : u.status === "SUSPENDED" || u.status === "BANNED" ? "danger" : "warning"} label={cap(u.status.toLowerCase().replace(/_/g, " "))} />
                  </td>
                  <td className="px-5 py-2.5 text-right tabular-nums">{u.orders}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums">{formatPrice(u.spent)}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums">
                    {u.points.toLocaleString()}
                    {u.lifetimePoints !== u.points && <span className="block text-xs text-gray-400">{u.lifetimePoints.toLocaleString()} lifetime</span>}
                  </td>
                  <td className="px-5 py-2.5">
                    <span className="font-medium text-gray-800 dark:text-gray-200">{cap(u.tier)}</span>
                    {u.ownTiers && <span className="ml-1.5 text-[10px] uppercase rounded bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 px-1.5 py-0.5" title="This user has their own tier levels">Own tiers</span>}
                  </td>
                  <td className="px-5 py-2.5 text-gray-500 whitespace-nowrap">{new Date(u.createdAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── Points earning ──

function PointsTab({ loyalty, onSaved }: { loyalty: RoleLoyalty; onSaved: (l: RoleLoyalty) => void }) {
  const [rate, setRate] = useState(loyalty.rupeesPerPoint != null ? String(loyalty.rupeesPerPoint) : "")
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const r = Number(rate)
  const valid = rate.trim() !== "" && Number.isFinite(r) && r > 0

  const save = async (value: number | null) => {
    setBusy(true); setMsg(null)
    try {
      const l = await call(`/api/loyalty/admin/roles/${loyalty.role.id}`, "PUT", { rupeesPerPoint: value })
      onSaved(l)
      setRate(l.rupeesPerPoint != null ? String(l.rupeesPerPoint) : "")
      setMsg({ ok: true, text: value == null ? "Points per rupee turned off for this role" : "Saved" })
    } catch (e: any) { setMsg({ ok: false, text: e.message }) } finally { setBusy(false) }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="admin-card-static p-5 space-y-4 lg:col-span-2">
        <div>
          <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Rupees to points</h2>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            How much a {loyalty.role.label} user spends to earn 1 point. It applies to every user in this role and can&apos;t be changed for a single user.
          </p>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); if (valid) save(r) }} className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">Spend (₹) for 1 point</label>
            <div className="flex items-center gap-2">
              <span className="text-sm text-gray-500">₹</span>
              <input type="number" min={0.01} step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="e.g. 100" className={`${inputCls} !w-40`} />
              <span className="text-sm text-gray-500">= 1 point</span>
            </div>
          </div>
          <button type="submit" disabled={busy || !valid} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save rate"}</button>
          {loyalty.rupeesPerPoint != null && (
            <button type="button" disabled={busy} onClick={() => save(null)} className="px-4 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm hover:bg-gray-50 dark:hover:bg-gray-800/50 disabled:opacity-50">Turn off</button>
          )}
        </form>
        {msg && <p className={`text-sm ${msg.ok ? "text-green-600" : "text-red-600"}`}>{msg.text}</p>}

        {valid && (
          <div className="rounded-lg bg-gray-50 dark:bg-gray-800/60 p-4">
            <p className="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2">What orders earn at this rate</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[5000, 25000, 100000, 500000].map((amt) => (
                <div key={amt} className="rounded-lg bg-white dark:bg-gray-800 border border-gray-100 dark:border-gray-700 px-3 py-2">
                  <p className="text-xs text-gray-500">{formatPrice(amt)} order</p>
                  <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{Math.floor(amt / r).toLocaleString()} points</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="admin-card-static p-5 space-y-3 text-sm text-gray-600 dark:text-gray-300">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-gray-100"><Info size={15} /> How it works</h3>
        <ul className="space-y-2 list-disc pl-4 text-xs">
          <li>Points are added when an order is marked <b>Delivered</b>, on the order total, rounded down. An order earns once.</li>
          <li>If the order is later refunded, its points are taken back.</li>
          <li>Leave it off and this role earns no points per rupee. Bonus points from <Link href="/admin/rules" className="text-primary-600 hover:underline">loyalty rules</Link> are still added on top.</li>
          <li>Points count towards the tier levels and the milestones you set on each user.</li>
        </ul>
      </div>
    </div>
  )
}

// ── Tier levels ──

function TiersTab({ loyalty, onSaved }: { loyalty: RoleLoyalty; onSaved: (l: RoleLoyalty) => void }) {
  const start = (loyalty.tiers || loyalty.defaultTiers).map((t) => ({ name: t.name, points: String(t.points) }))
  const [tiers, setTiers] = useState(start)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const following = loyalty.userCount - loyalty.usersWithOwnTiers

  const save = async (reset = false) => {
    setBusy(true); setMsg(null)
    try {
      const body = reset ? { tiers: null } : { tiers: tiers.filter((t) => t.name.trim()).map((t) => ({ name: t.name.trim(), points: Number(t.points) })) }
      const l: RoleLoyalty = await call(`/api/loyalty/admin/roles/${loyalty.role.id}`, "PUT", body)
      onSaved(l)
      setTiers((l.tiers || l.defaultTiers).map((t) => ({ name: t.name, points: String(t.points) })))
      setMsg({ ok: true, text: reset ? "Back to the built-in tiers" : "Tier levels saved" })
    } catch (e: any) { setMsg({ ok: false, text: e.message }) } finally { setBusy(false) }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="admin-card-static p-5 space-y-4 lg:col-span-2">
        <div>
          <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Tier levels for {loyalty.role.label} users</h2>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            Lifetime points needed for each tier. Every {loyalty.role.label} user starts with these;
            you can give a single user different levels from their user page → Loyalty.
            {loyalty.tiers ? "" : " This role uses the built-in levels until you save your own."}
          </p>
        </div>
        <div className="space-y-2 max-w-md">
          <div className="grid grid-cols-[1fr_8rem_auto] gap-2 text-xs font-medium text-gray-500 dark:text-gray-400"><span>Tier</span><span>From points</span><span className="w-7" /></div>
          {tiers.map((t, i) => (
            <div key={i} className="grid grid-cols-[1fr_8rem_auto] gap-2 items-center">
              <input value={t.name} onChange={(e) => setTiers((p) => p.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={inputCls} placeholder="e.g. silver" />
              <input type="number" min={0} value={t.points} onChange={(e) => setTiers((p) => p.map((x, j) => (j === i ? { ...x, points: e.target.value } : x)))} className={inputCls} />
              <button type="button" onClick={() => setTiers((p) => p.filter((_, j) => j !== i))} className="p-1.5 text-gray-400 hover:text-red-600" title="Remove tier"><Trash2 size={15} /></button>
            </div>
          ))}
          <button type="button" onClick={() => setTiers((p) => [...p, { name: "", points: "" }])} className="text-xs font-medium text-primary-600 hover:underline">+ Add tier</button>
        </div>
        {msg && <p className={`text-sm ${msg.ok ? "text-green-600" : "text-red-600"}`}>{msg.text}</p>}
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => save()} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save tier levels"}</button>
          {loyalty.tiers && <button type="button" disabled={busy} onClick={() => save(true)} className="px-4 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm hover:bg-gray-50 dark:hover:bg-gray-800/50 disabled:opacity-50">Use built-in levels</button>}
        </div>
      </div>

      <div className="admin-card-static p-5 space-y-3 text-sm">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Who uses these levels</h3>
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg bg-gray-50 dark:bg-gray-800/60 px-3 py-2">
            <p className="text-xs text-gray-500">Following the role</p>
            <p className="text-lg font-semibold text-gray-900 dark:text-gray-100">{following}</p>
          </div>
          <div className="rounded-lg bg-gray-50 dark:bg-gray-800/60 px-3 py-2">
            <p className="text-xs text-gray-500">Own levels</p>
            <p className="text-lg font-semibold text-gray-900 dark:text-gray-100">{loyalty.usersWithOwnTiers}</p>
          </div>
        </div>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Saving updates the tier of every user following the role straight away. Users with their own levels keep them;
          on their Loyalty tab you can switch them back to the role&apos;s levels.
        </p>
      </div>

      <div className="admin-card-static p-5 space-y-4 lg:col-span-3">
        <div>
          <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Loyalty programme for {loyalty.role.label} users</h2>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {loyalty.program === "PERIODIC" && loyalty.period
              ? <>Repeating every {PERIOD_LABELS[loyalty.period]?.every}{loyalty.currentPeriod ? <> · current period {loyalty.currentPeriod.label}</> : null}. Points count from zero each period; the tiers above are reached with the points of that period.</>
              : <>Permanent: tiers are reached with lifetime points.</>}{" "}
            A single user can be given a different programme on their Loyalty tab.
          </p>
        </div>
        <ProgramSettings
          program={loyalty.program}
          period={loyalty.period}
          onSave={async (program, period) => onSaved(await call(`/api/loyalty/admin/roles/${loyalty.role.id}/program`, "PUT", { program, period }))}
        />
      </div>

      <div className="admin-card-static p-5 space-y-4 lg:col-span-3">
        <div>
          <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Tier rewards</h2>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {loyalty.program === "PERIODIC"
              ? <>At the end of each {PERIOD_LABELS[loyalty.period || ""]?.every || "period"}, a {loyalty.role.label} user can claim the rewards of the <b>highest tier they reached in it</b>, and no other tier&apos;s. They claim them from Loyalty in their account.</>
              : <>A {loyalty.role.label} user can claim each tier&apos;s rewards once, as soon as they reach that tier (reaching gold directly also unlocks silver&apos;s).</>}{" "}
            A user given their own tier rewards gets those instead.
          </p>
        </div>
        <TierRewardsEditor
          tiers={loyalty.tiers || loyalty.defaultTiers}
          rewards={loyalty.tierRewards}
          createUrl={`/api/loyalty/admin/roles/${loyalty.role.id}/tier-rewards`}
          onSaved={onSaved}
          roleLabel={loyalty.role.label}
          periodic={loyalty.program === "PERIODIC"}
        />
      </div>
    </div>
  )
}
