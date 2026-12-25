"use client"

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { ChevronDown, ChevronRight, Percent, Search, AlertTriangle, X, RotateCcw, Loader2 } from "lucide-react"
import { formatPrice } from "@/lib/utils"

interface Inherited { marginPercent: number; categoryId: string; categoryName: string }
interface RoleLite { id: string; name: string; label: string; color: string | null }
interface VariantRow { id: string; sku: string; label: string; isActive: boolean; price: number; costPrice: number | null; ownCost: boolean; margin: number | null; priceManual: boolean; marginPrice: number | null; stock?: number; reserved?: number }
interface RoleCell { roleId: string; price: number | null; margin: number | null; followsMargin: Inherited | null; priceManual: boolean; marginPrice: number | null; gstRate?: number }
export interface ProductRow {
  id: string; title: string; sku: string | null; thumbnail: string | null; status: string; hasVariants: boolean
  categoryId: string | null; categoryName: string | null
  costPrice: number | null; price: number; margin: number | null; followsMargin: Inherited | null
  stock?: number; reserved?: number; gstRate?: number
  priceManual: boolean; marginPrice: number | null
  variants: VariantRow[]
  roles: RoleCell[]
}
export interface PricingView {
  category: { id: string; name: string; parentId: string | null }
  roles: RoleLite[]
  margins: { base: { own: number | null; inherited: Inherited | null }; roles: { roleId: string; own: number | null; inherited: Inherited | null }[] }
  products: ProductRow[]
  missingCost: number
  children: { id: string; name: string }[]
  path?: { id: string }[]
}
interface Change { key: string; productId: string; productTitle: string; kind: string; label: string; current: number | null; next: number; manual: boolean; marginPercent: number; marginFrom: string }
interface Preview {
  overrides: { id: string; name: string; path: string; margins: { key: string; label: string; marginPercent: number }[] }[]
  followingCount: number
  changes: Change[]
  summary: { products: number; prices: number; manual: number; skippedNoCost: number }
}
type Flow =
  | { step: "subcats"; preview: Preview; mode: "all" | "selected" | "none"; picked: Set<string> }
  | { step: "changes"; preview: Preview; applyTo: string[]; replace: Set<string> }

const pct = (n: number | null) => (n == null ? "—" : `${Number(n.toFixed(2))}%`)
const marginCls = (m: number | null) => (m == null ? "text-gray-400" : m < 0 ? "text-red-600" : m < 5 ? "text-amber-600" : "text-green-700 dark:text-green-400")
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` })
const errMsg = (data: any, fallback: string) => (Array.isArray(data?.message) ? data.message.join(", ") : data?.message || fallback)

/**
 * A category's (or subcategory's) pricing: margin % for all buyers and each role, and every product in
 * it with cost, margin and selling prices that can be typed over. A typed price is the admin's own:
 * a later margin change shows current → new and asks before replacing it.
 */
export default function CategoryPricing({ view, onChanged }: { view: PricingView; onChanged: () => Promise<void> | void }) {
  const categoryId = view.category.id
  const [products, setProducts] = useState<ProductRow[]>(view.products)
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [flow, setFlow] = useState<Flow | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState("")
  const [q, setQ] = useState("")
  const [onlyHere, setOnlyHere] = useState(false)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [cellError, setCellError] = useState("")
  // After a cost change: prices typed by hand that the margin would now change, waiting for the admin's choice.
  const [keptAsk, setKeptAsk] = useState<{ productId: string; title: string; items: Change[]; replace: Set<string> } | null>(null)

  useEffect(() => {
    setProducts(view.products)
    const next: Record<string, string> = { base: view.margins.base.own != null ? String(view.margins.base.own) : "" }
    for (const r of view.margins.roles) next[r.roleId] = r.own != null ? String(r.own) : ""
    setInputs(next)
  }, [view])

  const roles = useMemo(() => view.roles.filter((r) => r.name !== "ADMIN"), [view])
  const roleName = (id: string) => roles.find((r) => r.id === id)?.label || "Role"

  /** Margin rows whose value differs from what is saved. */
  const changes = useMemo(() => {
    const out: { key: string; value: number | null }[] = []
    const cmp = (key: string, own: number | null) => {
      const raw = (inputs[key] ?? "").trim()
      const value = raw === "" ? null : Number(raw)
      if (value !== own) out.push({ key, value })
    }
    cmp("base", view.margins.base.own)
    for (const r of view.margins.roles) if (roles.some((x) => x.id === r.roleId)) cmp(r.roleId, r.own)
    return out
  }, [inputs, view, roles])

  /** While a margin is being typed: the margin each changed price would get (empty box = follow the parent). */
  const pathIds = useMemo(() => new Set([...(view.path || []).map((c) => c.id), categoryId]), [view, categoryId])
  const draft = useMemo(() => {
    const m = new Map<string, number | null>()
    for (const c of changes) {
      const inh = c.key === "base" ? view.margins.base.inherited : view.margins.roles.find((r) => r.roleId === c.key)?.inherited
      m.set(c.key, c.value ?? inh?.marginPercent ?? null)
    }
    return m
  }, [changes, view])
  /** True when this category's margin change reaches a price (not when a subcategory's own margin decides it). */
  const reaches = (key: string, source: Inherited | null) => draft.has(key) && (!source || pathIds.has(source.categoryId))
  const previewPrice = (key: string, cost: number | null, source: Inherited | null) => {
    if (cost == null || !reaches(key, source)) return undefined
    const m = draft.get(key)
    return m == null ? undefined : Math.round(cost * (1 + m / 100) * 100) / 100
  }

  const marginBody = () => {
    const body: any = { roles: [] as any[] }
    for (const c of changes) {
      if (c.key === "base") body.base = c.value
      else body.roles.push({ roleId: c.key, marginPercent: c.value })
    }
    return body
  }

  const preview = async (applyTo: string[]): Promise<Preview> => {
    const res = await fetch(`/api/categories/admin/${categoryId}/margins/preview`, {
      method: "POST", headers: { "Content-Type": "application/json", ...auth() }, body: JSON.stringify({ ...marginBody(), applyTo }),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(errMsg(data, "Could not work out the new prices"))
    return data
  }

  /** Step 0: Apply pressed. Ask about subcategories with their own margin, else go straight to the price check. */
  const startApply = async () => {
    if (changes.length === 0) return
    if (changes.some((c) => c.value !== null && (!Number.isFinite(c.value) || c.value <= -100))) { setResult("Enter a valid margin % (more than -100)."); return }
    setBusy(true); setResult("")
    try {
      const p = await preview([])
      if (p.overrides.length) setFlow({ step: "subcats", preview: p, mode: "all", picked: new Set(p.overrides.map((o) => o.id)) })
      else setFlow({ step: "changes", preview: p, applyTo: [], replace: new Set() })
    } catch (e: any) { setResult(e.message) } finally { setBusy(false) }
  }

  /** Step 1 → 2: subcategories chosen; work out the prices with them following the new margin. */
  const continueToChanges = async () => {
    if (!flow || flow.step !== "subcats") return
    const applyTo = flow.mode === "all" ? flow.preview.overrides.map((o) => o.id) : flow.mode === "none" ? [] : Array.from(flow.picked)
    setBusy(true)
    try {
      const p = applyTo.length ? await preview(applyTo) : flow.preview
      setFlow({ step: "changes", preview: p, applyTo, replace: new Set() })
    } catch (e: any) { setResult(e.message); setFlow(null) } finally { setBusy(false) }
  }

  /** Step 2: save the margins and reprice, replacing only the ticked own prices. */
  const confirmApply = async () => {
    if (!flow || flow.step !== "changes") return
    setBusy(true)
    try {
      const res = await fetch(`/api/categories/admin/${categoryId}/margins`, {
        method: "PUT", headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ ...marginBody(), applyTo: flow.applyTo, replace: Array.from(flow.replace) }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(errMsg(data, "Could not apply the margins"))
      setFlow(null)
      setResult(
        `Saved. ${data.repriced} product(s) repriced` +
        (data.subcategoriesUpdated ? `; ${data.subcategoriesUpdated} subcategor${data.subcategoriesUpdated === 1 ? "y now follows" : "ies now follow"} this margin` : "") +
        (data.kept ? `; ${data.kept} of your own price(s) kept` : "") +
        (data.skippedNoCost ? `; ${data.skippedNoCost} without a cost price skipped` : "") + ".",
      )
      await onChanged()
    } catch (e: any) { setResult(e.message) } finally { setBusy(false) }
  }

  // Prices shown and typed with GST included (saved without GST, as the store keeps them). Remembered per browser.
  const [inclGst, setInclGst] = useState(false)
  useEffect(() => { setInclGst(localStorage.getItem("categoryPricesInclGst") === "1") }, [])
  const toggleGst = () => setInclGst((v) => { localStorage.setItem("categoryPricesInclGst", v ? "0" : "1"); return !v })

  /** Saves typed prices for one product (or puts some back on the margin) and refreshes its row. */
  const savePrices = useCallback(async (productId: string, body: any, ask = true) => {
    setCellError("")
    const res = await fetch(`/api/categories/admin/products/${productId}/prices`, {
      method: "PUT", headers: { "Content-Type": "application/json", ...auth() }, body: JSON.stringify(body),
    })
    const data = await res.json()
    if (!res.ok) { setCellError(errMsg(data, "Could not save the price")); return false }
    const { kept, ...row } = data
    setProducts((list) => list.map((p) => (p.id === productId ? row : p)))
    if (ask && kept?.length) setKeptAsk({ productId, title: row.title, items: kept, replace: new Set() })
    return true
  }, [])

  // Counted from the rows on screen, so typing a cost updates it at once.
  const missingCost = products.filter((p) => p.costPrice == null).length
  const s = q.trim().toLowerCase()
  const shown = products.filter((p) => (!onlyHere || p.categoryId === categoryId) && (!s || p.title.toLowerCase().includes(s) || p.sku?.toLowerCase().includes(s)))
  const ownCount = products.reduce((n, p) => n + (p.priceManual ? 1 : 0) + p.variants.filter((v) => v.priceManual).length + p.roles.filter((r) => r.priceManual).length, 0)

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
            type="number" step="0.01" value={value}
            onChange={(e) => setInputs((p) => ({ ...p, [key]: e.target.value }))}
            onKeyDown={(e) => { if (e.key === "Enter") startApply() }}
            placeholder={inherited ? String(inherited.marginPercent) : "Not set"}
            aria-label={`${label} margin %`}
            className="w-full pl-3 pr-7 py-1.5 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
          <Percent size={12} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
        </div>
        <span className="col-span-2 sm:col-span-1 text-xs text-gray-500 dark:text-gray-400">
          {value.trim() !== ""
            ? own != null && Number(value) === own
              ? inherited ? `Set here (overrides ${inherited.categoryName.trim()}'s ${inherited.marginPercent}%)` : "Set here"
              : <span className="text-amber-600">Not applied yet</span>
            : inherited
              ? <>Follows <Link href={`/admin/categories/${inherited.categoryId}`} className="text-primary-600 hover:underline">{inherited.categoryName.trim()}</Link>: {inherited.marginPercent}%</>
              : "No margin: prices are set by hand"}
          {effective != null && <span className="ml-1 text-gray-400">· ₹100 cost → {formatPrice(100 * (1 + effective / 100))}</span>}
        </span>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="admin-card-static p-5">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Margin over cost price</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 max-w-3xl">
          Selling price = cost price + margin %. It applies to every product here{view.children.length ? " and in subcategories that don't set their own" : ""}.
          {view.category.parentId ? " A margin set here overrides the parent category's. " : " "}
          Leave a box empty to {view.category.parentId ? "follow the parent category" : "set prices by hand"}. Role quantity tiers move with the role&apos;s price.
        </p>
        <div className="divide-y divide-gray-100 dark:divide-gray-800 mt-2">
          {marginRow("base", "All buyers", null, view.margins.base.own, view.margins.base.inherited)}
          {roles.map((r) => {
            const m = view.margins.roles.find((x) => x.roleId === r.id)
            return marginRow(r.id, r.label || r.name, r.color, m?.own ?? null, m?.inherited ?? null)
          })}
        </div>
        {missingCost > 0 && (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
            <AlertTriangle size={13} /> {missingCost} product(s) have no cost price, so a margin can&apos;t price them. You can still type their prices below.
          </p>
        )}
        {result && <p className="mt-3 text-sm text-gray-700 dark:text-gray-300">{result}</p>}
        <div className="mt-3 flex items-center justify-end gap-3">
          {changes.length > 0 && <button type="button" onClick={() => setInputs(() => { const n: Record<string, string> = { base: view.margins.base.own != null ? String(view.margins.base.own) : "" }; for (const r of view.margins.roles) n[r.roleId] = r.own != null ? String(r.own) : ""; return n })} className="text-sm text-gray-500 hover:text-gray-700">Undo</button>}
          <button type="button" onClick={startApply} disabled={busy || changes.length === 0} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed">
            {busy && !flow ? "Working out prices…" : changes.length ? `Apply margin change (${changes.length})` : "Apply margin change"}
          </button>
        </div>
      </div>

      <div className="admin-card-static overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-800 flex flex-wrap items-center gap-3 justify-between">
          <div>
            <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Products <span className="font-normal text-gray-400">({shown.length})</span></h3>
            <p className="text-xs text-gray-500 dark:text-gray-400">Click a cost or price to type a new one; Enter saves and moves down. A new cost reprices the product from its margin. Typed prices are marked <span className="text-violet-600 font-medium">Own price</span>{ownCount ? ` (${ownCount} now)` : ""}.</p>
            <p className="text-xs mt-0.5 text-gray-500 dark:text-gray-400">
              {inclGst
                ? <><b className="text-emerald-700 dark:text-emerald-400">Selling prices include GST.</b> A price you type is taken as the GST-inclusive amount for that product and role; the store saves it without GST. Cost price and margin stay without GST.</>
                : <>Selling prices are without GST. Turn on <b>Incl. GST</b> to see and type GST-inclusive prices.</>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-medium text-gray-700 dark:text-gray-300 cursor-pointer select-none" title="Show and type selling prices with GST included">
              <button
                type="button" role="switch" aria-checked={inclGst} onClick={toggleGst}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${inclGst ? "bg-emerald-600" : "bg-gray-300 dark:bg-gray-600"}`}
              >
                <span className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${inclGst ? "translate-x-[1.1rem]" : "translate-x-1"}`} />
              </button>
              Incl. GST
            </label>
            {view.children.length > 0 && (
              <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-400">
                <input type="checkbox" checked={onlyHere} onChange={(e) => setOnlyHere(e.target.checked)} className="accent-primary-600" /> Only directly in this category
              </label>
            )}
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products…" className="pl-8 pr-3 py-1.5 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm w-48" />
            </div>
          </div>
        </div>
        {cellError && <p className="px-4 py-2 text-sm text-red-600 bg-red-50 dark:bg-red-900/20 flex items-center justify-between">{cellError}<button onClick={() => setCellError("")}><X size={14} /></button></p>}
        {shown.length === 0 ? (
          <p className="p-6 text-sm text-gray-500 dark:text-gray-400">{products.length ? "No products match." : "No products have this category (or one of its subcategories) as their main category."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-800/50 text-xs text-gray-500 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Product</th>
                  <th className="px-3 py-2.5 text-right font-medium">Stock</th>
                  <th className="px-3 py-2.5 text-right font-medium">Cost price</th>
                  <th className="px-3 py-2.5 text-right font-medium">Margin</th>
                  <th className="px-3 py-2.5 text-right font-medium whitespace-nowrap">All buyers{inclGst && <span className="block font-normal text-emerald-600">incl. GST</span>}</th>
                  {roles.map((r) => (
                    <th key={r.id} className="px-3 py-2.5 text-right font-medium whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">{r.color && <span className="w-2 h-2 rounded-full" style={{ backgroundColor: r.color }} />}{r.label || r.name}</span>
                      {inclGst && <span className="block font-normal text-emerald-600">incl. GST</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {shown.map((p, rowIdx) => {
                  const expanded = open.has(p.id)
                  return (
                    <Fragment key={p.id}>
                      <tr className="hover:bg-gray-50/60 dark:hover:bg-gray-800/30 align-top">
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2.5 min-w-[15rem]">
                            {p.hasVariants ? (
                              <button type="button" onClick={() => setOpen((o) => { const n = new Set(o); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n })} className="text-gray-400 hover:text-gray-700" title={expanded ? "Hide variants" : "Show variants to edit their prices"}>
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
                                {p.sku && <>{p.sku}</>}
                                {p.categoryId !== categoryId && p.categoryId && <> · <Link href={`/admin/categories/${p.categoryId}`} className="hover:text-primary-600">{p.categoryName?.trim()}</Link></>}
                                {p.hasVariants && <> · {p.variants.length} variants</>}
                                {p.status !== "PUBLISHED" && <> · <span className="uppercase">{p.status.toLowerCase()}</span></>}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right"><StockCell stock={p.stock} reserved={p.reserved} /></td>
                        <td className="px-3 py-2 text-right">
                          {p.hasVariants ? (
                            <button type="button" onClick={() => setOpen((o) => new Set(o).add(p.id))} className="whitespace-nowrap text-xs text-gray-600 dark:text-gray-300">
                              {p.costPrice != null ? <>from {formatPrice(p.costPrice)}</> : <span className="text-amber-600">No cost</span>}
                              <span className="block text-[11px] text-gray-400">per variant</span>
                            </button>
                          ) : (
                            <CostCell row={rowIdx} value={p.costPrice} onSave={(v) => savePrices(p.id, { cost: v })} />
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {reaches("base", p.followsMargin) ? (
                            <>
                              <span className="text-gray-400 line-through mr-1">{p.followsMargin ? pct(p.followsMargin.marginPercent) : ""}</span>
                              <span className="font-medium text-amber-600">{draft.get("base") == null ? "none" : pct(draft.get("base")!)}</span>
                              <span className="block text-[11px] text-amber-600">after Apply</span>
                            </>
                          ) : p.followsMargin ? (
                            <>
                              <span className="font-medium text-gray-900 dark:text-gray-100">{pct(p.followsMargin.marginPercent)}</span>
                              <span className="block text-[11px] text-gray-400">{p.followsMargin.categoryId === p.categoryId ? "set on its category" : `from ${p.followsMargin.categoryName.trim()}`}</span>
                            </>
                          ) : <span className="text-xs text-gray-400">Not set</span>}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {p.hasVariants ? (
                            <button type="button" onClick={() => setOpen((o) => new Set(o).add(p.id))} className="whitespace-nowrap text-gray-900 dark:text-gray-100">
                              <span className="text-xs text-gray-500 mr-1">from</span>{formatPrice(inclGst ? addGst(p.price, p.gstRate) : p.price)}
                              <span className={`block text-[11px] ${marginCls(p.margin)}`}>{pct(p.margin)} · per variant</span>
                            </button>
                          ) : (
                            <PriceCell
                              col="base" row={rowIdx} gst={inclGst ? p.gstRate ?? 0 : 0} value={p.price} manual={p.priceManual} marginPrice={p.marginPrice} margin={p.margin}
                              preview={previewPrice("base", p.costPrice, p.followsMargin)}
                              onSave={(v) => (v == null ? Promise.resolve(false) : savePrices(p.id, { base: v }))}
                              onUseMargin={() => savePrices(p.id, { useMargin: ["base"] })}
                            />
                          )}
                        </td>
                        {roles.map((r) => {
                          const rc = p.roles.find((x) => x.roleId === r.id)!
                          return (
                            <td key={r.id} className="px-3 py-2 text-right">
                              <PriceCell
                                col={`role:${r.id}`} row={rowIdx} gst={inclGst ? rc?.gstRate ?? 0 : 0} value={rc?.price ?? null} manual={!!rc?.priceManual} marginPrice={rc?.marginPrice ?? null} margin={rc?.margin ?? null}
                                preview={previewPrice(r.id, p.costPrice, rc?.followsMargin ?? null)}
                                emptyLabel="Same as all buyers" allowClear clearLabel={`Remove the ${r.label} price for ${p.title}? ${r.label} buyers will pay the all-buyers price.`}
                                onSave={(v) => savePrices(p.id, { roles: [{ roleId: r.id, price: v }] })}
                                onUseMargin={() => savePrices(p.id, { useMargin: [`role:${r.id}`] })}
                              />
                            </td>
                          )
                        })}
                      </tr>
                      {expanded && p.variants.map((v) => (
                        <tr key={v.id} className="bg-gray-50/70 dark:bg-gray-800/20 text-xs align-top">
                          <td className="px-4 py-2 pl-[4.25rem] text-gray-600 dark:text-gray-400">
                            {v.label} <span className="text-gray-400">· {v.sku}</span>{!v.isActive && <span className="ml-1 uppercase text-gray-400">(inactive)</span>}
                          </td>
                          <td className="px-3 py-2 text-right"><StockCell stock={v.stock} reserved={v.reserved} /></td>
                          <td className="px-3 py-1.5 text-right">
                            <CostCell
                              row={rowIdx} col="variant-cost" value={v.ownCost ? v.costPrice : null}
                              placeholder={v.costPrice != null && !v.ownCost ? String(v.costPrice) : undefined}
                              note={!v.ownCost && v.costPrice != null ? "product's cost" : undefined}
                              onSave={(val) => savePrices(p.id, { variantCosts: [{ id: v.id, cost: val }] })}
                            />
                          </td>
                          <td />
                          <td className="px-3 py-1.5 text-right">
                            <PriceCell
                              col={`variant`} row={rowIdx} gst={inclGst ? p.gstRate ?? 0 : 0} value={v.price} manual={v.priceManual} marginPrice={v.marginPrice} margin={v.margin}
                              preview={previewPrice("base", v.costPrice, p.followsMargin)}
                              onSave={(val) => (val == null ? Promise.resolve(false) : savePrices(p.id, { variants: [{ id: v.id, price: val }] }))}
                              onUseMargin={() => savePrices(p.id, { useMargin: [`variant:${v.id}`] })}
                            />
                          </td>
                          {roles.map((r) => <td key={r.id} className="px-3 py-2 text-right text-[11px] text-gray-400">{v === p.variants[0] ? "Role prices are per product" : ""}</td>)}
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

      {keptAsk && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8">
          <div className="w-full max-w-2xl rounded-xl bg-white dark:bg-gray-900 shadow-xl" role="dialog" aria-modal="true">
            <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-800">
              <h3 className="font-semibold text-gray-900 dark:text-gray-100">Replace your own prices?</h3>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">The cost price of {keptAsk.title} changed. These prices were typed by hand, so they were kept. Tick the ones that should change to the margin price.</p>
            </div>
            <div className="px-5 py-3">
              <table className="w-full text-sm"><tbody>
                {keptAsk.items.map((c) => (
                  <tr key={c.key} className="border-t border-gray-100 dark:border-gray-800 first:border-0">
                    <td className="py-2 pr-2"><input type="checkbox" className="accent-primary-600" checked={keptAsk.replace.has(c.key)} onChange={(e) => { const n = new Set(keptAsk.replace); if (e.target.checked) n.add(c.key); else n.delete(c.key); setKeptAsk({ ...keptAsk, replace: n }) }} aria-label={`Replace ${c.label}`} /></td>
                    <td className="py-2 pr-3 text-gray-700 dark:text-gray-300">{c.label}</td>
                    <td className="py-2 pr-3 text-right">{c.current != null ? formatPrice(c.current) : "—"}</td>
                    <td className="py-2 pr-1 text-gray-400">→</td>
                    <td className="py-2 text-right font-medium">{formatPrice(c.next)} <span className="text-xs font-normal text-gray-400">({c.marginPercent}% margin)</span></td>
                  </tr>
                ))}
              </tbody></table>
            </div>
            <div className="flex justify-end gap-3 px-5 py-4 border-t border-gray-100 dark:border-gray-800">
              <button onClick={() => setKeptAsk(null)} className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg">Keep my prices</button>
              <button
                disabled={keptAsk.replace.size === 0}
                onClick={async () => {
                  const keys = Array.from(keptAsk.replace).map((k) => k.slice(keptAsk.productId.length + 1))
                  const id = keptAsk.productId
                  setKeptAsk(null)
                  await savePrices(id, { useMargin: keys }, false)
                }}
                className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50"
              >Replace ticked</button>
            </div>
          </div>
        </div>
      )}

      {flow && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8">
          <div className="w-full max-w-3xl rounded-xl bg-white dark:bg-gray-900 shadow-xl" role="dialog" aria-modal="true">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 dark:border-gray-800">
              <h3 className="font-semibold text-gray-900 dark:text-gray-100">
                {flow.step === "subcats" ? "Apply to subcategories too?" : "Check the new prices"}
              </h3>
              <button onClick={() => setFlow(null)} className="p-1 rounded text-gray-400 hover:text-gray-600" aria-label="Close"><X size={18} /></button>
            </div>
            <div className="px-5 py-4 text-sm text-gray-700 dark:text-gray-300 max-h-[65vh] overflow-y-auto">
              <p className="mb-3 text-gray-600 dark:text-gray-400">
                New margin: {changes.map((c) => `${c.key === "base" ? "All buyers" : roleName(c.key)} ${c.value === null ? "removed" : `${c.value}%`}`).join(", ")}
              </p>
              {flow.step === "subcats" ? (
                <SubcategoryStep flow={flow} setFlow={setFlow} />
              ) : (
                <ChangesStep flow={flow} setFlow={setFlow} />
              )}
            </div>
            <div className="flex items-center justify-end gap-3 px-5 py-4 border-t border-gray-100 dark:border-gray-800">
              <button onClick={() => setFlow(null)} className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg">Cancel</button>
              {flow.step === "subcats" ? (
                <button onClick={continueToChanges} disabled={busy || (flow.mode === "selected" && flow.picked.size === 0)} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50">
                  {busy ? "Working out prices…" : "Next: check prices"}
                </button>
              ) : (
                <button onClick={confirmApply} disabled={busy} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50">
                  {busy ? "Applying…" : "Apply"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function SubcategoryStep({ flow, setFlow }: { flow: Extract<Flow, { step: "subcats" }>; setFlow: (f: Flow) => void }) {
  const set = (patch: Partial<typeof flow>) => setFlow({ ...flow, ...patch })
  return (
    <div className="space-y-3">
      <p>
        {flow.preview.overrides.length === 1 ? "This subcategory sets its own margin, so it won't change unless you choose it." : `These ${flow.preview.overrides.length} subcategories set their own margin, so they won't change unless you choose them.`}
        {flow.preview.followingCount > 0 && ` ${flow.preview.followingCount} other subcategor${flow.preview.followingCount === 1 ? "y has" : "ies have"} no margin of their own and will follow the new margin.`}
      </p>
      <div className="flex flex-wrap gap-2">
        {([["all", "All of them"], ["selected", "Only the ones I pick"], ["none", "None of them"]] as const).map(([mode, label]) => (
          <label key={mode} className={`flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer ${flow.mode === mode ? "border-primary-500 bg-primary-50 dark:bg-primary-900/20" : "border-gray-200 dark:border-gray-700"}`}>
            <input type="radio" name="subcat-mode" checked={flow.mode === mode} onChange={() => set({ mode })} className="accent-primary-600" /> {label}
          </label>
        ))}
      </div>
      <ul className="divide-y divide-gray-100 dark:divide-gray-800 rounded-lg border border-gray-100 dark:border-gray-800">
        {flow.preview.overrides.map((o) => {
          const checked = flow.mode === "all" || (flow.mode === "selected" && flow.picked.has(o.id))
          return (
            <li key={o.id} className="flex items-center gap-3 px-3 py-2">
              <input
                type="checkbox" checked={checked} disabled={flow.mode !== "selected"} className="accent-primary-600"
                onChange={(e) => { const n = new Set(flow.picked); if (e.target.checked) n.add(o.id); else n.delete(o.id); set({ picked: n }) }}
              />
              <span className="flex-1">{o.path}</span>
              <span className="text-xs text-gray-500">own: {o.margins.map((m) => `${m.label} ${m.marginPercent}%`).join(", ")}</span>
              <span className={`text-xs ${checked ? "text-primary-600" : "text-gray-400"}`}>{checked ? "→ will use the new margin" : "keeps its own"}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function ChangesStep({ flow, setFlow }: { flow: Extract<Flow, { step: "changes" }>; setFlow: (f: Flow) => void }) {
  const [showAll, setShowAll] = useState(false)
  const manual = flow.preview.changes.filter((c) => c.manual)
  const auto = flow.preview.changes.filter((c) => !c.manual)
  const toggle = (key: string, on: boolean) => { const n = new Set(flow.replace); if (on) n.add(key); else n.delete(key); setFlow({ ...flow, replace: n }) }
  const row = (c: Change, withBox: boolean) => (
    <tr key={c.key} className="border-t border-gray-100 dark:border-gray-800">
      {withBox && <td className="py-1.5 pr-2"><input type="checkbox" checked={flow.replace.has(c.key)} onChange={(e) => toggle(c.key, e.target.checked)} className="accent-primary-600" aria-label={`Replace ${c.productTitle} ${c.label}`} /></td>}
      <td className="py-1.5 pr-3"><span className="line-clamp-1">{c.productTitle}</span></td>
      <td className="py-1.5 pr-3 text-xs text-gray-500 whitespace-nowrap">{c.label}</td>
      <td className="py-1.5 pr-3 text-right whitespace-nowrap">{c.current != null ? formatPrice(c.current) : <span className="text-xs text-gray-400">none</span>}</td>
      <td className="py-1.5 pr-1 text-gray-400">→</td>
      <td className={`py-1.5 text-right whitespace-nowrap font-medium ${c.current != null && c.next < c.current ? "text-red-600" : "text-green-700 dark:text-green-400"}`}>{formatPrice(c.next)}</td>
    </tr>
  )
  if (flow.preview.changes.length === 0) {
    return <p>No selling prices change{flow.preview.summary.skippedNoCost ? ` (${flow.preview.summary.skippedNoCost} product(s) have no cost price)` : ""}. Apply to save the margin.</p>
  }
  return (
    <div className="space-y-4">
      <p>
        {flow.preview.summary.prices} price(s) across {flow.preview.summary.products} product(s) will change{flow.applyTo.length ? `, including ${flow.applyTo.length} subcategor${flow.applyTo.length === 1 ? "y" : "ies"} you chose` : ""}.
        {flow.preview.summary.skippedNoCost > 0 && ` ${flow.preview.summary.skippedNoCost} product(s) without a cost price stay as they are.`}
      </p>
      {manual.length > 0 && (
        <div className="rounded-lg border border-violet-200 dark:border-violet-800 bg-violet-50/50 dark:bg-violet-900/10 p-3">
          <div className="flex items-center justify-between mb-1">
            <p className="font-medium text-violet-800 dark:text-violet-300">{manual.length} of these {manual.length === 1 ? "is a price" : "are prices"} you typed yourself</p>
            <label className="flex items-center gap-1.5 text-xs">
              <input type="checkbox" checked={manual.every((c) => flow.replace.has(c.key))} onChange={(e) => setFlow({ ...flow, replace: e.target.checked ? new Set(manual.map((c) => c.key)) : new Set() })} className="accent-primary-600" /> Replace all
            </label>
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-400 mb-2">Ticked ones change to the new margin price; the rest keep your price.</p>
          <table className="w-full text-sm"><tbody>{manual.map((c) => row(c, true))}</tbody></table>
        </div>
      )}
      {auto.length > 0 && (
        <div>
          <p className="font-medium mb-1">{auto.length} price(s) follow the margin and will change</p>
          <table className="w-full text-sm"><tbody>{(showAll ? auto : auto.slice(0, 25)).map((c) => row(c, false))}</tbody></table>
          {auto.length > 25 && !showAll && <button onClick={() => setShowAll(true)} className="mt-1 text-xs text-primary-600 hover:underline">Show all {auto.length}</button>}
        </div>
      )}
    </div>
  )
}

/** One editable price. Enter or leaving the box saves; Enter then moves to the same column in the next row. */
function PriceCell({
  col, row, value: rawValue, manual, marginPrice: rawMarginPrice, margin, onSave, onUseMargin, emptyLabel, allowClear, clearLabel, preview: rawPreview, gst = 0,
}: {
  col: string; row: number; value: number | null; manual: boolean; marginPrice: number | null; margin: number | null
  /** GST % to show and type prices with (0 = without GST). Prices are always saved without GST. */
  gst?: number
  preview?: number
  onSave: (v: number | null) => Promise<boolean>; onUseMargin: () => Promise<boolean>
  emptyLabel?: string; allowClear?: boolean; clearLabel?: string
}) {
  // Everything shown is with GST when gst > 0; what is saved is converted back to the price without GST.
  const value = rawValue != null ? addGst(rawValue, gst) : null
  const marginPrice = rawMarginPrice != null ? addGst(rawMarginPrice, gst) : null
  const preview = rawPreview !== undefined ? addGst(rawPreview, gst) : undefined
  const [text, setText] = useState(value != null ? String(value) : "")
  const [saving, setSaving] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { setText(value != null ? String(value) : "") }, [value])

  const commit = async (moveDown: boolean) => {
    const raw = text.trim()
    const next = raw === "" ? null : Number(raw)
    const same = next === value || (next != null && value != null && Math.abs(next - value) < 0.005)
    if (!same) {
      if (next === null && (!allowClear || value === null)) { setText(value != null ? String(value) : ""); return }
      if (next !== null && (!Number.isFinite(next) || next <= 0)) { setText(value != null ? String(value) : ""); return }
      if (next === null && clearLabel && !window.confirm(clearLabel)) { setText(String(value)); return }
      setSaving(true)
      const ok = await onSave(next === null ? null : removeGst(next, gst))
      setSaving(false)
      if (!ok) setText(value != null ? String(value) : "")
    }
    if (moveDown) {
      const nextEl = document.querySelector<HTMLInputElement>(`input[data-price-col="${col}"][data-price-row="${row + 1}"]`)
      nextEl?.focus(); nextEl?.select()
    }
  }

  return (
    <div className="inline-flex flex-col items-end min-w-[7rem]">
      <div className="relative">
        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-gray-400">₹</span>
        <input
          ref={ref} type="number" step="0.01" min="0" value={text} placeholder={emptyLabel ? "—" : ""}
          data-price-col={col} data-price-row={row}
          onChange={(e) => setText(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={() => commit(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(true) }
            if (e.key === "Escape") { setText(value != null ? String(value) : ""); ref.current?.blur() }
          }}
          className={`w-28 pl-5 pr-2 py-1 text-right rounded-md text-sm bg-transparent border hover:border-gray-300 focus:bg-white dark:focus:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-primary-500 ${manual ? "border-violet-300 dark:border-violet-700" : "border-transparent"} text-gray-900 dark:text-gray-100`}
          aria-label={gst > 0 ? `Selling price including ${gst}% GST` : "Selling price"}
          title={gst > 0 && rawValue != null ? `${formatPrice(rawValue)} + ${gst}% GST` : undefined}
        />
        {saving && <Loader2 size={12} className="absolute -left-4 top-1/2 -translate-y-1/2 animate-spin text-gray-400" />}
      </div>
      <span className="text-[11px] leading-4 mt-0.5 whitespace-nowrap">
        {value == null ? (
          <span className="text-gray-400">{emptyLabel}{marginPrice != null && <> · <button type="button" onClick={onUseMargin} className="text-primary-600 hover:underline">use margin {formatPrice(marginPrice)}</button></>}</span>
        ) : (
          <>
            {gst > 0 && <span className="text-emerald-600">+{gst}% GST · </span>}
            {manual && <span className="text-violet-600 font-medium">Own price</span>}
            {manual && <span className="text-gray-300"> · </span>}
            <span className={marginCls(margin)}>{pct(margin)}</span>
            {manual && marginPrice != null && preview === undefined && (
              <> <button type="button" onClick={onUseMargin} title={`Put back on the margin: ${formatPrice(marginPrice!)}`} className="inline-flex items-center gap-0.5 text-primary-600 hover:underline"><RotateCcw size={10} />{formatPrice(marginPrice!)}</button></>
            )}
          </>
        )}
      </span>
      {preview !== undefined && (value == null || Math.abs(preview - value) >= 0.005) && (
        <span className="text-[11px] leading-4 whitespace-nowrap font-medium text-amber-600" title="Price after you apply the margin change">
          → {formatPrice(preview)}{manual ? " (you'll be asked)" : ""}
        </span>
      )}
    </div>
  )
}

/** Editable cost price. Empty means no cost (for a variant: use the product's cost); 0 is allowed. */
function CostCell({ row, col = "cost", value, onSave, placeholder, note }: {
  row: number; col?: string; value: number | null; onSave: (v: number | null) => Promise<boolean>; placeholder?: string; note?: string
}) {
  const [text, setText] = useState(value != null ? String(value) : "")
  const [saving, setSaving] = useState(false)
  useEffect(() => { setText(value != null ? String(value) : "") }, [value])
  const reset = () => setText(value != null ? String(value) : "")
  const commit = async (moveDown: boolean) => {
    const raw = text.trim()
    const next = raw === "" ? null : Number(raw)
    const same = next === value || (next != null && value != null && Math.abs(next - value) < 0.005)
    if (!same) {
      if (next !== null && (!Number.isFinite(next) || next < 0)) { reset(); return }
      setSaving(true)
      const ok = await onSave(next === null ? null : Math.round(next * 100) / 100)
      setSaving(false)
      if (!ok) reset()
    }
    if (moveDown) {
      const el = document.querySelector<HTMLInputElement>(`input[data-price-col="${col}"][data-price-row="${row + 1}"]`)
      el?.focus(); el?.select()
    }
  }
  return (
    <div className="inline-flex flex-col items-end">
      <div className="relative">
        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-gray-400">₹</span>
        <input
          type="number" step="0.01" min="0" value={text} placeholder={placeholder ?? "Add cost"}
          data-price-col={col} data-price-row={row}
          onChange={(e) => setText(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={() => commit(false)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(true) } if (e.key === "Escape") { reset(); (e.target as HTMLInputElement).blur() } }}
          className={`w-28 pl-5 pr-2 py-1 text-right rounded-md text-sm bg-transparent border hover:border-gray-300 focus:bg-white dark:focus:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-primary-500 text-gray-900 dark:text-gray-100 ${value == null && !placeholder ? "border-amber-300 placeholder:text-amber-600" : "border-transparent"}`}
          aria-label="Cost price"
        />
        {saving && <Loader2 size={12} className="absolute -left-4 top-1/2 -translate-y-1/2 animate-spin text-gray-400" />}
      </div>
      {note && <span className="text-[11px] text-gray-400 mt-0.5">{note}</span>}
    </div>
  )
}

/** Price with GST added, to paise. */
function addGst(price: number, rate?: number) {
  return rate && rate > 0 ? Math.round(price * (1 + rate / 100) * 100) / 100 : price
}
/** A GST-inclusive amount back to the price without GST (what the store saves), to paise. */
function removeGst(amount: number, rate?: number) {
  return rate && rate > 0 ? Math.round((amount / (1 + rate / 100)) * 100) / 100 : Math.round(amount * 100) / 100
}

/** Units in stock; the part held by open orders is shown under it. */
function StockCell({ stock, reserved }: { stock?: number; reserved?: number }) {
  if (stock === undefined) return <span className="text-gray-300">—</span>
  const available = stock - (reserved || 0)
  return (
    <span className="inline-flex flex-col items-end whitespace-nowrap">
      <span className={`font-medium ${available <= 0 ? "text-red-600" : available <= 10 ? "text-amber-600" : "text-gray-900 dark:text-gray-100"}`}>{stock}</span>
      <span className="text-[11px] text-gray-400">{available <= 0 ? "out of stock" : reserved ? `${reserved} held · ${available} free` : "in stock"}</span>
    </span>
  )
}
