"use client"

import { useEffect, useMemo, useState } from "react"
import { X, Plus, Wand2, Paperclip, Search } from "lucide-react"
import { FormField } from "@/components/admin/FormField"
import { formatPrice } from "@/lib/utils"

export interface PaymentMethod { id: string; code: string; label: string; isActive: boolean; isSystem: boolean }
export interface ReceiptAllocation { id: string; amount: number; orderId: string; orderNumber: string; invoiceNumber: string | null; orderTotal: number; orderDate: string }
export interface Receipt {
  id: string
  receiptNumber: string
  userId: string
  user: { id: string; firstName: string; lastName: string; email: string; phone?: string | null; companyName?: string | null; gstin?: string | null }
  amount: number
  method: string
  reference: string | null
  receivedAt: string
  note: string | null
  proofUrl: string | null
  proofName: string | null
  status: "ACTIVE" | "REVERSED"
  reversedAt: string | null
  reverseReason: string | null
  createdAt: string
  allocated: number
  unallocated: number
  allocations: ReceiptAllocation[]
}
interface OpenOrder { id: string; orderNumber: string; invoiceNumber: string | null; createdAt: string; total: number; paid: number; balance: number; allocated: number }
export interface Customer { id: string; firstName: string; lastName: string; email: string; companyName?: string | null }

const inputCls = "px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
const authHeader = () => ({ Authorization: `Bearer ${typeof window !== "undefined" ? localStorage.getItem("token") || "" : ""}` })
const round2 = (n: number) => Math.round(n * 100) / 100
const orderLabel = (o: { invoiceNumber: string | null; orderNumber: string }) => o.invoiceNumber || `#${o.orderNumber.slice(0, 8).toUpperCase()}`
const customerName = (c: { firstName: string; lastName: string }) => `${c.firstName} ${c.lastName}`.trim()
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const dateStr = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }

/** Create a receipt for a customer, or edit an existing one, and split it across the customer's open orders. */
export default function ReceiptForm({
  receipt,
  methods,
  onMethodsChanged,
  onClose,
  onSaved,
  presetCustomer,
  presetOrderId,
}: {
  receipt?: Receipt | null
  /** Opened from an order: the customer is fixed... */
  presetCustomer?: Customer | null
  /** ...and this order is listed first and pre-filled with its balance. */
  presetOrderId?: string
  methods: PaymentMethod[]
  onMethodsChanged: () => void
  onClose: () => void
  onSaved: (r: Receipt) => void
}) {
  const isEdit = !!receipt
  const [customer, setCustomer] = useState<Customer | null>(receipt ? { ...receipt.user } : presetCustomer || null)
  const [query, setQuery] = useState("")
  const [hits, setHits] = useState<Customer[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [amount, setAmount] = useState(receipt ? String(receipt.amount) : "")
  const [method, setMethod] = useState(receipt?.method || "BANK_TRANSFER")
  const [reference, setReference] = useState(receipt?.reference || "")
  const [receivedAt, setReceivedAt] = useState(receipt ? dateStr(receipt.receivedAt) : todayStr())
  const [note, setNote] = useState(receipt?.note || "")
  const [proof, setProof] = useState<File | null>(null)
  const [removeProof, setRemoveProof] = useState(false)
  const [openOrders, setOpenOrders] = useState<OpenOrder[]>([])
  const [loadingOrders, setLoadingOrders] = useState(false)
  const [alloc, setAlloc] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [newMethod, setNewMethod] = useState<string | null>(null)

  // Customer search (debounced), only when creating.
  useEffect(() => {
    if (isEdit || !pickerOpen) return
    const t = setTimeout(() => {
      fetch(`/api/users?search=${encodeURIComponent(query)}&take=8`, { headers: authHeader() })
        .then((r) => r.json())
        .then((d) => setHits(d.users || []))
        .catch(() => setHits([]))
    }, 250)
    return () => clearTimeout(t)
  }, [query, pickerOpen, isEdit])

  // The customer's orders that can take payment (an edited receipt's own allocations are counted as still open).
  useEffect(() => {
    if (!customer) { setOpenOrders([]); return }
    let cancelled = false
    setLoadingOrders(true)
    fetch(`/api/receipts/open-orders/${customer.id}${receipt ? `?excludeReceiptId=${receipt.id}` : ""}`, { headers: authHeader() })
      .then((r) => r.json())
      .then((list: OpenOrder[]) => {
        if (cancelled) return
        const rows = Array.isArray(list) ? list : []
        // The order this was opened from comes first.
        if (presetOrderId) rows.sort((a, b) => (a.id === presetOrderId ? -1 : b.id === presetOrderId ? 1 : 0))
        setOpenOrders(rows)
        if (receipt) {
          const init: Record<string, string> = {}
          for (const a of receipt.allocations) init[a.orderId] = String(a.amount)
          setAlloc(init)
        } else {
          const here = presetOrderId ? rows.find((o) => o.id === presetOrderId) : null
          if (here && here.balance > 0) {
            setAlloc({ [here.id]: String(here.balance) })
            setAmount((a) => a || String(here.balance))
          } else setAlloc({})
        }
      })
      .catch(() => !cancelled && setOpenOrders([]))
      .finally(() => !cancelled && setLoadingOrders(false))
    return () => { cancelled = true }
  }, [customer?.id, receipt?.id])

  const total = round2(Number(amount) || 0)
  const allocated = round2(Object.values(alloc).reduce((s, v) => s + (Number(v) || 0), 0))
  const left = round2(total - allocated)
  const activeMethods = useMemo(() => methods.filter((m) => m.isActive || m.code === receipt?.method), [methods, receipt?.method])

  const autoAllocate = () => {
    let remaining = total
    const next: Record<string, string> = {}
    for (const o of openOrders) { // oldest first
      if (remaining <= 0) break
      const take = round2(Math.min(remaining, o.balance))
      if (take > 0) { next[o.id] = String(take); remaining = round2(remaining - take) }
    }
    setAlloc(next)
  }

  const setOne = (o: OpenOrder, v: string) => setAlloc((prev) => ({ ...prev, [o.id]: v }))
  const fillOne = (o: OpenOrder) => {
    const others = round2(allocated - (Number(alloc[o.id]) || 0))
    const take = round2(Math.max(0, Math.min(o.balance, total - others)))
    setAlloc((prev) => ({ ...prev, [o.id]: take > 0 ? String(take) : "" }))
  }

  const addMethod = async () => {
    const label = (newMethod || "").trim()
    if (!label) { setNewMethod(null); return }
    const res = await fetch("/api/receipts/methods", { method: "POST", headers: { ...authHeader(), "Content-Type": "application/json" }, body: JSON.stringify({ label }) })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) { setError(Array.isArray(d.message) ? d.message.join(", ") : d.message || "Could not add the method"); return }
    onMethodsChanged()
    setMethod(d.code)
    setNewMethod(null)
    setError("")
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    if (!customer) return setError("Choose the customer")
    if (!(total > 0)) return setError("Enter an amount greater than 0")
    if (left < -0.004) return setError(`You allocated ₹${allocated.toLocaleString("en-IN")}, which is more than the receipt amount`)
    const fd = new FormData()
    if (!isEdit) fd.append("userId", customer.id)
    fd.append("amount", String(total))
    fd.append("method", method)
    fd.append("reference", reference)
    fd.append("receivedAt", receivedAt)
    fd.append("note", note)
    if (proof) fd.append("proof", proof)
    if (removeProof) fd.append("removeProof", "true")
    fd.append("allocations", JSON.stringify(Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([orderId, v]) => ({ orderId, amount: Number(v) }))))
    setSaving(true)
    try {
      const res = await fetch(isEdit ? `/api/receipts/${receipt!.id}` : "/api/receipts", { method: isEdit ? "PUT" : "POST", headers: authHeader(), body: fd })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(Array.isArray(d.message) ? d.message.join(", ") : d.message || `Server returned ${res.status}`)
      onSaved(d)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the receipt")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" onClick={onClose}>
      <form onSubmit={submit} noValidate onClick={(e) => e.stopPropagation()} className="bg-white dark:bg-gray-900 rounded-xl shadow-xl w-full max-w-3xl my-8 p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{isEdit ? `Edit receipt ${receipt!.receiptNumber}` : "New receipt"}</h3>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300" aria-label="Close"><X size={18} /></button>
        </div>

        {/* Customer */}
        <FormField label="Customer" required>
          {isEdit || customer ? (
            <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50 text-sm">
              <span className="text-gray-900 dark:text-gray-100"><b>{customerName(customer!)}</b>{customer!.companyName ? ` · ${customer!.companyName}` : ""} <span className="text-gray-500">({customer!.email})</span></span>
              {!isEdit && !presetCustomer && <button type="button" onClick={() => { setCustomer(null); setQuery(""); setPickerOpen(true) }} className="text-xs text-primary-600 hover:underline">Change</button>}
            </div>
          ) : (
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={15} />
              <input autoFocus value={query} onChange={(e) => { setQuery(e.target.value); setPickerOpen(true) }} onFocus={() => setPickerOpen(true)} placeholder="Search customer by name, email or company…" className={`${inputCls} w-full pl-9`} />
              {pickerOpen && (
                <div className="absolute z-10 mt-1 w-full max-h-60 overflow-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg">
                  {hits.length === 0 ? <p className="px-3 py-2 text-sm text-gray-500">No customers found</p> : hits.map((h) => (
                    <button key={h.id} type="button" onClick={() => { setCustomer(h); setPickerOpen(false) }} className="block w-full text-left px-3 py-2 text-sm hover:bg-gray-50 dark:hover:bg-gray-800">
                      <span className="font-medium text-gray-900 dark:text-gray-100">{customerName(h)}</span>{h.companyName ? <span className="text-gray-500"> · {h.companyName}</span> : null}
                      <span className="block text-xs text-gray-500">{h.email}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </FormField>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Amount received (Rs.)" required>
            <input type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" className={inputCls} />
          </FormField>
          <FormField label="Date received" required>
            <input type="date" max={todayStr()} value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} className={inputCls} />
          </FormField>
          <FormField label="Payment method" required>
            {newMethod === null ? (
              <div className="flex gap-2">
                <select value={method} onChange={(e) => (e.target.value === "__new" ? setNewMethod("") : setMethod(e.target.value))} className={`${inputCls} flex-1`}>
                  {activeMethods.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
                  <option value="__new">+ Add new method…</option>
                </select>
              </div>
            ) : (
              <div className="flex gap-2">
                <input autoFocus value={newMethod} onChange={(e) => setNewMethod(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addMethod() } }} placeholder="e.g. Paytm, NEFT, Demand Draft" className={`${inputCls} flex-1`} />
                <button type="button" onClick={addMethod} className="px-3 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700">Add</button>
                <button type="button" onClick={() => setNewMethod(null)} className="px-3 py-2 text-gray-600 dark:text-gray-400 rounded-lg text-sm hover:bg-gray-50 dark:hover:bg-gray-800">Cancel</button>
              </div>
            )}
          </FormField>
          <FormField label="Reference" hint="UTR / transaction id / cheque number">
            <input value={reference} onChange={(e) => setReference(e.target.value)} className={inputCls} />
          </FormField>
          <FormField label="Note" className="sm:col-span-2">
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" className={inputCls} />
          </FormField>
          <FormField label="Proof" hint="Optional: screenshot or PDF (max 5 MB)" className="sm:col-span-2">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-gray-300 dark:border-gray-600 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300">
                <Paperclip size={14} /> {proof ? proof.name : "Choose file"}
                <input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => { setProof(e.target.files?.[0] || null); setRemoveProof(false) }} />
              </label>
              {receipt?.proofUrl && !proof && !removeProof && (
                <span className="text-gray-600 dark:text-gray-400">Current: <a href={receipt.proofUrl} target="_blank" rel="noreferrer" className="text-primary-600 hover:underline">{receipt.proofName || "proof"}</a> <button type="button" onClick={() => setRemoveProof(true)} className="ml-1 text-red-600 hover:underline">remove</button></span>
              )}
              {removeProof && <span className="text-amber-600">Proof will be removed</span>}
            </div>
          </FormField>
        </div>

        {/* Allocation */}
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h4 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Allocate to orders</h4>
              <p className="text-xs text-gray-500 dark:text-gray-400">Choose which orders this payment settles. Anything left over stays on the customer&apos;s account as an advance.</p>
            </div>
            <button type="button" onClick={autoAllocate} disabled={!customer || !(total > 0) || openOrders.length === 0} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-primary-200 text-primary-700 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/20 disabled:opacity-40">
              <Wand2 size={13} /> Auto-allocate (oldest first)
            </button>
          </div>
          {!customer ? (
            <p className="text-sm text-gray-500 py-3">Choose a customer to see their open orders.</p>
          ) : loadingOrders ? (
            <p className="text-sm text-gray-500 py-3">Loading orders…</p>
          ) : openOrders.length === 0 ? (
            <p className="text-sm text-gray-500 py-3">This customer has no unpaid orders. The whole amount will be kept on account.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
                    <th className="py-1.5 pr-3 font-medium">Order</th><th className="py-1.5 pr-3 font-medium">Date</th>
                    <th className="py-1.5 pr-3 font-medium text-right">Total</th><th className="py-1.5 pr-3 font-medium text-right">Balance due</th>
                    <th className="py-1.5 font-medium text-right">Allocate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {openOrders.map((o) => {
                    const v = Number(alloc[o.id]) || 0
                    const over = v > o.balance + 0.004
                    return (
                      <tr key={o.id}>
                        <td className="py-2 pr-3 font-medium text-gray-900 dark:text-gray-100">{orderLabel(o)}{o.id === presetOrderId && <span className="ml-1.5 rounded bg-primary-50 dark:bg-primary-900/30 px-1.5 py-0.5 text-[10px] font-semibold text-primary-700 dark:text-primary-400">This order</span>}</td>
                        <td className="py-2 pr-3 text-gray-600 dark:text-gray-400">{new Date(o.createdAt).toLocaleDateString("en-IN")}</td>
                        <td className="py-2 pr-3 text-right text-gray-600 dark:text-gray-400">{formatPrice(o.total)}</td>
                        <td className="py-2 pr-3 text-right text-gray-900 dark:text-gray-100">{formatPrice(o.balance)}</td>
                        <td className="py-2 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button type="button" onClick={() => fillOne(o)} className="text-[11px] text-primary-600 hover:underline">max</button>
                            <input type="number" step="0.01" min="0" value={alloc[o.id] ?? ""} onChange={(e) => setOne(o, e.target.value)} placeholder="0" className={`${inputCls} w-28 py-1.5 text-right ${over ? "border-red-400" : ""}`} />
                          </div>
                          {over && <p className="text-[11px] text-red-600 mt-0.5">Only {formatPrice(o.balance)} is due</p>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-3 flex flex-wrap justify-end gap-x-6 gap-y-1 text-sm border-t border-gray-100 dark:border-gray-800 pt-3">
            <span className="text-gray-600 dark:text-gray-400">Received: <b className="text-gray-900 dark:text-gray-100">{formatPrice(total)}</b></span>
            <span className="text-gray-600 dark:text-gray-400">Allocated: <b className="text-gray-900 dark:text-gray-100">{formatPrice(allocated)}</b></span>
            <span className={left < -0.004 ? "text-red-600" : "text-gray-600 dark:text-gray-400"}>Left on account: <b>{formatPrice(Math.max(0, left))}</b></span>
          </div>
        </div>

        {error && <p className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 rounded-lg px-3 py-2">{error}</p>}

        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="px-4 py-2 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800/50 rounded-lg text-sm">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 text-sm disabled:opacity-50 inline-flex items-center gap-2">
            {!isEdit && <Plus size={15} />}{saving ? "Saving…" : isEdit ? "Save changes" : "Create receipt"}
          </button>
        </div>
      </form>
    </div>
  )
}
