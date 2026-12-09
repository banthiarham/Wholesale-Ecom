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
/** Dark blue ink of the printed receipt book. */
const INK = "#2e2f73"
/** A filled-in value on a dotted line. */
function Dots({ children }: { children: React.ReactNode }) {
  return <span className="flex-1 min-w-[140px] border-b-2 border-dotted px-2 pb-0.5 not-italic font-semibold text-black" style={{ borderColor: INK }}>{children}</span>
}
function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return <p className="flex items-end gap-2"><span className="shrink-0">{label}</span><Dots>{children}</Dots></p>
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
  const payerName = c.companyName ? `${c.companyName} (${c.firstName} ${c.lastName})`.trim() : `${c.firstName} ${c.lastName}`.trim()
  const againstParts = receipt.allocations.map((a) => `${orderLabel(a)} (₹ ${money(a.amount)})`)
  if (receipt.unallocated > 0) againstParts.push(`On account / advance (₹ ${money(receipt.unallocated)})`)
  const againstText = againstParts.length ? againstParts.join(", ") : "On account / advance"

  return (
    <div className="space-y-4">
      <style>{`
        @page { size: A5 landscape; margin: 6mm; }
        @media print { header, aside, nav, .no-print { display: none !important } body { background: #fff !important } .receipt-sheet { box-shadow: none !important; margin: 0 !important; width: 100% !important; max-width: none !important; padding: 0 !important } * { -webkit-print-color-adjust: exact; print-color-adjust: exact } }
      `}</style>
      <div className="no-print flex items-center justify-between">
        <Link href="/admin/receipts" className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 dark:text-gray-400 hover:text-primary-600"><ArrowLeft size={16} /> Back to receipts</Link>
        <button onClick={() => window.print()} className="inline-flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 text-sm"><Printer size={16} /> Print / Save PDF</button>
      </div>

      <article className="receipt-sheet relative mx-auto w-full max-w-[820px] bg-white p-3 shadow-lg" style={{ fontFamily: "Arial, Helvetica, sans-serif", color: INK }}>
        {reversed && <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center"><span className="-rotate-12 border-4 border-red-500/60 text-red-500/60 text-6xl font-black tracking-widest px-6 py-2 rounded-lg">REVERSED</span></div>}

        {/* Double frame, like the printed receipt book */}
        <div className="border-[3px] p-[3px]" style={{ borderColor: INK }}>
          <div className="border px-6 pt-3 pb-5" style={{ borderColor: INK }}>
            <div className="flex items-start justify-between gap-4 text-[13px] font-semibold">
              <span>{gstin ? <>GSTIN {gstin}</> : null}</span>
              <span className="text-[17px] font-bold tracking-wide">Receipt</span>
              <span>{phone ? <>{phone} (M)</> : null}</span>
            </div>

            <div className="mt-1 flex items-center gap-4">
              {logoUrl ? <img src={logoUrl} alt="" className="h-16 w-16 object-contain shrink-0" /> : <div className="w-16 shrink-0" />}
              <div className="flex-1 text-center">
                <h1 className="text-[30px] leading-tight font-black uppercase tracking-wide">{siteName}</h1>
                {address && <p className="text-[14px] whitespace-pre-line">{address}</p>}
              </div>
              <div className="w-16 shrink-0" />
            </div>

            <div className="mt-3 flex items-end justify-between gap-6 text-[15px]">
              <p>No. <span className="ml-3 text-[26px] font-semibold tracking-wider text-red-600">{receipt.receiptNumber}</span></p>
              <p className="flex items-end gap-2">Dated<Dots>{fmtDate(receipt.receivedAt)}</Dots></p>
            </div>

            <div className="mt-2 space-y-2.5 text-[15px] italic">
              <Line label="Received from M/s">{payerName}</Line>
              <Line label="The Sum of Rupees">{amountInWords(receipt.amount)}</Line>
              <Line label="by Cash/Cheque/">{methodLabel}{receipt.reference ? ` · ${receipt.reference}` : ""}</Line>
              <Line label="Against">{againstText}</Line>
            </div>

            <div className="mt-5 flex items-end justify-between gap-6">
              <table className="border-separate border-spacing-0 rounded-xl border-2 text-[15px] italic" style={{ borderColor: INK }}>
                <tbody>
                  <tr>
                    <td className="px-3 py-2 pr-8 border-r-2" style={{ borderColor: INK }}>Amount</td>
                    <td className="px-4 py-2 min-w-[170px] text-right not-italic font-bold text-black">₹ {money(receipt.amount)}</td>
                  </tr>
                </tbody>
              </table>
              <div className="text-right text-[15px]">
                <p>For : <b>{siteName}</b></p>
                <p className="mt-10 text-[12px]">Authorised Signatory</p>
              </div>
            </div>
          </div>
        </div>

        {reversed && (
          <p className="mt-2 text-red-600 text-sm">Reversed on {receipt.reversedAt ? fmtDate(receipt.reversedAt) : ""}{receipt.reverseReason ? `: ${receipt.reverseReason}` : ""}</p>
        )}
      </article>

      {/* Details for the admin (not printed) */}
      <section className="no-print mx-auto w-full max-w-[820px] rounded-xl border border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 text-sm">
        <h3 className="font-semibold text-gray-900 dark:text-gray-100 mb-2">Applied to orders</h3>
        {receipt.allocations.length === 0 ? (
          <p className="text-gray-500">Not applied to any order yet. The whole amount is held on the customer&apos;s account as an advance.</p>
        ) : (
          <table className="w-full">
            <thead><tr className="text-left text-xs text-gray-500"><th className="py-1.5 pr-3 font-medium">Order / Invoice</th><th className="py-1.5 pr-3 font-medium">Order date</th><th className="py-1.5 pr-3 font-medium text-right">Order total</th><th className="py-1.5 font-medium text-right">Applied</th></tr></thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {receipt.allocations.map((a) => (
                <tr key={a.id}>
                  <td className="py-1.5 pr-3 font-medium"><Link href={`/admin/orders/${a.orderId}`} className="text-primary-600 hover:underline">{orderLabel(a)}</Link></td>
                  <td className="py-1.5 pr-3 text-gray-600 dark:text-gray-400">{fmtDate(a.orderDate)}</td>
                  <td className="py-1.5 pr-3 text-right text-gray-600 dark:text-gray-400">₹ {money(a.orderTotal)}</td>
                  <td className="py-1.5 text-right font-medium text-gray-900 dark:text-gray-100">₹ {money(a.amount)}</td>
                </tr>
              ))}
              {receipt.unallocated > 0 && <tr><td colSpan={3} className="py-1.5 pr-3 text-gray-600 dark:text-gray-400">Held on account (advance)</td><td className="py-1.5 text-right">₹ {money(receipt.unallocated)}</td></tr>}
            </tbody>
          </table>
        )}
        {receipt.note && <p className="mt-3 text-gray-600 dark:text-gray-400">Note: {receipt.note}</p>}
        {receipt.proofUrl && <p className="mt-1"><a href={receipt.proofUrl} target="_blank" rel="noreferrer" className="text-primary-600 hover:underline">View proof{receipt.proofName ? ` (${receipt.proofName})` : ""}</a></p>}
      </section>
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
