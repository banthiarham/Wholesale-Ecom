"use client"

import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ChevronDown, ChevronRight, Percent, Search, AlertTriangle, Info } from "lucide-react"
import { formatPrice } from "@/lib/utils"

interface Inherited { marginPercent: number; categoryId: string; categoryName: string }
interface RoleLite { id: string; name: string; label: string; color: string | null }
interface ProductRow {
  id: string; title: string; sku: string | null; thumbnail: string | null; status: string; hasVariants: boolean
  categoryId: string | null; categoryName: string | null
  costPrice: number | null; price: number; margin: number | null; followsMargin: Inherited | null
  variants: { id: string; sku: string; label: string; isActive: boolean; price: number; costPrice: number | null; ownCost: boolean; margin: number | null }[]
  roles: { roleId: string; price: number | null; margin: number | null; followsMargin: Inherited | null }[]
}
interface View {
  category: { id: string; name: string }
  roles: RoleLite[]
  margins: { base: { own: number | null; inherited: Inherited | null }; roles: { roleId: string; own: number | null; inherited: Inherited | null }[] }
  products: ProductRow[]
  missingCost: number
}

const pct = (n: number | null) => (n == null ? "—" : `${Number(n.toFixed(2))}%`)
const marginCls = (m: number | null) => (m == null ? "text-gray-400" : m < 0 ? "text-red-600" : m < 5 ? "text-amber-600" : "text-green-700 dark:text-green-400")

/**
 * Admin → Categories → a category: set the margin % (markup over cost price) for the normal selling
 * price and per role, and see every product under the category with its cost, price and margin.
 */
export default function CategoryMarginPanel({ categoryId, onOpenCategory }: { categoryId: string; onOpenCategory: (id: string) => void }) {
  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState("")
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState<string>("")
  const [q, setQ] = useState("")
  const [onlyHere, setOnlyHere] = useState(false)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [showRoles, setShowRoles] = useState(true)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/categories/admin/${categoryId}/margins`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || "Could not load the category")
      setView(data)
      const next: Record<string, string> = { base: data.margins.base.own != null ? String(data.margins.base.own) : "" }
      for (const r of data.margins.roles) next[r.roleId] = r.own != null ? String(r.own) : ""
      setInputs(next)
    } catch (e: any) { setError(e.message) }
  }, [categoryId])

  useEffect(() => { load() }, [load])

  const roles = useMemo(() => (view?.roles || []).filter((r) => r.name !== "ADMIN"), [view])
  const roleName = (id: string) => roles.find((r) => r.id === id)?.label || roles.find((r) => r.id === id)?.name || "Role"

  /** Rows whose value differs from what is saved: these are what Apply sends. */
  const changes = useMemo(() => {
    if (!view) return []
    const out: { key: string; value: number | null }[] = []
    const cmp = (key: string, own: number | null) => {
      const raw = (inputs[key] ?? "").trim()
      const value = raw === "" ? null : Number(raw)
      if (value !== own && !(value === null && own === null)) out.push({ key, value })
    }
    cmp("base", view.margins.base.own)
    for (const r of view.margins.roles) if (roles.some((x) => x.id === r.roleId)) cmp(r.roleId, r.own)
    return out
  }, [inputs, view, roles])

  const apply = async () => {
    if (!view || changes.length === 0) return
    if (changes.some((c) => c.value !== null && (!Number.isFinite(c.value) || c.value <= -100))) { setResult("Enter a valid margin % (more than -100)."); return }
    const lines = changes.map((c) => `${c.key === "base" ? "Selling price" : roleName(c.key)}: ${c.value === null ? "remove (follow parent category)" : `${c.value}% over cost`}`)
    if (!window.confirm(`Apply to every product in "${view.category.name.trim()}" and its subcategories that don't set their own margin?\n\n${lines.join("\n")}`)) return
    setSaving(true); setResult("")
    try {
      const body: any = { roles: [] as any[] }
      for (const c of changes) {
        if (c.key === "base") body.base = c.value
        else body.roles.push({ roleId: c.key, marginPercent: c.value })
      }
      const res = await fetch(`/api/categories/admin/${categoryId}/margins`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Could not apply the margins")
      setResult(`Saved. ${data.repriced} of ${data.productCount} product(s) repriced${data.skippedNoCost ? `; ${data.skippedNoCost} skipped because they have no cost price` : ""}.`)
      await load()
    } catch (e: any) { setResult(e.message) } finally { setSaving(false) }
  }

  if (error) return <div className="admin-card-static p-6 text-sm text-red-600">{error}</div>
  if (!view) return <div className="admin-card-static p-6 text-sm text-gray-500">Loading margins and products…</div>

  const s = q.trim().toLowerCase()
  const products = view.products.filter((p) =>
    (!onlyHere || p.categoryId === categoryId) &&
    (!s || p.title.toLowerCase().includes(s) || p.sku?.toLowerCase().includes(s)))

  const marginRow = (key: string, label: string, color: string | null, own: number | null, inherited: Inherited | null) => {
    const value = inputs[key] ?? ""
    const effective = value.trim() !== "" ? Number(value) : inherited?.marginPercent ?? null
    return (
      <div key={key} className="grid grid-cols-[1fr_8rem] sm:grid-cols-[12rem_8rem_1fr] items-center gap-x-3 gap-y-1 py-2">
        <span className="flex items-center gap-2 text-sm font-medium text-gray-900 dark:text-gray-100">
          {color && <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: color }} />}{label}
        </span>
        <div className="relative">
          <input
            type="number" step="0.01"
            value={value}
            onChange={(e) => setInputs((p) => ({ ...p, [key]: e.target.value }))}
            placeholder={inherited ? String(inherited.marginPercent) : "Not set"}
            className="w-full pl-3 pr-7 py-1.5 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
          <Percent size={12} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
        </div>
        <span className="col-span-2 sm:col-span-1 text-xs text-gray-500 dark:text-gray-400">
          {value.trim() !== ""
            ? own != null && Number(value) === own ? "Set on this category" : "Not applied yet"
            : inherited
              ? <>Follows <button type="button" onClick={() => onOpenCategory(inherited.categoryId)} className="text-primary-600 hover:underline">{inherited.categoryName.trim()}</button>: {inherited.marginPercent}%</>
              : "No margin: prices are set by hand"}
          {effective != null && <span className="ml-1 text-gray-400">· ₹100 cost → {formatPrice(100 * (1 + effective / 100))}</span>}
        </span>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="admin-card-static p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-2">
          <div>
            <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Margin over cost price</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 max-w-2xl">
              Selling price = cost price + margin %. A margin set here applies to every product in this category and its subcategories, unless a subcategory sets its own.
              Products keep following it: when a product&apos;s cost price changes, its price is worked out again. Clear a box to follow the parent category instead. Role quantity tiers move with the role&apos;s price.
            </p>
          </div>
        </div>
        <div className="divide-y divide-gray-100 dark:divide-gray-800">
          {marginRow("base", "Selling price (all buyers)", null, view.margins.base.own, view.margins.base.inherited)}
          {roles.map((r) => {
            const m = view.margins.roles.find((x) => x.roleId === r.id)
            return marginRow(r.id, `${r.label || r.name} price`, r.color, m?.own ?? null, m?.inherited ?? null)
          })}
        </div>
        {view.missingCost > 0 && (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
            <AlertTriangle size={13} /> {view.missingCost} product(s) here have no cost price, so margins can&apos;t price them. Add cost prices in the product form or with bulk edit.
          </p>
        )}
        {result && <p className="mt-3 text-sm text-gray-700 dark:text-gray-300">{result}</p>}
        <div className="mt-3 flex justify-end">
          <button type="button" onClick={apply} disabled={saving || changes.length === 0} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed">
            {saving ? "Applying…" : changes.length ? `Apply margins (${changes.length})` : "Apply margins"}
          </button>
        </div>
      </div>

      <div className="admin-card-static overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-800 flex flex-wrap items-center gap-3 justify-between">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
            Products <span className="font-normal text-gray-400">({products.length})</span>
          </h3>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-400">
              <input type="checkbox" checked={onlyHere} onChange={(e) => setOnlyHere(e.target.checked)} className="accent-primary-600" /> Only directly in this category
            </label>
            {roles.length > 0 && (
              <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-400">
                <input type="checkbox" checked={showRoles} onChange={(e) => setShowRoles(e.target.checked)} className="accent-primary-600" /> Show role prices
              </label>
            )}
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products…" className="pl-8 pr-3 py-1.5 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm w-48" />
            </div>
          </div>
        </div>
        {products.length === 0 ? (
          <p className="p-6 text-sm text-gray-500 dark:text-gray-400">{view.products.length ? "No products match." : "No products have this category (or one of its subcategories) as their main category."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-800/50 text-xs text-gray-500 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Product</th>
                  <th className="px-4 py-2.5 text-right font-medium">Cost price</th>
                  <th className="px-4 py-2.5 text-right font-medium">Selling price</th>
                  <th className="px-4 py-2.5 text-right font-medium">Margin</th>
                  {showRoles && roles.map((r) => <th key={r.id} className="px-4 py-2.5 text-right font-medium whitespace-nowrap">{r.label || r.name}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {products.map((p) => {
                  const expanded = open.has(p.id)
                  return (
                    <Fragment key={p.id}>
                      <tr className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2.5 min-w-[16rem]">
                            {p.hasVariants && p.variants.length > 0 ? (
                              <button type="button" onClick={() => setOpen((o) => { const n = new Set(o); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n })} className="text-gray-400 hover:text-gray-700" title="Show variants">
                                {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                              </button>
                            ) : <span className="w-[15px]" />}
                            {p.thumbnail
                              // eslint-disable-next-line @next/next/no-img-element
                              ? <img src={p.thumbnail} alt="" className="w-9 h-9 rounded-md object-cover border border-gray-100" />
                              : <div className="w-9 h-9 rounded-md bg-gray-100 dark:bg-gray-800" />}
                            <div className="min-w-0">
                              <Link href={`/admin/products/${p.id}/edit`} className="font-medium text-gray-900 dark:text-gray-100 hover:text-primary-600 line-clamp-1">{p.title}</Link>
                              <p className="text-xs text-gray-500">
                                {p.sku && <>{p.sku} · </>}
                                {p.categoryId !== categoryId && p.categoryId && <button type="button" onClick={() => onOpenCategory(p.categoryId!)} className="hover:text-primary-600">{p.categoryName?.trim()}</button>}
                                {p.hasVariants && <> · {p.variants.length} variants</>}
                                {p.status !== "PUBLISHED" && <> · <span className="uppercase">{p.status.toLowerCase()}</span></>}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">{p.costPrice != null ? formatPrice(p.costPrice) : <span className="text-amber-600 text-xs">No cost</span>}</td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap font-medium text-gray-900 dark:text-gray-100">
                          {p.hasVariants ? <span className="text-xs font-normal text-gray-500 mr-1">from</span> : null}{formatPrice(p.price)}
                        </td>
                        <td className={`px-4 py-2.5 text-right whitespace-nowrap font-medium ${marginCls(p.margin)}`}>
                          {pct(p.margin)}
                          {p.followsMargin && p.margin != null && Math.abs(p.margin - p.followsMargin.marginPercent) > 0.05 && (
                            <span title={`${p.followsMargin.categoryName.trim()} margin is ${p.followsMargin.marginPercent}%; this price was set by hand`}><Info size={12} className="inline ml-1 text-amber-500" /></span>
                          )}
                        </td>
                        {showRoles && roles.map((r) => {
                          const rp = p.roles.find((x) => x.roleId === r.id)
                          return (
                            <td key={r.id} className="px-4 py-2.5 text-right whitespace-nowrap">
                              {rp?.price != null ? (
                                <>
                                  <span className="text-gray-900 dark:text-gray-100">{formatPrice(rp.price)}</span>
                                  <span className={`block text-xs ${marginCls(rp.margin)}`}>{pct(rp.margin)}</span>
                                </>
                              ) : <span className="text-xs text-gray-400">Base price</span>}
                            </td>
                          )
                        })}
                      </tr>
                      {expanded && p.variants.map((v) => (
                        <tr key={v.id} className="bg-gray-50/60 dark:bg-gray-800/20 text-xs">
                          <td className="px-4 py-2 pl-[4.25rem] text-gray-600 dark:text-gray-400">
                            {v.label} <span className="text-gray-400">· {v.sku}</span>{!v.isActive && <span className="ml-1 uppercase text-gray-400">(inactive)</span>}
                          </td>
                          <td className="px-4 py-2 text-right whitespace-nowrap">
                            {v.costPrice != null ? formatPrice(v.costPrice) : <span className="text-amber-600">No cost</span>}
                            {v.costPrice != null && !v.ownCost && <span className="block text-gray-400">from product</span>}
                          </td>
                          <td className="px-4 py-2 text-right whitespace-nowrap">{formatPrice(v.price)}</td>
                          <td className={`px-4 py-2 text-right whitespace-nowrap ${marginCls(v.margin)}`}>{pct(v.margin)}</td>
                          {showRoles && roles.map((r) => <td key={r.id} />)}
                        </tr>
                      ))}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
