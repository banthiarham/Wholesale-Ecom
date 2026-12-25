"use client"

import { Fragment, useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ClipboardList, Search, ChevronDown, ChevronRight, Check, X } from "lucide-react"
import { formatPrice } from "@/lib/utils"

type Status = "REQUESTED" | "CONVERTED" | "REJECTED" | "CANCELLED"
interface Item {
  id: string; productId: string; variantId: string | null; title: string; variantLabel: string | null; sku: string | null
  quantity: number; requestedUnitPrice: number; lineTotal: number; inStock: number | null; currentUnitPrice?: number | null
  product: { handle: string; thumbnail: string | null } | null
}
interface BackOrder {
  id: string; number: string; status: Status; note: string | null; adminComment: string | null; createdAt: string; decidedAt: string | null
  requestedTotal: number; items: Item[]
  user: { id: string; firstName: string | null; lastName: string | null; email: string; phone: string | null; companyName: string | null; roleRel: { label: string } | null }
  order: { id: string; orderNumber: string; status: string; totalAmount: string } | null
}
interface Detail extends BackOrder { addresses: { id: string; label: string | null; street: string; city: string; state: string; zip: string; isDefault: boolean }[] }

const STATUSES: { value: Status | ""; label: string }[] = [
  { value: "REQUESTED", label: "Waiting" },
  { value: "CONVERTED", label: "Order created" },
  { value: "REJECTED", label: "Rejected" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "", label: "All" },
]
const BADGE: Record<Status, string> = {
  REQUESTED: "bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-400",
  CONVERTED: "bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400",
  REJECTED: "bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-400",
  CANCELLED: "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400",
}
const LABEL: Record<Status, string> = { REQUESTED: "Waiting", CONVERTED: "Order created", REJECTED: "Rejected", CANCELLED: "Cancelled by customer" }
const inputCls = "px-2.5 py-1.5 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
const name = (u: BackOrder["user"]) => [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email

async function call(url: string, method = "GET", body?: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Something went wrong")
  return data
}

/** Admin → Back orders: customers' requests for out-of-stock products. Approving one creates the order. */
export default function AdminBackOrdersPage() {
  const [status, setStatus] = useState<Status | "">("REQUESTED")
  const [search, setSearch] = useState("")
  const [list, setList] = useState<BackOrder[] | null>(null)
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [open, setOpen] = useState<string | null>(null)
  const [error, setError] = useState("")

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams()
      if (status) q.set("status", status)
      if (search.trim()) q.set("search", search.trim())
      const data = await call(`/api/back-orders/admin?${q}`)
      setList(data.backOrders); setCounts(data.counts || {}); setError("")
    } catch (e: any) { setError(e.message) }
  }, [status, search])
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t) }, [load])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2"><ClipboardList size={22} /> Back Orders</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
          Requests for products that were out of stock. Approving one creates a normal order straight away (stock is reserved then), at the prices you set here.
          Loyalty points come from that order as usual.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden">
          {STATUSES.map((s) => (
            <button key={s.value || "all"} type="button" onClick={() => setStatus(s.value)} className={`px-3 py-2 text-sm ${status === s.value ? "bg-primary-600 text-white" : "bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800"}`}>
              {s.label}{s.value && counts[s.value] ? <span className="ml-1.5 text-xs opacity-80">{counts[s.value]}</span> : null}
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-[220px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number, customer or product…" className={`${inputCls} w-full pl-9 py-2`} />
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="admin-card-static overflow-hidden">
        {list === null ? (
          <p className="p-8 text-center text-sm text-gray-500">Loading…</p>
        ) : list.length === 0 ? (
          <p className="p-8 text-center text-sm text-gray-500">No back orders here.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 dark:bg-gray-800/60 text-xs text-gray-500 dark:text-gray-400">
              <tr>
                <th className="w-8" />
                <th className="text-left px-3 py-2.5 font-medium">Request</th>
                <th className="text-left px-3 py-2.5 font-medium">Customer</th>
                <th className="text-left px-3 py-2.5 font-medium">Products</th>
                <th className="text-right px-3 py-2.5 font-medium">Est. value</th>
                <th className="text-left px-3 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {list.map((b) => (
                <Fragment key={b.id}>
                  <tr onClick={() => setOpen(open === b.id ? null : b.id)} className="cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/40">
                    <td className="pl-3 text-gray-400">{open === b.id ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</td>
                    <td className="px-3 py-3"><p className="font-mono font-medium text-gray-900 dark:text-gray-100">{b.number}</p><p className="text-xs text-gray-500">{new Date(b.createdAt).toLocaleString()}</p></td>
                    <td className="px-3 py-3"><p className="text-gray-900 dark:text-gray-100">{name(b.user)}</p><p className="text-xs text-gray-500">{b.user.companyName || b.user.email}{b.user.roleRel ? ` · ${b.user.roleRel.label}` : ""}</p></td>
                    <td className="px-3 py-3 text-gray-700 dark:text-gray-300">
                      {b.items.slice(0, 2).map((i) => <p key={i.id} className="truncate max-w-xs">{i.title}{i.variantLabel ? ` (${i.variantLabel})` : ""} × {i.quantity}</p>)}
                      {b.items.length > 2 && <p className="text-xs text-gray-500">+{b.items.length - 2} more</p>}
                    </td>
                    <td className="px-3 py-3 text-right">{formatPrice(b.requestedTotal)}</td>
                    <td className="px-3 py-3"><span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[b.status]}`}>{LABEL[b.status]}</span></td>
                  </tr>
                  {open === b.id && (
                    <tr><td colSpan={6} className="bg-gray-50/60 dark:bg-gray-900/40 px-4 py-4"><BackOrderDetail id={b.id} onChanged={load} /></td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

function BackOrderDetail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [d, setD] = useState<Detail | null>(null)
  const [lines, setLines] = useState<Record<string, { keep: boolean; quantity: string; unitPrice: string }>>({})
  const [addressId, setAddressId] = useState("")
  const [payment, setPayment] = useState("COD")
  const [comment, setComment] = useState("")
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    call(`/api/back-orders/admin/${id}`).then((data: Detail) => {
      setD(data)
      setLines(Object.fromEntries(data.items.map((i) => [i.id, { keep: true, quantity: String(i.quantity), unitPrice: String(i.currentUnitPrice ?? i.requestedUnitPrice) }])))
      setAddressId(data.addresses[0]?.id || "")
    }).catch((e) => setMsg({ ok: false, text: e.message }))
  }, [id])

  if (!d) return <p className="text-sm text-gray-500">{msg ? <span className="text-red-600">{msg.text}</span> : "Loading…"}</p>
  const waiting = d.status === "REQUESTED"
  const total = d.items.reduce((s, i) => {
    const l = lines[i.id]
    return l?.keep ? s + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) : s
  }, 0)
  const short = d.items.filter((i) => lines[i.id]?.keep && i.inStock != null && (Number(lines[i.id].quantity) || 0) > i.inStock)
  const set = (itemId: string, patch: Partial<{ keep: boolean; quantity: string; unitPrice: string }>) => setLines((p) => ({ ...p, [itemId]: { ...p[itemId], ...patch } }))

  const approve = async () => {
    setBusy(true); setMsg(null)
    try {
      const items = d.items.filter((i) => lines[i.id]?.keep).map((i) => ({ id: i.id, quantity: Number(lines[i.id].quantity), unitPrice: Number(lines[i.id].unitPrice) }))
      const r = await call(`/api/back-orders/admin/${id}/approve`, "POST", { items, addressId: addressId || undefined, paymentMethod: payment, comment: comment.trim() || undefined })
      setD({ ...d, ...r }); setMsg({ ok: true, text: `Order #${r.order?.orderNumber?.slice(0, 8).toUpperCase()} created and the customer was told.` }); onChanged()
    } catch (e: any) { setMsg({ ok: false, text: e.message }) } finally { setBusy(false) }
  }
  const reject = async () => {
    if (!comment.trim() && !window.confirm("Reject without a reason for the customer?")) return
    setBusy(true); setMsg(null)
    try {
      const r = await call(`/api/back-orders/admin/${id}/reject`, "POST", { comment: comment.trim() || undefined })
      setD({ ...d, ...r }); setMsg({ ok: true, text: "Rejected. The customer was told." }); onChanged()
    } catch (e: any) { setMsg({ ok: false, text: e.message }) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-gray-600 dark:text-gray-400">
        <span>Customer: <Link href={`/admin/users/${d.user.id}`} className="text-primary-600 hover:underline">{name(d.user)}</Link></span>
        <span>{d.user.email}{d.user.phone ? ` · ${d.user.phone}` : ""}</span>
        {d.note && <span className="text-gray-800 dark:text-gray-200">Customer note: {d.note}</span>}
        {d.adminComment && <span>Your note: {d.adminComment}</span>}
      </div>

      <table className="w-full text-sm">
        <thead className="text-xs text-gray-500">
          <tr>
            {waiting && <th className="w-8 text-left font-medium">Keep</th>}
            <th className="text-left font-medium py-1">Product</th>
            <th className="text-right font-medium py-1">Asked</th>
            <th className="text-right font-medium py-1">Price when asked</th>
            <th className="text-right font-medium py-1">In stock now</th>
            {waiting && <><th className="text-right font-medium py-1">Order qty</th><th className="text-right font-medium py-1">Order price</th><th className="text-right font-medium py-1">Line total</th></>}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
          {d.items.map((i) => {
            const l = lines[i.id]
            const lack = waiting && l?.keep && i.inStock != null && (Number(l.quantity) || 0) > i.inStock
            return (
              <tr key={i.id} className={waiting && !l?.keep ? "opacity-40" : ""}>
                {waiting && <td><input type="checkbox" checked={!!l?.keep} onChange={(e) => set(i.id, { keep: e.target.checked })} className="accent-primary-600" /></td>}
                <td className="py-2">
                  {i.product?.handle ? <Link href={`/products/${i.product.handle}`} target="_blank" className="text-gray-900 dark:text-gray-100 hover:text-primary-600">{i.title}</Link> : i.title}
                  <span className="text-xs text-gray-500">{i.variantLabel ? ` · ${i.variantLabel}` : ""}{i.sku ? ` · ${i.sku}` : ""}</span>
                </td>
                <td className="py-2 text-right">{i.quantity}</td>
                <td className="py-2 text-right text-gray-500">{formatPrice(i.requestedUnitPrice)}</td>
                <td className={`py-2 text-right ${lack ? "text-red-600 font-semibold" : ""}`}>{i.inStock == null ? "not tracked" : i.inStock}</td>
                {waiting && (
                  <>
                    <td className="py-2 text-right"><input type="number" min={1} disabled={!l?.keep} value={l?.quantity ?? ""} onChange={(e) => set(i.id, { quantity: e.target.value })} className={`${inputCls} w-20 text-right`} /></td>
                    <td className="py-2 text-right">
                      <input type="number" min={0} step="0.01" disabled={!l?.keep} value={l?.unitPrice ?? ""} onChange={(e) => set(i.id, { unitPrice: e.target.value })} className={`${inputCls} w-28 text-right`} />
                      {i.currentUnitPrice != null && i.currentUnitPrice !== i.requestedUnitPrice && <p className="text-[11px] text-amber-600 mt-0.5">price now {formatPrice(i.currentUnitPrice)}</p>}
                    </td>
                    <td className="py-2 text-right font-medium">{l?.keep ? formatPrice((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0)) : "—"}</td>
                  </>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>

      {waiting ? (
        <>
          <p className="text-xs text-gray-500">Order prices start at this customer&apos;s price today (role, contract or tier price), excl. GST; change any of them. GST and shipping are added on the order as usual. Untick a product to leave it out.</p>
          {short.length > 0 && <p className="text-sm text-red-600">Not enough stock for {short.map((i) => i.title).join(", ")}. Lower the quantity, untick it, or add stock first: the order can only be made from stock you have.</p>}
          <div className="grid gap-3 md:grid-cols-3">
            <label className="text-xs text-gray-600 dark:text-gray-400">Ship to
              {d.addresses.length ? (
                <select value={addressId} onChange={(e) => setAddressId(e.target.value)} className={`${inputCls} w-full mt-1`}>
                  {d.addresses.map((a) => <option key={a.id} value={a.id}>{a.label ? `${a.label}: ` : ""}{a.street}, {a.city}, {a.state} {a.zip}{a.isDefault ? " (default)" : ""}</option>)}
                </select>
              ) : <p className="mt-1 text-red-600">No saved address: the customer needs to add one first.</p>}
            </label>
            <label className="text-xs text-gray-600 dark:text-gray-400">Payment
              <select value={payment} onChange={(e) => setPayment(e.target.value)} className={`${inputCls} w-full mt-1`}>
                <option value="COD">Cash on delivery</option>
                <option value="BANK_TRANSFER">Bank transfer</option>
                <option value="UPI">UPI</option>
              </select>
            </label>
            <label className="text-xs text-gray-600 dark:text-gray-400">Note to the customer (optional)
              <input value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} placeholder="e.g. delivery next week" className={`${inputCls} w-full mt-1`} />
            </label>
          </div>
          {msg && <p className={`text-sm ${msg.ok ? "text-green-600" : "text-red-600"}`}>{msg.text}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={approve} disabled={busy || !d.addresses.length} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary-600 text-white text-sm font-semibold hover:bg-primary-700 disabled:opacity-50">
              <Check size={15} /> {busy ? "Working…" : `Approve & create order (${formatPrice(total)} + GST)`}
            </button>
            <button type="button" onClick={reject} disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-sm hover:bg-white dark:hover:bg-gray-800 disabled:opacity-50">
              <X size={15} /> Reject
            </button>
          </div>
        </>
      ) : (
        <div className="text-sm">
          {msg && <p className={`mb-1 ${msg.ok ? "text-green-600" : "text-red-600"}`}>{msg.text}</p>}
          {d.order ? <Link href={`/admin/orders/${d.order.id}`} className="font-medium text-primary-600 hover:underline">Open order #{d.order.orderNumber.slice(0, 8).toUpperCase()} ({formatPrice(Number(d.order.totalAmount))}) →</Link>
            : <span className="text-gray-500">{LABEL[d.status]}{d.decidedAt ? ` on ${new Date(d.decidedAt).toLocaleDateString()}` : ""}.</span>}
        </div>
      )}
    </div>
  )
}
