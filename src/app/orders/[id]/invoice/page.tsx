"use client"

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, Package, Printer } from "lucide-react"
import { useSetting } from "@/lib/settings/SiteSettingsProvider"

interface Address { name?: string; fullName?: string; company?: string; street?: string; line1?: string; line2?: string; apartment?: string; landmark?: string; city?: string; state?: string; zip?: string; postalCode?: string; country?: string; gstin?: string; gstNumber?: string; phone?: string }
interface InvoiceOrder {
  id: string; orderNumber: string; invoiceNumber?: string | null; status: string; totalAmount: number; subtotal?: number | null; taxAmount?: number | null
  cgstAmount?: number | null; sgstAmount?: number | null; igstAmount?: number | null; taxableAmount?: number | null; walletAmount?: number | string | null
  shippingAmount?: number | null; discountAmount?: number | null; roundOffAmount?: number | null
  createdAt: string; shippingAddress: Address | null; billingAddress: Address | null
  items: { id: string; quantity: number; unitPrice: number; totalPrice: number; discountPercent?: number | string | null; product: { title: string; sku: string | null; hsnCode?: string | null } }[]
  payment: { provider: string; status: string; providerRef: string | null } | null
  user: { firstName: string; lastName: string; email: string; phone: string | null; companyName?: string | null; gstin?: string | null }
}
interface InvoiceCfg { terms: string; deliveryTerms?: string; logoUrl?: string; pan?: string; jurisdiction?: string; businessName?: string; address?: string; gstin?: string; state?: string; phone?: string; email?: string; bank: { bankName: string; accountName: string; accountNumber: string; ifscCode: string; branch: string } | null }

/** GST state codes, printed as "State Name : Rajasthan, Code : 08". */
const STATE_CODES: Record<string, string> = {
  "jammu and kashmir": "01", "himachal pradesh": "02", "punjab": "03", "chandigarh": "04", "uttarakhand": "05", "haryana": "06", "delhi": "07",
  "rajasthan": "08", "uttar pradesh": "09", "bihar": "10", "sikkim": "11", "arunachal pradesh": "12", "nagaland": "13", "manipur": "14",
  "mizoram": "15", "tripura": "16", "meghalaya": "17", "assam": "18", "west bengal": "19", "jharkhand": "20", "odisha": "21",
  "chhattisgarh": "22", "madhya pradesh": "23", "gujarat": "24", "dadra and nagar haveli and daman and diu": "26", "maharashtra": "27",
  "karnataka": "29", "goa": "30", "lakshadweep": "31", "kerala": "32", "tamil nadu": "33", "puducherry": "34",
  "andaman and nicobar islands": "35", "telangana": "36", "andhra pradesh": "37", "ladakh": "38",
}
const stateLine = (state?: string | null) => (state ? `${state}${STATE_CODES[state.trim().toLowerCase()] ? `, Code : ${STATE_CODES[state.trim().toLowerCase()]}` : ""}` : "")

const money = (value: number) => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"]
const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]
function smallWords(n: number): string { if (n < 20) return ones[n]; if (n < 100) return `${tens[Math.floor(n / 10)]} ${ones[n % 10]}`.trim(); return `${ones[Math.floor(n / 100)]} Hundred ${smallWords(n % 100)}`.trim() }
function intWords(n: number) {
  if (!n) return "Zero"
  const parts: string[] = []; const groups: [number, string][] = [[10000000, "Crore"], [100000, "Lakh"], [1000, "Thousand"]]
  for (const [size, label] of groups) if (n >= size) { parts.push(`${smallWords(Math.floor(n / size))} ${label}`); n %= size }
  if (n) parts.push(smallWords(n)); return parts.join(" ")
}
/** "Twenty Three Thousand Four Hundred Ten INR Only" (with paise when there are any). */
function amountInWords(value: number) {
  const total = Math.round(Math.abs(value) * 100)
  const rupees = Math.floor(total / 100), paise = total % 100
  return `${intWords(rupees)} INR${paise ? ` and ${smallWords(paise)} Paise` : ""} Only`
}

/** Column widths of the goods table, as in the printed format. */
const COLS = "22fr 168fr 80fr 82fr 82fr 82fr 33fr 55fr 122fr"
const COL_FR = [22, 168, 80, 82, 82, 82, 33, 55, 122]

type Row =
  | { kind: "item"; key: string; sl: number; title: string; hsn: string; qty: number; rateIncl: number; rate: number; disc: number; amount: number }
  | { kind: "line"; key: string; prefix?: string; label?: string; amount: string; rule?: boolean; bold?: boolean }

export default function InvoicePage() {
  const params = useParams(); const router = useRouter()
  const [order, setOrder] = useState<InvoiceOrder | null>(null); const [loading, setLoading] = useState(true)
  const [invoiceCfg, setInvoiceCfg] = useState<InvoiceCfg | null>(null)
  const [balance, setBalance] = useState<{ previous: number; current: number } | null>(null)
  // Seller details come from Settings → Invoice Settings (each falls back to the site-wide setting).
  const site = {
    name: useSetting("siteName", "Wholesale Center"), address: useSetting("businessAddress", ""), state: useSetting("businessState", ""),
    gstin: useSetting("businessGstin", ""), email: useSetting("contactEmail", ""), phone: useSetting("contactPhone", ""),
  }
  const logoUrl = useSetting("logoUrl", "")
  const siteName = invoiceCfg?.businessName || site.name
  const sellerAddress = invoiceCfg?.address ?? site.address
  const sellerState = invoiceCfg?.state ?? site.state
  const sellerGstin = invoiceCfg?.gstin ?? site.gstin
  const contactEmail = invoiceCfg?.email ?? site.email
  const contactPhone = invoiceCfg?.phone ?? site.phone

  // The A4 sheet is 210mm (794px) wide; shrink it to fit narrow (phone) screens so the whole invoice is visible.
  const [scale, setScale] = useState(1)
  useEffect(() => {
    const fit = () => setScale(Math.min(1, (window.innerWidth - 16) / 794))
    fit(); window.addEventListener("resize", fit)
    return () => window.removeEventListener("resize", fit)
  }, [])
  useEffect(() => {
    const token = localStorage.getItem("token"); if (!token) { router.push("/login"); return }
    const h = { Authorization: `Bearer ${token}` }
    fetch("/api/settings/invoice", { headers: h }).then(r => r.ok ? r.json() : null).then(setInvoiceCfg).catch(() => {})
    fetch(`/api/ledger/invoice-balance/${params.id}`, { headers: h }).then(r => r.ok ? r.json() : null).then(setBalance).catch(() => {})
    fetch(`/api/orders/${params.id}`, { headers: h }).then(r => r.json()).then(data => setOrder(data.order || null)).finally(() => setLoading(false))
  }, [params.id, router])

  const rows = useMemo<Row[]>(() => {
    if (!order) return []
    const subtotal = Number(order.subtotal ?? order.items.reduce((s, i) => s + Number(i.totalPrice), 0))
    const discount = Number(order.discountAmount ?? 0)
    const taxable = Number(order.taxableAmount ?? Math.max(0, subtotal - discount))
    const cgst = Number(order.cgstAmount ?? 0), sgst = Number(order.sgstAmount ?? 0), igst = Number(order.igstAmount ?? 0)
    const tax = Number(order.taxAmount ?? cgst + sgst + igst)
    // GST rate of the order, used for the "Rate (Incl. of Tax)" column.
    const base = Number(order.taxableAmount ?? order.subtotal ?? 0)
    const gstRate = base > 0 ? Math.round((tax / base) * 10000) / 10000 : 0 // e.g. 0.18, not 0.180001 from per-line rounding
    const out: Row[] = order.items.map((it, i) => ({
      kind: "item", key: it.id, sl: i + 1, title: it.product.title, hsn: it.product.hsnCode || "", qty: it.quantity,
      rate: Number(it.unitPrice), rateIncl: Math.round(Number(it.unitPrice) * (1 + gstRate) * 100) / 100,
      disc: Number(it.discountPercent ?? 0), amount: Number(it.totalPrice),
    }))
    out.push({ kind: "line", key: "subtotal", amount: money(subtotal), rule: true })
    if (discount > 0) {
      out.push({ kind: "line", key: "discount", prefix: "Less :", label: "Discount", amount: `(-)${money(discount)}`, bold: true })
      out.push({ kind: "line", key: "taxable", amount: money(taxable), rule: true })
    }
    if (sgst > 0) out.push({ kind: "line", key: "sgst", label: "SGST", amount: money(sgst), bold: true })
    if (cgst > 0) out.push({ kind: "line", key: "cgst", label: "CGST", amount: money(cgst), bold: true })
    if (igst > 0) out.push({ kind: "line", key: "igst", label: "IGST", amount: money(igst), bold: true })
    const shipping = Number(order.shippingAmount ?? 0)
    if (shipping > 0) out.push({ kind: "line", key: "shipping", prefix: "Add :", label: "Shipping Charges", amount: money(shipping), bold: true })
    const roundOff = Number(order.roundOffAmount ?? 0)
    if (roundOff !== 0) out.push({ kind: "line", key: "round", prefix: roundOff < 0 ? "Less :" : "Add :", label: "Rounding Amt", amount: roundOff < 0 ? `(-)${money(-roundOff)}` : money(roundOff), bold: true })
    return out
  }, [order])

  // Split the rows into A4 pages: measure every row and the room each page has, then fill page by page.
  // The last page also carries the total and the footer, so it has less room.
  const probe = useRef<HTMLDivElement>(null)
  const [pages, setPages] = useState<Row[][] | null>(null)
  useLayoutEffect(() => {
    if (!order || !probe.current) return
    const room = (sel: string) => probe.current!.querySelector<HTMLElement>(sel)?.clientHeight ?? 0
    const roomMid = room("[data-probe='mid'] [data-body]"), roomLast = room("[data-probe='last'] [data-body]")
    const heights = new Map<string, number>()
    probe.current.querySelectorAll<HTMLElement>("[data-probe='mid'] [data-row]").forEach((el) => heights.set(el.dataset.row!, el.offsetHeight))
    const h = (r: Row) => heights.get(r.key) ?? 14
    const out: Row[][] = [[]]; let used = 0
    for (const r of rows) {
      if (used + h(r) > roomMid && out[out.length - 1].length) { out.push([]); used = 0 }
      out[out.length - 1].push(r); used += h(r)
    }
    // The last page must leave room for the total and footer: move its tail to a new page if needed.
    const last = out[out.length - 1]
    if (last.reduce((s, r) => s + h(r), 0) > roomLast) {
      // Keep the goods on this page and carry the totals block (subtotal, taxes, rounding) over, keeping it together.
      let k = last.findIndex((r) => r.kind === "line")
      if (k < 0) k = last.length
      while (k < last.length && last.slice(k).reduce((s, r) => s + h(r), 0) > roomLast) k++
      out.push(last.splice(k))
    }
    setPages(out)
  }, [order, rows, invoiceCfg, balance, sellerAddress])

  if (loading) return <div className="min-h-screen grid place-items-center"><div className="h-10 w-10 animate-spin rounded-full border-2 border-gray-200 border-b-primary-600" /></div>
  if (!order) return <div className="min-h-screen grid place-items-center text-center"><div><Package className="mx-auto text-gray-300" size={40}/><p className="mt-3 text-gray-500">Order not found</p><Link href="/orders" className="text-primary-600">Back to orders</Link></div></div>
  // No invoice is issued for a cancelled order (also covers someone opening the URL directly).
  if (order.status === "CANCELLED") return <div className="min-h-screen grid place-items-center text-center"><div><Package className="mx-auto text-gray-300" size={40}/><p className="mt-3 text-gray-500">This order was cancelled, so no invoice is available.</p><Link href={`/orders/${order.id}`} className="text-primary-600">Back to order</Link></div></div>

  const bank = invoiceCfg?.bank || null
  const invoiceLogo = invoiceCfg?.logoUrl || logoUrl
  const invoiceNo = order.invoiceNumber || order.orderNumber.slice(0, 12).toUpperCase()
  const dated = new Date(order.createdAt).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" }).replace(/ /g, "-")
  const termsLines = (invoiceCfg?.terms ?? "").split(String.fromCharCode(10)).map(t => t.trim()).filter(Boolean)
  const billed = order.billingAddress || order.shippingAddress
  const totalQty = order.items.reduce((s, i) => s + i.quantity, 0)
  const wallet = Number(order.walletAmount ?? 0)
  // The bill's value: what was charged in all, including any part paid from wallet money.
  const billTotal = Math.round((Number(order.totalAmount) + wallet) * 100) / 100
  const personName = `${order.user.firstName} ${order.user.lastName}`.trim()
  const buyerName = order.user.companyName || billed?.company || personName
  const buyerGstin = billed?.gstin || billed?.gstNumber || order.user.gstin || ""
  const sellerStateName = sellerState || ""
  const sellerCode = sellerGstin.slice(0, 2) || STATE_CODES[sellerStateName.toLowerCase()] || ""
  const buyerAddress = [billed?.street || billed?.line1, billed?.apartment || billed?.line2, billed?.landmark, [billed?.city, billed?.zip || billed?.postalCode].filter(Boolean).join(" - ")].filter(Boolean).join(", ")
  const drCr = (n: number) => `${money(Math.abs(n))} ₹ ${n < 0 ? "Cr" : "Dr"}`

  const ItemRow = ({ r }: { r: Row }) => r.kind === "item" ? (
    <div data-row={r.key} className="grid pt-[1.2mm]" style={{ gridTemplateColumns: COLS }}>
      <div className="pl-[1mm] text-right pr-[1mm]">{r.sl}</div>
      <div className="px-[1mm] font-bold uppercase leading-[1.2]">{r.title}</div>
      <div className="px-[1mm]">{r.hsn}</div>
      <div className="px-[1mm] text-center font-bold">{r.qty} Pcs.</div>
      <div className="px-[1mm] text-right">{money(r.rateIncl)}</div>
      <div className="px-[1mm] text-right">{money(r.rate)}</div>
      <div className="px-[1mm]">Pcs.</div>
      <div className="px-[1mm] text-right">{r.disc ? `${Number(r.disc.toFixed(2))} %` : ""}</div>
      <div className="px-[1mm] text-right font-bold">{money(r.amount)}</div>
    </div>
  ) : (
    <div data-row={r.key} className="grid pt-[1.2mm]" style={{ gridTemplateColumns: COLS }}>
      <div />
      <div className={`px-[1mm] flex items-baseline ${r.prefix ? "gap-[3mm]" : "justify-end"}`}>
        {r.prefix && <span className="italic text-[9px]">{r.prefix}</span>}
        {r.label && <span className="font-bold italic text-[11px] ml-auto">{r.label}</span>}
      </div>
      <div /><div /><div /><div /><div /><div />
      <div className={`px-[1mm] text-right ${r.bold ? "font-bold" : ""}`}>
        {r.rule && <div className="-mx-[1mm] mb-[1.5mm] mt-[2mm] border-t border-black" />}
        {r.amount}
      </div>
    </div>
  )

  /** One A4 page: the title, the header box, the goods table and, on the last page, the totals and footer. */
  const Sheet = ({ pageRows, pageNo, pageCount, isLast }: { pageRows: Row[]; pageNo: number; pageCount: number; isLast: boolean }) => (
    <div className="invoice-sheet mx-auto flex h-[296mm] w-[210mm] flex-col bg-white px-[8mm] pt-[6mm] pb-[4mm] shadow-lg print:shadow-none">
      <h1 className="text-center text-[13px] font-bold">GST INVOICE{pageNo > 1 ? `(Page ${pageNo})` : ""}</h1>
      <div className="flex min-h-0 flex-1 flex-col border border-black">
        {/* Header: seller and buyer on the left, invoice details on the right */}
        <div className="grid grid-cols-[55%_45%] border-b border-black">
          <div className="border-r border-black">
            <div className="flex gap-[2mm] border-b border-black p-[1.2mm]">
              <div className="w-[24mm] shrink-0 pt-[3mm]">{invoiceLogo ? <img src={invoiceLogo} alt={`${siteName} logo`} className="max-h-[16mm] w-full object-contain" onError={(e) => { e.currentTarget.style.display = "none" }} /> : null}</div>
              <div className="leading-[1.3]">
                <p className="text-[11px] font-bold">{siteName}</p>
                {sellerAddress && <p className="whitespace-pre-line">{sellerAddress}</p>}
                {contactPhone && <p>M : {contactPhone}</p>}
                {sellerGstin && <p>GSTIN/UIN: {sellerGstin}</p>}
                {sellerStateName && <p>State Name : {sellerStateName}{sellerCode ? `, Code : ${sellerCode}` : ""}</p>}
                {contactEmail && <p>E-Mail : {contactEmail}</p>}
              </div>
            </div>
            <div className="p-[1.2mm] leading-[1.3]">
              <p>Buyer (Bill to)</p>
              <p className="text-[11px] font-bold">{buyerName}</p>
              {buyerAddress && <p>{buyerAddress}</p>}
              <table className="mt-[0.5mm]"><tbody>
                {buyerGstin && <tr><td className="w-[24mm] pr-1">GSTIN/UIN</td><td>: {buyerGstin}</td></tr>}
                {billed?.state && <tr><td className="pr-1">State Name</td><td>: {stateLine(billed.state)}</td></tr>}
                {order.user.companyName && personName && <tr><td className="pr-1">Contact person</td><td>: {personName}</td></tr>}
                {(order.user.phone || billed?.phone) && <tr><td className="pr-1">Contact</td><td>: {order.user.phone || billed?.phone}</td></tr>}
                <tr><td className="pr-1">E-Mail</td><td>: {order.user.email}</td></tr>
              </tbody></table>
            </div>
          </div>
          <div className="flex flex-col">
            <div className="grid grid-cols-2 border-b border-black">
              <div className="border-r border-black p-[1mm]">Invoice No.<p className="break-all text-[11px] font-bold">{invoiceNo}</p></div>
              <div className="p-[1mm]">Dated<p className="text-[11px] font-bold">{dated}</p></div>
            </div>
            <div className="grid grid-cols-2 border-b border-black">
              <div className="min-h-[9mm] border-r border-black p-[1mm]" />
              <div className="p-[1mm]">Mode/Terms of Payment<p className="font-bold">{order.payment?.provider ? order.payment.provider.replace(/_/g, " ") : ""}</p></div>
            </div>
            <div className="flex-1 p-[1mm]">Terms of Delivery{invoiceCfg?.deliveryTerms && <p className="whitespace-pre-line font-bold">{invoiceCfg.deliveryTerms}</p>}</div>
          </div>
        </div>

        {/* Goods table */}
        <div className="grid border-b border-black text-center leading-[1.2]" style={{ gridTemplateColumns: COLS }}>
          {[["Sl", "No."], ["Description of Goods"], ["HSN/SAC"], ["Quantity"], ["Rate", "(Incl. of Tax)"], ["Rate"], ["per"], ["Disc. %"], ["Amount"]].map(([a, b], i) => (
            <div key={i} className={`py-[1mm] ${i < 8 ? "border-r border-black" : ""} ${i === 0 ? "text-left pl-[0.5mm]" : ""}`}>{a}{b && <span className="block text-[8px]">{b}</span>}</div>
          ))}
        </div>
        <div data-body className="relative min-h-0 flex-1 overflow-hidden">
          {/* Column lines run the full height of the table, as on the printed format */}
          <div className="pointer-events-none absolute inset-0 grid" style={{ gridTemplateColumns: COLS }}>{COL_FR.slice(0, 8).map((_, i) => <div key={i} className="border-r border-black" />)}</div>
          <div className="relative">{pageRows.map((r) => <ItemRow key={r.key} r={r} />)}</div>
        </div>

        {isLast ? (
          <>
            <div className="grid border-y border-black" style={{ gridTemplateColumns: COLS }}>
              <div className="border-r border-black" /><div className="border-r border-black px-[1mm] py-[1mm] text-right">Total</div><div className="border-r border-black" />
              <div className="border-r border-black px-[1mm] py-[1mm] text-center font-bold">{totalQty} Pcs.</div>
              <div className="border-r border-black" /><div className="border-r border-black" /><div className="border-r border-black" /><div className="border-r border-black" />
              <div className="px-[1mm] py-[1mm] text-right text-[13px] font-bold">{money(billTotal)} ₹</div>
            </div>
            <div className="grid grid-cols-[55%_45%]">
              <div className="flex flex-col p-[1.2mm]">
                <p>Amount Chargeable (in words)</p>
                <p className="text-[11px] font-bold">{amountInWords(billTotal)}</p>
                {termsLines.length > 0 && (
                  <div className="mt-[3mm] text-[9px]"><p className="underline">Terms &amp; Conditions</p><ol className="list-inside list-decimal">{termsLines.map((t, i) => <li key={i}>{t}</li>)}</ol></div>
                )}
                <div className="mt-auto pt-[3mm]">{invoiceCfg?.pan && <p>Company&apos;s PAN <span className="ml-[12mm]">: <b>{invoiceCfg.pan}</b></span></p>}</div>
              </div>
              <div className="flex flex-col">
                <p className="px-[1.2mm] pt-[1mm] text-right italic">E. &amp; O.E</p>
                <table className="ml-auto mr-[1.2mm] mt-[1mm]"><tbody>
                  {wallet > 0 && <tr><td className="pr-[2mm] text-right">Paid from wallet</td><td className="pr-[1mm]">:</td><td className="text-right font-bold">{money(wallet)} ₹</td></tr>}
                  {balance && <tr><td className="pr-[2mm] text-right">Previous Balance</td><td className="pr-[1mm]">:</td><td className="text-right font-bold">{drCr(balance.previous)}</td></tr>}
                  {balance && <tr><td className="pr-[2mm] text-right">Current Balance</td><td className="pr-[1mm]">:</td><td className="text-right font-bold">{drCr(balance.current)}</td></tr>}
                </tbody></table>
                <div className="mt-[2mm] border-l border-black p-[1.2mm] leading-[1.35]">
                  <p>Company&apos;s Bank Details</p>
                  {bank && (
                    <table><tbody>
                      {bank.accountName && <tr><td className="w-[30mm]">A/c Holder&apos;s Name</td><td>: <b>{bank.accountName}</b></td></tr>}
                      <tr><td className="w-[30mm]">Bank Name</td><td>: <b>{bank.bankName}</b></td></tr>
                      <tr><td>A/c No.</td><td>: <b>{bank.accountNumber}</b></td></tr>
                      <tr><td>Branch &amp; IFS Code</td><td>: <b>{[bank.branch, bank.ifscCode].filter(Boolean).join(" & ")}</b></td></tr>
                    </tbody></table>
                  )}
                </div>
                <div className="flex min-h-[20mm] flex-col justify-between border-l border-t border-black p-[1.2mm] text-right">
                  <b>for {siteName}</b>
                  <span>Authorised Signatory</span>
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="border-t border-black px-[1.2mm] py-[0.8mm] text-right">continued to page number {pageNo + 1}</div>
        )}
      </div>
      {invoiceCfg?.jurisdiction && <p className="pt-[2mm] text-center uppercase">{invoiceCfg.jurisdiction}</p>}
      <p className="pt-[1.5mm] text-center">This is a Computer Generated Invoice</p>
      {pageCount > 1 && <span className="sr-only">Page {pageNo} of {pageCount}</span>}
    </div>
  )

  return <main className="min-h-screen overflow-x-hidden bg-slate-100 py-6 text-black print:bg-white print:p-0">
    <style>{`
      .invoice { font-family: Arial, Helvetica, sans-serif; font-size: 10px; line-height: 1.25; color: #000; }
      .invoice h1 { font-family: Arial, Helvetica, sans-serif; letter-spacing: 0; }
      .invoice-sheet + .invoice-sheet { margin-top: 16px; }
      @page { size: A4; margin: 0; }
      @media print {
        header, footer, .no-print { display: none !important }
        body { background: #fff !important }
        .invoice-wrap { zoom: 1 !important }
        .invoice-sheet { margin: 0 !important; break-after: page; }
        .invoice-sheet:last-child { break-after: auto; }
      }
    `}</style>
    <div className="no-print mx-auto mb-4 flex max-w-[794px] items-center justify-between px-2">
      <Link href={`/orders/${order.id}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600"><ArrowLeft size={16}/> Back to order</Link>
      <button onClick={() => window.print()} className="btn-primary px-5 py-2.5 text-sm"><Printer size={16}/> Print / Save PDF</button>
    </div>
    <div style={{ zoom: scale }} className="invoice invoice-wrap">
      {(pages || [rows]).map((pageRows, i, all) => (
        <Fragment key={i}><Sheet pageRows={pageRows} pageNo={i + 1} pageCount={all.length} isLast={i === all.length - 1} /></Fragment>
      ))}
    </div>
    {/* Off-screen copies used only to measure how much fits on a page */}
    <div ref={probe} aria-hidden className="invoice pointer-events-none fixed left-[-10000px] top-0 invisible">
      <div data-probe="mid"><Sheet pageRows={rows} pageNo={1} pageCount={2} isLast={false} /></div>
      <div data-probe="last"><Sheet pageRows={[]} pageNo={2} pageCount={2} isLast /></div>
    </div>
  </main>
}
