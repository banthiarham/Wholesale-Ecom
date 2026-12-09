"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Suspense } from "react"
import { Search, Plus, Download, Eye, Edit, Undo2, X, FileSpreadsheet } from "lucide-react"
import * as XLSX from "xlsx"
import { saveAs } from "file-saver"
import { formatPrice } from "@/lib/utils"
import UsersTabs from "@/components/admin/UsersTabs"
import ReceiptForm, { PaymentMethod, Receipt } from "@/components/admin/ReceiptForm"
import { SkeletonTable } from "@/components/admin/Skeleton"

const authHeader = () => ({ Authorization: `Bearer ${localStorage.getItem("token") || ""}` })
const PAGE = 25
const customerName = (c: { firstName: string; lastName: string }) => `${c.firstName} ${c.lastName}`.trim()
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
const inputCls = "px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"

function ReceiptsContent() {
  const params = useSearchParams()
  const [receipts, setReceipts] = useState<Receipt[]>([])
  const [total, setTotal] = useState(0)
  const [activeTotal, setActiveTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [q, setQ] = useState("")
  const [debouncedQ, setDebouncedQ] = useState("")
  const [status, setStatus] = useState("")
  const [method, setMethod] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [methods, setMethods] = useState<PaymentMethod[]>([])
  const [form, setForm] = useState<{ receipt: Receipt | null } | null>(null)
  const [reversing, setReversing] = useState<Receipt | null>(null)
  const [reason, setReason] = useState("")
  const [reverseError, setReverseError] = useState("")
  const [busy, setBusy] = useState(false)
  const userId = params.get("userId") || ""

  useEffect(() => { const t = setTimeout(() => { setDebouncedQ(q); setPage(1) }, 300); return () => clearTimeout(t) }, [q])

  const loadMethods = useCallback(() => {
    fetch("/api/receipts/methods?all=true", { headers: authHeader() }).then((r) => r.json()).then((d) => Array.isArray(d) && setMethods(d)).catch(() => {})
  }, [])
  useEffect(() => { loadMethods() }, [loadMethods])

  const buildQuery = useCallback((skip: number, take: number) => {
    const p = new URLSearchParams()
    if (debouncedQ) p.set("q", debouncedQ)
    if (status) p.set("status", status)
    if (method) p.set("method", method)
    if (from) p.set("from", from)
    if (to) p.set("to", to)
    if (userId) p.set("userId", userId)
    p.set("skip", String(skip)); p.set("take", String(take))
    return p.toString()
  }, [debouncedQ, status, method, from, to, userId])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/receipts?${buildQuery((page - 1) * PAGE, PAGE)}`, { headers: authHeader() })
      const d = await res.json()
      setReceipts(d.receipts || []); setTotal(d.total || 0); setActiveTotal(d.activeTotal || 0)
    } catch (e) { console.error(e) } finally { setLoading(false) }
  }, [buildQuery, page])
  useEffect(() => { load() }, [load])
  useEffect(() => { setPage(1) }, [status, method, from, to])

  const methodLabel = (code: string) => methods.find((m) => m.code === code)?.label || code.replace(/_/g, " ")
  const lastPage = Math.max(1, Math.ceil(total / PAGE))

  const exportExcel = async () => {
    const res = await fetch(`/api/receipts?${buildQuery(0, 200)}`, { headers: authHeader() })
    const d = await res.json()
    const rows = (d.receipts as Receipt[]).map((r) => ({
      "Receipt No": r.receiptNumber,
      Date: fmtDate(r.receivedAt),
      Customer: customerName(r.user),
      Company: r.user.companyName || "",
      Method: methodLabel(r.method),
      Reference: r.reference || "",
      Amount: r.amount,
      "Allocated to orders": r.allocated,
      "On account": r.unallocated,
      Orders: r.allocations.map((a) => `${a.invoiceNumber || "#" + a.orderNumber.slice(0, 8).toUpperCase()} (${a.amount})`).join("; "),
      Status: r.status,
      Note: r.note || "",
    }))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Receipts")
    const out = XLSX.write(wb, { bookType: "xlsx", type: "array" })
    saveAs(new Blob([out], { type: "application/octet-stream" }), `receipts-${new Date().toISOString().slice(0, 10)}.xlsx`)
  }

  const doReverse = async () => {
    if (!reversing) return
    if (!reason.trim()) { setReverseError("Give a reason for reversing this receipt"); return }
    setBusy(true); setReverseError("")
    try {
      const res = await fetch(`/api/receipts/${reversing.id}/reverse`, { method: "POST", headers: { ...authHeader(), "Content-Type": "application/json" }, body: JSON.stringify({ reason }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(Array.isArray(d.message) ? d.message.join(", ") : d.message || "Could not reverse the receipt")
      setReversing(null); setReason(""); load()
    } catch (e) { setReverseError(e instanceof Error ? e.message : "Could not reverse the receipt") } finally { setBusy(false) }
  }

  return (
    <div className="space-y-4">
      <UsersTabs />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-500" size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search receipt no, customer or reference…" className={`${inputCls} pl-9 w-80`} />
        </div>
        <div className="flex gap-3">
          <button onClick={exportExcel} className="flex items-center gap-2 px-4 py-2 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800/50 transition text-sm"><FileSpreadsheet size={16} /> Export</button>
          <button onClick={() => setForm({ receipt: null })} className="flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition text-sm"><Plus size={16} /> New Receipt</button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <select value={status} onChange={(e) => setStatus(e.target.value)} className={inputCls}>
          <option value="">All statuses</option><option value="ACTIVE">Active</option><option value="REVERSED">Reversed</option>
        </select>
        <select value={method} onChange={(e) => setMethod(e.target.value)} className={inputCls}>
          <option value="">All methods</option>
          {methods.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
        </select>
        <label className="flex items-center gap-2 text-gray-600 dark:text-gray-400">From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} /></label>
        <label className="flex items-center gap-2 text-gray-600 dark:text-gray-400">To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} /></label>
        {(status || method || from || to || userId) && (
          <button onClick={() => { setStatus(""); setMethod(""); setFrom(""); setTo(""); if (userId) window.history.replaceState(null, "", "/admin/receipts"); setPage(1); load() }} className="text-xs text-primary-600 hover:underline">Clear filters</button>
        )}
        <span className="ml-auto text-gray-600 dark:text-gray-400">{total} receipt{total === 1 ? "" : "s"} · Active total <b className="text-gray-900 dark:text-gray-100">{formatPrice(activeTotal)}</b></span>
      </div>

      {loading ? (
        <SkeletonTable rows={6} cols={8} />
      ) : receipts.length === 0 ? (
        <div className="bg-white dark:bg-gray-900 rounded-lg border border-gray-100 dark:border-gray-800 p-12 text-center text-gray-600 dark:text-gray-400">
          No receipts found. <button onClick={() => setForm({ receipt: null })} className="text-primary-600 hover:underline">Create the first one</button>.
        </div>
      ) : (
        <div className="admin-card-static overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-800/50 border-b border-gray-100 dark:border-gray-800">
                <tr className="text-left text-gray-600 dark:text-gray-400">
                  <th className="px-4 py-3 font-medium">Receipt</th>
                  <th className="px-4 py-3 font-medium">Customer</th>
                  <th className="px-4 py-3 font-medium">Method</th>
                  <th className="px-4 py-3 font-medium text-right">Amount</th>
                  <th className="px-4 py-3 font-medium">Allocated to</th>
                  <th className="px-4 py-3 font-medium text-right">On account</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
                {receipts.map((r) => (
                  <tr key={r.id} className={`hover:bg-gray-50 dark:hover:bg-gray-800/50 transition ${r.status === "REVERSED" ? "opacity-60" : ""}`}>
                    <td className="px-4 py-3">
                      <Link href={`/admin/receipts/${r.id}`} className="font-medium text-primary-600 dark:text-primary-400 hover:underline">{r.receiptNumber}</Link>
                      <p className="text-xs text-gray-500 dark:text-gray-400">{fmtDate(r.receivedAt)}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-gray-900 dark:text-gray-100">{customerName(r.user)}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">{r.user.companyName || r.user.email}</p>
                    </td>
                    <td className="px-4 py-3 text-gray-700 dark:text-gray-300">
                      {methodLabel(r.method)}
                      {r.reference && <p className="text-xs text-gray-500 dark:text-gray-400">Ref {r.reference}</p>}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-gray-900 dark:text-gray-100">{formatPrice(r.amount)}</td>
                    <td className="px-4 py-3 text-xs text-gray-600 dark:text-gray-400">
                      {r.allocations.length === 0 ? "—" : r.allocations.map((a) => <div key={a.id}>{a.invoiceNumber || `#${a.orderNumber.slice(0, 8).toUpperCase()}`}: {formatPrice(a.amount)}</div>)}
                    </td>
                    <td className="px-4 py-3 text-right text-gray-700 dark:text-gray-300">{r.unallocated > 0 ? formatPrice(r.unallocated) : "—"}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${r.status === "ACTIVE" ? "bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400" : "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400"}`}>{r.status === "ACTIVE" ? "Active" : "Reversed"}</span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Link href={`/admin/receipts/${r.id}`} title="View" className="p-1.5 text-gray-400 hover:text-primary-600 rounded hover:bg-primary-50 dark:hover:bg-primary-900/30"><Eye size={16} /></Link>
                        <Link href={`/admin/receipts/${r.id}?print=1`} target="_blank" title="Download / print" className="p-1.5 text-gray-400 hover:text-primary-600 rounded hover:bg-primary-50 dark:hover:bg-primary-900/30"><Download size={16} /></Link>
                        {r.status === "ACTIVE" && <button onClick={() => setForm({ receipt: r })} title="Edit / allocate" className="p-1.5 text-gray-400 hover:text-primary-600 rounded hover:bg-primary-50 dark:hover:bg-primary-900/30"><Edit size={16} /></button>}
                        {r.status === "ACTIVE" && <button onClick={() => { setReversing(r); setReason(""); setReverseError("") }} title="Reverse" className="p-1.5 text-gray-400 hover:text-red-600 rounded hover:bg-red-50 dark:hover:bg-red-900/20"><Undo2 size={16} /></button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {lastPage > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 dark:border-gray-800 text-sm text-gray-600 dark:text-gray-400">
              <span>Page {page} of {lastPage}</span>
              <div className="flex gap-2">
                <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="px-3 py-1.5 border border-gray-200 dark:border-gray-700 rounded-lg disabled:opacity-40">Previous</button>
                <button disabled={page >= lastPage} onClick={() => setPage(page + 1)} className="px-3 py-1.5 border border-gray-200 dark:border-gray-700 rounded-lg disabled:opacity-40">Next</button>
              </div>
            </div>
          )}
        </div>
      )}

      {form && (
        <ReceiptForm
          receipt={form.receipt}
          methods={methods}
          onMethodsChanged={loadMethods}
          onClose={() => setForm(null)}
          onSaved={() => { setForm(null); load() }}
        />
      )}

      {reversing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setReversing(null)}>
          <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl w-full max-w-md p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Reverse {reversing.receiptNumber}?</h3>
              <button onClick={() => setReversing(null)} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
            </div>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              The receipt of <b>{formatPrice(reversing.amount)}</b> from {customerName(reversing.user)} stays on record but stops counting: the orders it paid become unpaid again and the customer is told. This can&apos;t be undone — record a new receipt if needed.
            </p>
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required)" rows={3} className={`${inputCls} w-full resize-none`} />
            {reverseError && <p className="text-sm text-red-600">{reverseError}</p>}
            <div className="flex justify-end gap-3">
              <button onClick={() => setReversing(null)} className="px-4 py-2 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800/50 rounded-lg text-sm">Cancel</button>
              <button onClick={doReverse} disabled={busy} className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 text-sm disabled:opacity-50">{busy ? "Reversing…" : "Reverse receipt"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default function AdminReceiptsPage() {
  return (
    <Suspense fallback={<SkeletonTable rows={6} cols={8} />}>
      <ReceiptsContent />
    </Suspense>
  )
}
