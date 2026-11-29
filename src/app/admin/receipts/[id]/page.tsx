"use client"

import { Suspense, useEffect, useState } from "react"
import { useParams, useSearchParams } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, Printer, Package } from "lucide-react"
import { useSetting } from "@/lib/settings/SiteSettingsProvider"
import type { PaymentMethod, Receipt } from "@/components/admin/ReceiptForm"

const money = (v: number) => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)
const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"]
const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]
function smallWords(n: number): string { if (n < 20) return ones[n]; if (n < 100) return `${tens[Math.floor(n / 10)]} ${ones[n % 10]}`.trim(); return `${ones[Math.floor(n / 100)]} Hundred ${smallWords(n % 100)}`.trim() }
function amountInWords(value: number) {
  let n = Math.floor(Math.abs(value)); if (!n) return "Zero Rupees Only"
  const parts: string[] = []; const groups: [number, string][] = [[10000000, "Crore"], [100000, "Lakh"], [1000, "Thousand"]]
  for (const [size, label] of groups) if (n >= size) { parts.push(`${smallWords(Math.floor(n / size))} ${label}`); n %= size }
  if (n) parts.push(smallWords(n)); return `${parts.join(" ")} Rupees Only`
}
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
const orderLabel = (o: { invoiceNumber: string | null; orderNumber: string }) => o.invoiceNumber || `#${o.orderNumber.slice(0, 8).toUpperCase()}`

function ReceiptView() {
  const { id } = useParams<{ id: string }>()
  const search = useSearchParams()
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [methods, setMethods] = useState<PaymentMethod[]>([])
  const [loading, setLoading] = useState(true)
  const siteName = useSetting("siteName", "Wholesale Center")
  const logoUrl = useSetting("logoUrl", "")
  const address = useSetting("businessAddress", "")
  const gstin = useSetting("businessGstin", "")
  const phone = useSetting("contactPhone", "")
  const email = useSetting("contactEmail", "")

  useEffect(() => {
    const h = { Authorization: `Bearer ${localStorage.getItem("token") || ""}` }
    Promise.all([
      fetch(`/api/receipts/${id}`, { headers: h }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/receipts/methods?all=true", { headers: h }).then((r) => r.json()).catch(() => []),
    ]).then(([r, m]) => { setReceipt(r); setMethods(Array.isArray(m) ? m : []) }).finally(() => setLoading(false))
  }, [id])

  // "Download" opens this page with ?print=1: the browser's print dialog lets the admin save it as a PDF.
  useEffect(() => {
    if (receipt && search.get("print") === "1") { const t = setTimeout(() => window.print(), 600); return () => clearTimeout(t) }
  }, [receipt, search])

  if (loading) return <div className="min-h-[50vh] grid place-items-center"><div className="h-10 w-10 animate-spin rounded-full border-2 border-gray-200 border-b-primary-600" /></div>
  if (!receipt) return <div className="min-h-[50vh] grid place-items-center text-center"><div><Package className="mx-auto text-gray-300" size={40} /><p className="mt-3 text-gray-500">Receipt not found</p><Link href="/admin/receipts" className="text-primary-600">Back to receipts</Link></div></div>

  const methodLabel = methods.find((m) => m.code === receipt.method)?.label || receipt.method.replace(/_/g, " ")
  const reversed = receipt.status === "REVERSED"
  const c = receipt.user

  return (
    <div className="space-y-4">
      <style>{`
        @page { size: A4; margin: 10mm; }
        @media print { header, aside, nav, .no-print { display: none !important } body { background: #fff !important } .receipt-sheet { box-shadow: none !important; margin: 0 !important; width: 100% !important } }
      `}</style>
      <div className="no-print flex items-center justify-between">
        <Link href="/admin/receipts" className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 dark:text-gray-400 hover:text-primary-600"><ArrowLeft size={16} /> Back to receipts</Link>
        <button onClick={() => window.print()} className="inline-flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 text-sm"><Printer size={16} /> Print / Save PDF</button>
      </div>

      <article className="receipt-sheet relative mx-auto w-full max-w-[794px] bg-white text-black p-8 shadow-lg border border-gray-100" style={{ fontFamily: "Arial, Helvetica, sans-serif", fontSize: 13 }}>
        {reversed && <div className="pointer-events-none absolute inset-0 grid place-items-center"><span className="-rotate-12 border-4 border-red-500/60 text-red-500/60 text-6xl font-black tracking-widest px-6 py-2 rounded-lg">REVERSED</span></div>}

        <div className="flex items-start justify-between gap-6 border-b-2 border-black pb-4">
          <div className="flex gap-3">
            {logoUrl ? <img src={logoUrl} alt="" className="h-14 w-28 object-contain object-left" /> : null}
            <div>
              <h1 className="text-lg font-bold">{siteName}</h1>
              {address && <p className="max-w-[300px] whitespace-pre-line">{address}</p>}
              {gstin && <p>GSTIN: <b>{gstin}</b></p>}
              {(phone || email) && <p>{[phone, email].filter(Boolean).join(" · ")}</p>}
            </div>
          </div>
          <div className="text-right">
            <h2 className="text-xl font-bold tracking-wide">PAYMENT RECEIPT</h2>
            <p className="mt-1">Receipt No: <b>{receipt.receiptNumber}</b></p>
            <p>Date: <b>{fmtDate(receipt.receivedAt)}</b></p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-6 py-4 border-b border-gray-300">
          <div>
            <p className="text-gray-500 text-xs uppercase tracking-wide">Received from</p>
            <p className="font-bold text-[15px]">{c.companyName || `${c.firstName} ${c.lastName}`}</p>
            {c.companyName && <p>{c.firstName} {c.lastName}</p>}
            <p>{c.email}</p>
            {c.phone && <p>{c.phone}</p>}
            {c.gstin && <p>GSTIN: <b>{c.gstin}</b></p>}
          </div>
          <div>
            <p className="text-gray-500 text-xs uppercase tracking-wide">Payment details</p>
            <p>Method: <b>{methodLabel}</b></p>
            {receipt.reference && <p>Reference: <b>{receipt.reference}</b></p>}
            {receipt.note && <p>Note: {receipt.note}</p>}
          </div>
        </div>

        <div className="py-4 border-b border-gray-300">
          <p className="text-gray-500 text-xs uppercase tracking-wide">Amount received</p>
          <p className="text-3xl font-bold">₹ {money(receipt.amount)}</p>
          <p className="italic">{amountInWords(receipt.amount)}</p>
        </div>

        <div className="py-4">
          <p className="font-bold mb-2">Applied to</p>
          {receipt.allocations.length === 0 ? (
            <p className="text-gray-600">Not allocated to any order. Held as an advance on the customer&apos;s account.</p>
          ) : (
            <table className="w-full border-collapse text-[13px]">
              <thead><tr className="border-y border-black text-left"><th className="py-1.5 pr-3">Order / Invoice</th><th className="py-1.5 pr-3">Order date</th><th className="py-1.5 pr-3 text-right">Order total</th><th className="py-1.5 text-right">Applied</th></tr></thead>
              <tbody>
                {receipt.allocations.map((a) => (
                  <tr key={a.id} className="border-b border-gray-200"><td className="py-1.5 pr-3 font-medium">{orderLabel(a)}</td><td className="py-1.5 pr-3">{fmtDate(a.orderDate)}</td><td className="py-1.5 pr-3 text-right">₹ {money(a.orderTotal)}</td><td className="py-1.5 text-right font-medium">₹ {money(a.amount)}</td></tr>
                ))}
                {receipt.unallocated > 0 && <tr className="border-b border-gray-200"><td colSpan={3} className="py-1.5 pr-3 text-gray-600">Advance held on account</td><td className="py-1.5 text-right">₹ {money(receipt.unallocated)}</td></tr>}
              </tbody>
            </table>
          )}
        </div>

        {reversed && (
          <p className="mt-2 text-red-600">Reversed on {receipt.reversedAt ? fmtDate(receipt.reversedAt) : ""}{receipt.reverseReason ? `: ${receipt.reverseReason}` : ""}</p>
        )}

        <div className="mt-12 flex items-end justify-between">
          <p className="text-[11px] uppercase text-gray-500">This is a computer-generated receipt</p>
          <div className="text-right"><p className="font-bold">for {siteName}</p><p className="mt-8">Authorised Signatory</p></div>
        </div>
      </article>
    </div>
  )
}

export default function ReceiptDetailPage() {
  return (
    <Suspense fallback={null}>
      <ReceiptView />
    </Suspense>
  )
}
