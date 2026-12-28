"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, ClipboardList, Minus, Plus, Trash2, Package, Send } from "lucide-react"
import { formatPrice } from "@/lib/utils"
import { useAuth } from "@/lib/auth"
import { readDraft, writeDraft, BACKORDER_EVENT, type BackOrderDraftLine } from "@/lib/backOrderDraft"

interface QuoteLine { productId: string; variantId: string | null; quantity: number; unitPrice: number; lineTotal: number; inStock: number | null }
interface BackOrder {
  id: string; number: string; status: "REQUESTED" | "CONVERTED" | "REJECTED" | "CANCELLED"; note: string | null; adminComment: string | null
  createdAt: string; decidedAt: string | null; requestedTotal: number
  order: { id: string; orderNumber: string; status: string; totalAmount: string } | null
  items: { id: string; title: string; variantLabel: string | null; quantity: number; requestedUnitPrice: number; lineTotal: number; product: { handle: string; thumbnail: string | null } | null }[]
}

const STATUS: Record<BackOrder["status"], { label: string; cls: string }> = {
  REQUESTED: { label: "Waiting for approval", cls: "bg-amber-50 text-amber-700" },
  CONVERTED: { label: "Order created", cls: "bg-green-50 text-green-700" },
  REJECTED: { label: "Not accepted", cls: "bg-red-50 text-red-700" },
  CANCELLED: { label: "Cancelled", cls: "bg-gray-100 text-gray-600" },
}
const key = (l: { productId: string; variantId: string | null }) => `${l.productId}|${l.variantId || ""}`

/** Account → Back orders: the list to send (with the customer's price for each line) and past requests. */
export default function BackOrdersPage() {
  const { user } = useAuth()
  const [draft, setDraft] = useState<BackOrderDraftLine[]>([])
  const [quote, setQuote] = useState<Record<string, QuoteLine>>({})
  const [quoteError, setQuoteError] = useState("")
  const [note, setNote] = useState("")
  const [sending, setSending] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [list, setList] = useState<BackOrder[] | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` })

  useEffect(() => {
    const sync = () => setDraft(readDraft())
    sync()
    window.addEventListener(BACKORDER_EVENT, sync)
    return () => window.removeEventListener(BACKORDER_EVENT, sync)
  }, [])

  // Prices for the list as it is now (the customer's price at that quantity).
  useEffect(() => {
    if (!user || draft.length === 0) { setQuote({}); return }
    const ctrl = new AbortController()
    const t = setTimeout(async () => {
      try {
        const res = await fetch("/api/back-orders/quote", { method: "POST", headers: headers(), signal: ctrl.signal, body: JSON.stringify({ items: draft.map((l) => ({ productId: l.productId, variantId: l.variantId || undefined, quantity: l.quantity })) }) })
        const data = await res.json()
        if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Could not price the list")
        setQuote(Object.fromEntries((data.lines as QuoteLine[]).map((l) => [key(l), l])))
        setQuoteError("")
      } catch (e: any) { if (e.name !== "AbortError") setQuoteError(e.message) }
    }, 250)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [draft, user])

  const load = useCallback(async () => {
    if (!localStorage.getItem("token")) return
    const res = await fetch("/api/back-orders/mine", { headers: headers() })
    if (res.ok) setList(await res.json())
  }, [])
  useEffect(() => { load() }, [load])

  const setQty = (i: number, q: number) => writeDraft(draft.map((l, j) => (j === i ? { ...l, quantity: Math.max(1, Math.floor(q) || 1) } : l)))
  const remove = (i: number) => writeDraft(draft.filter((_, j) => j !== i))

  const send = async () => {
    setSending(true); setMsg(null)
    try {
      const res = await fetch("/api/back-orders", { method: "POST", headers: headers(), body: JSON.stringify({ items: draft.map((l) => ({ productId: l.productId, variantId: l.variantId || undefined, quantity: l.quantity })), note: note.trim() || undefined }) })
      const data = await res.json()
      if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Could not send the request")
      writeDraft([]); setNote("")
      setMsg({ ok: true, text: `Back order ${data.number} sent. We'll let you know when it's approved and becomes an order.` })
      load()
    } catch (e: any) { setMsg({ ok: false, text: e.message }) } finally { setSending(false) }
  }

  const cancel = async (b: BackOrder) => {
    setBusyId(b.id)
    try {
      const res = await fetch(`/api/back-orders/${b.id}/cancel`, { method: "POST", headers: headers() })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || "Could not cancel")
      load()
    } catch (e: any) { setMsg({ ok: false, text: e.message }) } finally { setBusyId(null) }
  }

  const total = draft.reduce((s, l) => s + (quote[key(l)]?.lineTotal || 0), 0)

  return (
    <div className="min-h-screen bg-gray-50/50">
      <main className="section-container py-8">
        <Link href="/" className="flex items-center gap-1 text-gray-600 hover:text-primary-600 mb-6 text-sm font-medium transition-colors"><ArrowLeft size={16} /> Back to home</Link>
        <span className="eyebrow">Account</span>
        <h1 className="heading-xl mb-2">Back orders</h1>
        <p className="text-sm text-gray-500 mb-6 max-w-2xl">
          Ask for products that are out of stock, or more than we have. Nothing is charged and no stock is held. When we approve a request it becomes a normal order,
          priced at the rate on that day, and you&apos;ll find it under My Orders.
        </p>

        {!user ? (
          <div className="card-base-static p-6 text-sm">Please <Link href="/login" className="text-primary-600 hover:underline">sign in</Link> to request back orders.</div>
        ) : (
          <>
            {msg && <div className={`mb-6 p-3 rounded-lg text-sm border ${msg.ok ? "bg-green-50 text-green-700 border-green-200" : "bg-red-50 text-red-700 border-red-200"}`}>{msg.text}</div>}

            {/* The list to send */}
            <div className="card-base-static p-6 mb-8">
              <div className="flex items-center gap-2 mb-4">
                <ClipboardList size={20} className="text-amber-600" />
                <h2 className="text-xl font-semibold">Back-order list</h2>
              </div>
              {draft.length === 0 ? (
                <p className="text-sm text-gray-500">Your list is empty. On an out-of-stock product, use <b>Add to back-order list</b>.</p>
              ) : (
                <>
                  <ul className="divide-y divide-gray-100">
                    {draft.map((l, i) => {
                      const q = quote[key(l)]
                      return (
                        <li key={key(l)} className="py-3 flex flex-col sm:flex-row sm:items-center gap-3">
                          <div className="flex items-center gap-3 flex-1 min-w-0">
                            <div className="w-12 h-12 shrink-0 rounded-lg bg-gray-50 overflow-hidden flex items-center justify-center">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              {l.thumbnail ? <img src={l.thumbnail} alt="" className="w-full h-full object-cover" /> : <Package size={18} className="text-gray-300" />}
                            </div>
                            <div className="min-w-0">
                              {l.handle ? <Link href={`/products/${l.handle}`} className="text-sm font-medium text-gray-900 hover:text-primary-600 line-clamp-1">{l.title}</Link> : <p className="text-sm font-medium line-clamp-1">{l.title}</p>}
                              <p className="text-xs text-gray-500">
                                {l.variantLabel ? `${l.variantLabel} · ` : ""}
                                {q ? <>{formatPrice(q.unitPrice)} / unit excl. GST{q.inStock != null ? ` · ${q.inStock > 0 ? `${q.inStock} in stock now` : "out of stock"}` : ""}</> : "…"}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-3">
                            <div className="flex items-center border border-gray-200 rounded-lg overflow-hidden">
                              <button type="button" onClick={() => setQty(i, l.quantity - 1)} className="px-2 py-1.5 hover:bg-gray-50"><Minus size={13} /></button>
                              <input type="number" min={1} value={l.quantity} onChange={(e) => setQty(i, Number(e.target.value))} className="w-16 text-center border-x border-gray-200 py-1.5 text-sm focus:outline-none" />
                              <button type="button" onClick={() => setQty(i, l.quantity + 1)} className="px-2 py-1.5 hover:bg-gray-50"><Plus size={13} /></button>
                            </div>
                            <span className="w-24 text-right text-sm font-semibold">{q ? formatPrice(q.lineTotal) : "—"}</span>
                            <button type="button" onClick={() => remove(i)} className="p-1.5 text-gray-400 hover:text-red-500" title="Remove"><Trash2 size={15} /></button>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                  {quoteError && <p className="mt-2 text-sm text-red-600">{quoteError}</p>}
                  <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
                    <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} placeholder="Note for us (optional), e.g. needed by a date" className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
                    <div className="text-right space-y-2">
                      <p className="text-sm text-gray-600">Estimated value <span className="font-bold text-gray-900">{formatPrice(total)}</span> <span className="text-xs text-gray-400">excl. GST</span></p>
                      <button type="button" onClick={send} disabled={sending || !!quoteError} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-primary-600 text-white text-sm font-semibold hover:bg-primary-700 disabled:opacity-50">
                        <Send size={15} /> {sending ? "Sending…" : "Send back-order request"}
                      </button>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-gray-400">The final price is the one on the order when it&apos;s created; it can differ from the estimate if prices change.</p>
                </>
              )}
            </div>

            {/* Past requests */}
            <h2 className="text-xl font-semibold mb-3">My requests</h2>
            {list === null ? (
              <p className="text-sm text-gray-500">Loading…</p>
            ) : list.length === 0 ? (
              <div className="card-base-static p-6 text-sm text-gray-500">No back-order requests yet.</div>
            ) : (
              <div className="space-y-4">
                {list.map((b) => (
                  <div key={b.id} className="card-base-static p-5">
                    <div className="flex flex-wrap items-center gap-2 mb-3">
                      <span className="font-mono text-sm font-semibold text-gray-900">{b.number}</span>
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS[b.status].cls}`}>{STATUS[b.status].label}</span>
                      <span className="text-xs text-gray-500">sent {new Date(b.createdAt).toLocaleDateString()}</span>
                      <span className="ml-auto text-sm text-gray-600">Est. {formatPrice(b.requestedTotal)}</span>
                    </div>
                    <ul className="text-sm text-gray-700 space-y-1">
                      {b.items.map((i) => (
                        <li key={i.id} className="flex justify-between gap-3">
                          <span className="min-w-0 truncate">{i.title}{i.variantLabel ? ` (${i.variantLabel})` : ""} × {i.quantity}</span>
                          <span className="text-gray-500 shrink-0">{formatPrice(i.requestedUnitPrice)} / unit</span>
                        </li>
                      ))}
                    </ul>
                    {b.note && <p className="mt-2 text-xs text-gray-500">Your note: {b.note}</p>}
                    {b.adminComment && <p className="mt-1 text-xs text-gray-700">Our note: {b.adminComment}</p>}
                    <div className="mt-3 flex items-center gap-3">
                      {b.order && <Link href={`/orders/${b.order.id}`} className="text-sm font-medium text-primary-600 hover:underline">View order #{b.order.orderNumber.slice(0, 8).toUpperCase()} →</Link>}
                      {b.status === "REQUESTED" && (
                        <button type="button" onClick={() => cancel(b)} disabled={busyId === b.id} className="text-sm text-gray-500 hover:text-red-600 disabled:opacity-50">{busyId === b.id ? "Cancelling…" : "Cancel request"}</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  )
}
