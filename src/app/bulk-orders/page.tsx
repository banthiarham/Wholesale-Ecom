"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import {
  Package, Plus, Minus, Trash2, Search, Loader2, ArrowRight, FileText,
  CheckCircle2, X, Building2, Phone, Mail, MapPin, CalendarDays, FileBadge,
  Clock, XCircle, MessageSquare, Paperclip, Layers, Wallet, PackageOpen,
  Truck, CreditCard, Receipt, ExternalLink, LogIn,
} from "lucide-react"
import { INDIAN_STATES, lookupPincode } from "@/lib/indian-address"
import { useAuth } from "@/lib/auth"
import { useToast } from "@/components/ui/Toast"
import { formatPrice } from "@/lib/utils"

interface ProductLite {
  id: string
  title: string
  handle: string
  thumbnail: string | null
  sku: string | null
  unitPrice: number | string
  moq: number
  hasVariants?: boolean
}

interface VariantLite {
  id: string
  label: string
  price: number
  inventoryQuantity?: number
}

interface OrderRow {
  key: string
  query: string
  showDropdown: boolean
  searching: boolean
  results: ProductLite[]
  product: ProductLite | null
  quantity: number
  finalPrice: number | null
  pricingLoading: boolean
  /** Products with variants: the options to choose from, and the chosen one. */
  variants: VariantLite[] | null
  variantId: string | null
}

/** Same fields as an order's address at checkout. */
interface Address {
  fullName: string
  phone: string
  email: string
  street: string
  apartment: string
  landmark: string
  city: string
  state: string
  zip: string
  country: string
}
const emptyAddress = (): Address => ({ fullName: "", phone: "", email: "", street: "", apartment: "", landmark: "", city: "", state: "", zip: "", country: "India" })

const PAYMENT_METHODS = [
  { value: "COD", label: "Cash on Delivery", hint: "Pay when the goods arrive" },
  { value: "BANK_TRANSFER", label: "Bank Transfer (NEFT / RTGS)", hint: "Pay to our bank account once accepted" },
  { value: "UPI", label: "UPI", hint: "Pay by UPI once accepted" },
] as const

interface BulkLine {
  productId: string
  variantId: string | null
  quantity: number
  unitPrice: number
  lineTotal: number
  title: string
  variantLabel: string | null
  sku: string | null
}

interface BulkOrderRequest {
  id: string
  bulkOrderNumber: string
  status: "PENDING" | "ACCEPTED" | "REJECTED"
  companyName?: string
  contactPerson?: string
  mobileNumber?: string
  email?: string
  gstNumber?: string | null
  items?: BulkLine[] | null
  shippingAddress?: Partial<Address> | null
  billingAddress?: Partial<Address> | null
  paymentMethod?: string | null
  order?: { id: string; orderNumber: string; status: string; totalAmount: string | number } | null
  products: string
  quantity: string
  budget: string
  expectedDeliveryDate: string
  message: string
  attachmentUrl: string | null
  adminComment: string | null
  createdAt: string
}

const STATUS_META: Record<BulkOrderRequest["status"], { label: string; icon: any; className: string }> = {
  PENDING: { label: "Pending Review", icon: Clock, className: "bg-amber-100 text-amber-700" },
  ACCEPTED: { label: "Accepted", icon: CheckCircle2, className: "bg-green-100 text-green-700" },
  REJECTED: { label: "Rejected", icon: XCircle, className: "bg-red-100 text-red-700" },
}

/** Right-hand view: the new-request form, or one of the customer's requests. */
type View = { kind: "new" } | { kind: "request"; id: string }

let rowCounter = 0
const newRow = (): OrderRow => ({
  key: `row-${++rowCounter}`,
  query: "",
  showDropdown: false,
  searching: false,
  results: [],
  product: null,
  quantity: 1,
  finalPrice: null,
  pricingLoading: false,
  variants: null,
  variantId: null,
})

export default function BulkOrdersPage() {
  const { user } = useAuth()
  const { showToast } = useToast()

  const [rows, setRows] = useState<OrderRow[]>(() => [newRow()])
  const searchTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const priceTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})

  // Bulk orders submitted here go through the same admin-approval flow as
  // /bulk-orders/request (POST /bulk-orders → PENDING → admin Approve/Reject/Comment) —
  // they are never added to the cart or checked out directly. This modal collects the
  // few contact/business fields the request API requires that aren't already captured
  // by the product/quantity picker above.
  const [companyName, setCompanyName] = useState("")
  const [contactPerson, setContactPerson] = useState("")
  const [mobileNumber, setMobileNumber] = useState("")
  const [email, setEmail] = useState("")
  const [gstNumber, setGstNumber] = useState("")
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState("")
  // Everything the order needs once the request is accepted: where to deliver, who to bill, how to pay.
  const [shipping, setShipping] = useState<Address>(emptyAddress)
  const [billingSame, setBillingSame] = useState(true)
  const [billing, setBilling] = useState<Address>(emptyAddress)
  const [paymentMethod, setPaymentMethod] = useState<string>("COD")
  const [notes, setNotes] = useState("")
  const [formError, setFormError] = useState("")
  // A message about the products goes away once the products are changed.
  useEffect(() => setFormError(""), [rows])
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  // Signed-in customers: their requests on the left, the chosen one (or the form) on the right.
  const [signedIn, setSignedIn] = useState(false)
  const [myRequests, setMyRequests] = useState<BulkOrderRequest[]>([])
  const [listLoading, setListLoading] = useState(true)
  const [view, setView] = useState<View | null>(null)

  const loadRequests = useCallback(async (selectId?: string) => {
    const token = localStorage.getItem("token")
    if (!token) { setSignedIn(false); setListLoading(false); setView({ kind: "new" }); return }
    setSignedIn(true)
    try {
      const res = await fetch("/api/bulk-orders/mine", { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json().catch(() => ({}))
      const list: BulkOrderRequest[] = res.ok ? data.bulkOrders || [] : []
      setMyRequests(list)
      setView((current) => {
        if (selectId) return { kind: "request", id: selectId }
        if (current) return current
        const params = new URLSearchParams(window.location.search)
        const wanted = params.get("request")
        if (wanted && list.some((r) => r.id === wanted)) return { kind: "request", id: wanted }
        // Opening the form straight away when coming from a product's "Order in Bulk" button or with nothing to show.
        if (params.get("productId") || params.get("new") || list.length === 0) return { kind: "new" }
        return { kind: "request", id: list[0].id }
      })
    } catch {
      setView((current) => current || { kind: "new" })
    } finally {
      setListLoading(false)
    }
  }, [])

  useEffect(() => {
    loadRequests()
    // Keep statuses fresh while the page is open (the team may accept / reject meanwhile).
    const t = setInterval(() => { if (localStorage.getItem("token")) loadRequests() }, 30000)
    return () => clearInterval(t)
  }, [loadRequests])

  useEffect(() => {
    if (!user) return
    const name = `${user.firstName || ""} ${user.lastName || ""}`.trim()
    setContactPerson(name)
    setEmail(user.email || "")
    if ((user as any).phone) setMobileNumber((user as any).phone)
    if ((user as any).companyName) setCompanyName((user as any).companyName)
    if ((user as any).gstin) setGstNumber((user as any).gstin)
    // Start the delivery address from the customer's saved (default) address, like checkout does.
    const token = localStorage.getItem("token")
    const base = { ...emptyAddress(), fullName: name, phone: (user as any).phone || "", email: user.email || "" }
    setShipping((prev) => (prev.street ? prev : base))
    if (!token) return
    fetch("/api/addresses", { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const list: any[] = data?.addresses ?? []
        const def = list.find((a) => a.isDefault) ?? list[0]
        if (!def) return
        setShipping((prev) => (prev.street ? prev : { ...base, street: def.street || "", city: def.city || "", state: def.state || "", zip: def.zip || "", country: def.country || "India" }))
      })
      .catch(() => {})
  }, [user])

  // Pre-fill the first row from ?productId= when arriving via a product page's "Order in Bulk" button.
  useEffect(() => {
    const pid = new URLSearchParams(window.location.search).get("productId")
    if (!pid) return
    fetch(`/api/products?ids=${pid}&limit=1`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const product = data?.products?.[0]
        if (product?.id) selectProduct(rows[0].key, product)
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const patchRow = (key: string, patch: Partial<OrderRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }

  const addRow = () => setRows((prev) => [...prev, newRow()])

  const removeRow = (key: string) => {
    setRows((prev) => (prev.length === 1 ? [newRow()] : prev.filter((r) => r.key !== key)))
  }

  const searchProducts = (key: string, query: string) => {
    patchRow(key, { query, showDropdown: true })
    if (searchTimers.current[key]) clearTimeout(searchTimers.current[key])
    patchRow(key, { searching: true })
    searchTimers.current[key] = setTimeout(async () => {
      try {
        const url = query.trim()
          ? `/api/products?q=${encodeURIComponent(query)}&limit=20`
          : `/api/products?limit=20`
        const res = await fetch(url)
        const data = await res.json().catch(() => ({}))
        patchRow(key, { results: data.products || [], searching: false })
      } catch {
        patchRow(key, { results: [], searching: false })
      }
    }, query.trim() ? 300 : 0)
  }

  const selectProduct = (key: string, product: ProductLite) => {
    patchRow(key, {
      product,
      query: product.title,
      showDropdown: false,
      results: [],
      quantity: product.moq || 1,
      variants: null,
      variantId: null,
      finalPrice: null,
    })
    if (!product.hasVariants) {
      fetchPrice(key, product.id, product.moq || 1)
      return
    }
    // A product with variants: load its options; the customer picks one before it can be priced.
    fetch(`/api/products/${encodeURIComponent(product.handle)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const full = data?.product || data
        const variants: VariantLite[] = (full?.variants || [])
          .filter((v: any) => v.isActive !== false)
          .map((v: any) => ({ id: v.id, label: Object.values(v.options || {}).join(" / ") || v.sku || "Option", price: Number(v.price), inventoryQuantity: v.inventoryQuantity }))
        patchRow(key, { variants })
      })
      .catch(() => patchRow(key, { variants: [] }))
  }

  const selectVariant = (row: OrderRow, variantId: string) => {
    patchRow(row.key, { variantId: variantId || null, finalPrice: null })
    if (row.product && variantId) fetchPrice(row.key, row.product.id, row.quantity, variantId)
  }

  const fetchPrice = (key: string, productId: string, quantity: number, variantId?: string | null) => {
    if (priceTimers.current[key]) clearTimeout(priceTimers.current[key])
    patchRow(key, { pricingLoading: true })
    priceTimers.current[key] = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ productId, quantity: String(quantity) })
        if (user?.id) params.set("userId", user.id)
        if (variantId) params.set("variantId", variantId)
        const res = await fetch(`/api/pricing/calculate?${params.toString()}`)
        const data = await res.json().catch(() => ({}))
        patchRow(key, { finalPrice: typeof data.finalPrice === "number" ? data.finalPrice : null, pricingLoading: false })
      } catch {
        patchRow(key, { finalPrice: null, pricingLoading: false })
      }
    }, 250)
  }

  const updateQuantity = (row: OrderRow, quantity: number) => {
    const safeQty = Number.isFinite(quantity) && quantity > 0 ? Math.floor(quantity) : 1
    patchRow(row.key, { quantity: safeQty })
    if (row.product && (!row.product.hasVariants || row.variantId)) fetchPrice(row.key, row.product.id, safeQty, row.variantId)
  }

  useEffect(() => {
    return () => {
      Object.values(searchTimers.current).forEach(clearTimeout)
      Object.values(priceTimers.current).forEach(clearTimeout)
    }
  }, [])

  const rowPrice = (r: OrderRow) => r.finalPrice ?? (r.variantId ? r.variants?.find((v) => v.id === r.variantId)?.price ?? 0 : Number(r.product?.unitPrice || 0))
  const validRows = rows.filter((r) => r.product && r.quantity > 0 && (!r.product.hasVariants || r.variantId))
  const grandTotal = validRows.reduce((sum, r) => sum + rowPrice(r) * r.quantity, 0)
  const rowName = (r: OrderRow) => {
    const v = r.variants?.find((x) => x.id === r.variantId)
    return v ? `${r.product!.title} (${v.label})` : r.product!.title
  }

  /** What's missing before the request can be sent (null = ready). Mirrors the server's checks. */
  const addressProblem = (a: Address, what: string): string | null => {
    if (!a.fullName.trim()) return `${what}: enter the receiver's name`
    if (!/^\+?[\d\s-]{7,15}$/.test(a.phone.trim())) return `${what}: enter a valid phone number`
    if (a.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email)) return `${what}: enter a valid email`
    if (!a.street.trim()) return `${what}: enter the street address`
    if (!a.city.trim()) return `${what}: enter the city`
    if (!a.state) return `${what}: choose the state`
    if (!/^[1-9][0-9]{5}$/.test(a.zip.trim())) return `${what}: enter a valid 6-digit PIN code`
    return null
  }
  const findProblem = (): string | null => {
    if (rows.some((r) => r.product?.hasVariants && !r.variantId)) return "Choose an option (e.g. size or colour) for every product that has options"
    if (validRows.length === 0) return "Add at least one product"
    const belowMoq = validRows.find((r) => r.quantity < (r.product?.moq || 1))
    if (belowMoq) return `${belowMoq.product?.title}: minimum order quantity is ${belowMoq.product?.moq}`
    if (!companyName.trim()) return "Enter your company name"
    if (!contactPerson.trim()) return "Enter the contact person"
    if (!/^\+?[0-9][0-9\s-]{6,16}$/.test(mobileNumber.trim())) return "Enter a valid mobile number"
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "Enter a valid email"
    if (!expectedDeliveryDate) return "Choose the expected delivery date"
    return addressProblem(shipping, "Delivery address") || (billingSame ? null : addressProblem(billing, "Billing address")) || (paymentMethod ? null : "Choose how you will pay")
  }

  const oneLine = (a: Address) => [a.street, a.apartment, a.landmark, a.city, `${a.state} ${a.zip}`.trim(), a.country].map((x) => x?.trim()).filter(Boolean).join(", ")
  const cleanAddress = (a: Address) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, String(v).trim()]).filter(([, v]) => v !== ""))

  // Submits a BulkOrder request (PENDING, awaiting admin Approve/Reject). It carries every detail an order
  // needs (products and options, addresses, payment), so accepting it creates the order straight away.
  // Nothing is added to the cart and nothing is charged now.
  const handleSubmitRequest = async () => {
    const problem = findProblem()
    if (problem) {
      setFormError(problem)
      showToast("error", problem)
      return
    }
    setFormError("")
    setSubmitting(true)
    try {
      const productsSummary = validRows.map((r) => `${rowName(r)} x ${r.quantity}`).join(", ")
      const quantitySummary = validRows.map((r) => `${r.quantity} unit(s) of ${rowName(r)}`).join("; ")

      const form = new FormData()
      form.append("companyName", companyName.trim())
      form.append("contactPerson", contactPerson.trim())
      form.append("mobileNumber", mobileNumber.trim())
      form.append("email", email.trim())
      if (gstNumber.trim()) form.append("gstNumber", gstNumber.trim().toUpperCase())
      form.append("businessAddress", oneLine(billingSame ? shipping : billing))
      form.append("productId", validRows[0].product!.id)
      form.append("products", productsSummary)
      form.append("quantity", quantitySummary)
      form.append("budget", formatPrice(grandTotal))
      form.append("expectedDeliveryDate", new Date(expectedDeliveryDate).toISOString())
      form.append("message", notes.trim() || `Bulk order request. Items: ${productsSummary}. Estimated total: ${formatPrice(grandTotal)}.`)
      form.append("items", JSON.stringify(validRows.map((r) => ({ productId: r.product!.id, variantId: r.variantId || undefined, quantity: r.quantity }))))
      form.append("shippingAddress", JSON.stringify(cleanAddress(shipping)))
      if (!billingSame) form.append("billingAddress", JSON.stringify(cleanAddress(billing)))
      form.append("paymentMethod", paymentMethod)

      const token = localStorage.getItem("token")
      const res = await fetch("/api/bulk-orders", { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        showToast("success", `Bulk request ${data.bulkOrder?.bulkOrderNumber ? data.bulkOrder.bulkOrderNumber + " " : ""}submitted for review`)
        setRows([newRow()])
        setExpectedDeliveryDate("")
        setNotes("")
        await loadRequests(data.bulkOrder?.id)
      } else {
        const msg = Array.isArray(data.message) ? data.message.join(", ") : data.message || "Could not submit your bulk order request"
        setFormError(msg)
        showToast("error", msg)
      }
    } catch (err) {
      console.error(err)
      showToast("error", "Something went wrong. Please try again.")
    } finally {
      setSubmitting(false)
    }
  }

  if (submitted) {
    return (
      <div className="min-h-screen bg-gray-50/60 flex items-center justify-center px-4">
        <div className="card-base-static p-8 sm:p-12 max-w-md w-full text-center animate-fade-in-up">
          <CheckCircle2 size={48} className="text-green-500 mx-auto mb-4" />
          <h1 className="heading-md mb-2">Bulk Order Submitted</h1>
          <p className="body-sm mb-6">Your bulk order is now pending admin approval.</p>
          <Link href="/" className="btn-outline justify-center">Back to Home</Link>
        </div>
      </div>
    )
  }

  const selected = view?.kind === "request" ? myRequests.find((r) => r.id === view.id) || null : null
  const showForm = !signedIn || view?.kind === "new"

  const form = (
    <>
        <div className={signedIn ? "mb-6" : "max-w-2xl mx-auto text-center mb-10"}>
          <span className={`eyebrow ${signedIn ? "" : "justify-center"}`}>B2B Wholesale</span>
          <h1 className={`${signedIn ? "heading-lg" : "heading-xl"} mb-3`}>{signedIn ? "New Bulk Request" : "Place a Bulk Order"}</h1>
          <p className="body-lg">
            Pick your products, enter the quantity you need for each, and we'll calculate wholesale pricing
            automatically. Add as many products as you like, then place your order.
          </p>
          <p className="text-sm text-gray-500 mt-3">
            Need custom terms or a large one-off order instead?{" "}
            <Link href="/bulk-orders/request" className="inline-flex items-center gap-1 font-semibold text-primary-600 hover:text-primary-700">
              <FileText size={14} /> Request a bulk quote
            </Link>
          </p>
        </div>

        <div className={`${signedIn ? "" : "max-w-3xl mx-auto"} card-base-static p-6 sm:p-8 lg:p-10 space-y-6 animate-fade-in-up`}>
          <div className="space-y-4">
            {rows.map((row) => (
              <div key={row.key} className="p-4 rounded-xl border border-gray-200 bg-gray-50/50 space-y-3">
                <div className="flex items-start gap-3">
                  <div className="flex-1 relative">
                    <label className="block text-xs font-semibold text-gray-500 mb-1.5">Product</label>
                    <div className="relative">
                      <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                      <input
                        value={row.query}
                        onChange={(e) => {
                          if (row.product) patchRow(row.key, { product: null, finalPrice: null })
                          searchProducts(row.key, e.target.value)
                        }}
                        onFocus={() => searchProducts(row.key, row.query)}
                        onBlur={() => setTimeout(() => patchRow(row.key, { showDropdown: false }), 150)}
                        placeholder="Search products by name or SKU..."
                        className="w-full pl-10 pr-4 py-2.5 border border-gray-200 rounded-xl text-sm bg-white text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                      />
                    </div>

                    {row.showDropdown && (
                      <div className="absolute z-20 mt-1.5 w-full max-h-72 overflow-y-auto bg-white border border-gray-200 rounded-xl shadow-lg">
                        {row.searching ? (
                          <div className="flex items-center justify-center gap-2 py-4 text-sm text-gray-400">
                            <Loader2 size={14} className="animate-spin" /> Searching...
                          </div>
                        ) : row.results.length === 0 ? (
                          <div className="py-4 text-center text-sm text-gray-400">No products found</div>
                        ) : (
                          row.results.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onMouseDown={(e) => { e.preventDefault(); selectProduct(row.key, p) }}
                              className="w-full flex items-center gap-3 px-3.5 py-2.5 hover:bg-primary-50 text-left transition-colors"
                            >
                              {p.thumbnail ? (
                                <img src={p.thumbnail} alt="" className="w-9 h-9 rounded-lg object-cover flex-shrink-0" />
                              ) : (
                                <div className="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center flex-shrink-0">
                                  <Package size={14} className="text-gray-400" />
                                </div>
                              )}
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-gray-900 truncate">{p.title}</p>
                                <p className="text-xs text-gray-400">
                                  {p.sku ? `SKU: ${p.sku} · ` : ""}MOQ {p.moq} · {formatPrice(p.unitPrice)}
                                </p>
                              </div>
                            </button>
                          ))
                        )}
                      </div>
                    )}

                    {row.product?.hasVariants && (
                      <div className="mt-2">
                        {row.variants === null ? (
                          <div className="flex items-center gap-1.5 text-xs text-gray-400"><Loader2 size={12} className="animate-spin" /> Loading options…</div>
                        ) : row.variants.length === 0 ? (
                          <p className="text-xs text-red-600">This product has no options available right now.</p>
                        ) : (
                          <select
                            value={row.variantId || ""}
                            onChange={(e) => selectVariant(row, e.target.value)}
                            className={`w-full px-3 py-2 border rounded-xl text-sm bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-primary-500 ${row.variantId ? "border-gray-200" : "border-amber-400"}`}
                            aria-label={`Option for ${row.product.title}`}
                          >
                            <option value="">Choose an option…</option>
                            {row.variants.map((v) => (
                              <option key={v.id} value={v.id}>{v.label} · {formatPrice(v.price)}</option>
                            ))}
                          </select>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="w-32 flex-shrink-0">
                    <label className="block text-xs font-semibold text-gray-500 mb-1.5">Quantity</label>
                    <div className={`flex items-center border border-gray-200 rounded-xl bg-white overflow-hidden ${!row.product ? "opacity-50" : ""}`}>
                      <button
                        type="button"
                        onClick={() => updateQuantity(row, row.quantity - 1)}
                        disabled={!row.product || row.quantity <= (row.product?.moq || 1)}
                        className="px-2.5 py-2.5 text-gray-500 hover:bg-gray-50 disabled:opacity-30 disabled:cursor-not-allowed flex-shrink-0"
                        aria-label="Decrease quantity"
                      >
                        <Minus size={14} />
                      </button>
                      <input
                        type="number"
                        min={row.product?.moq || 1}
                        value={row.quantity}
                        disabled={!row.product}
                        onChange={(e) => updateQuantity(row, parseInt(e.target.value, 10))}
                        aria-label="Quantity"
                        className="w-full min-w-0 px-1 py-2.5 border-0 text-center text-sm bg-transparent text-gray-900 focus:outline-none focus:ring-0 disabled:text-gray-400 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                      <button
                        type="button"
                        onClick={() => updateQuantity(row, row.quantity + 1)}
                        disabled={!row.product}
                        className="px-2.5 py-2.5 text-gray-500 hover:bg-gray-50 disabled:opacity-30 disabled:cursor-not-allowed flex-shrink-0"
                        aria-label="Increase quantity"
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="w-32 flex-shrink-0">
                    <label className="block text-xs font-semibold text-gray-500 mb-1.5">Amount</label>
                    <div className="px-3 py-2.5 rounded-xl bg-white border border-gray-100 text-sm font-semibold text-gray-900 flex items-center h-[42px]">
                      {!row.product || (row.product.hasVariants && !row.variantId) ? (
                        <span className="text-gray-300">—</span>
                      ) : row.pricingLoading ? (
                        <Loader2 size={14} className="animate-spin text-gray-400" />
                      ) : (
                        formatPrice(rowPrice(row) * row.quantity)
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => removeRow(row.key)}
                    className="mt-6 p-2.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors flex-shrink-0"
                    aria-label="Remove product"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={addRow}
            className="w-full flex items-center justify-center gap-2 py-3 border border-dashed border-gray-300 rounded-xl text-sm font-medium text-gray-500 hover:border-primary-400 hover:text-primary-600 hover:bg-primary-50/40 transition-all"
          >
            <Plus size={16} /> Add Another Product
          </button>

          <div className="flex items-center justify-between pt-4 border-t border-gray-100">
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Estimated Total <span className="normal-case font-normal">(excl. GST)</span></p>
              <p className="text-2xl font-bold text-gray-900">{formatPrice(grandTotal)}</p>
            </div>
            <p className="text-xs text-gray-400 text-right max-w-xs">Your own prices for these quantities. GST and shipping are added on the order.</p>
          </div>

          {!signedIn ? (
            <div className="rounded-xl border border-primary-100 bg-primary-50/60 p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
              <p className="text-sm text-gray-700">Sign in to send this request. When our team accepts it, it becomes an order on your account.</p>
              <Link href="/login?redirect=/bulk-orders" className="btn-primary gap-2 whitespace-nowrap"><LogIn size={16} /> Sign in to continue</Link>
            </div>
          ) : (
            <>
              <FormSection icon={Building2} title="Company & contact">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <ConfirmField icon={Building2} label="Company Name" required>
                    <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} className="input-base" placeholder="Acme Traders" />
                  </ConfirmField>
                  <ConfirmField icon={FileBadge} label="GST Number">
                    <input value={gstNumber} onChange={(e) => setGstNumber(e.target.value)} className="input-base uppercase" placeholder="Optional, shown on the invoice" />
                  </ConfirmField>
                  <ConfirmField icon={Mail} label="Contact Person" required>
                    <input value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} className="input-base" placeholder="Your name" />
                  </ConfirmField>
                  <ConfirmField icon={Phone} label="Mobile Number" required>
                    <input value={mobileNumber} onChange={(e) => setMobileNumber(e.target.value)} className="input-base" placeholder="+91 98765 43210" />
                  </ConfirmField>
                  <ConfirmField icon={Mail} label="Email" required>
                    <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="input-base" placeholder="you@company.com" />
                  </ConfirmField>
                  <ConfirmField icon={CalendarDays} label="Expected Delivery Date" required>
                    <input type="date" value={expectedDeliveryDate} onChange={(e) => setExpectedDeliveryDate(e.target.value)} className="input-base" min={new Date().toISOString().split("T")[0]} />
                  </ConfirmField>
                </div>
              </FormSection>

              <FormSection icon={Truck} title="Delivery address">
                <AddressFields value={shipping} onChange={setShipping} idPrefix="ship" />
              </FormSection>

              <FormSection icon={Receipt} title="Billing address">
                <label className="flex items-center gap-2 text-sm text-gray-700 mb-3">
                  <input type="checkbox" checked={billingSame} onChange={(e) => { setBillingSame(e.target.checked); if (!e.target.checked && !billing.street) setBilling({ ...shipping }) }} className="accent-primary-600 w-4 h-4" />
                  Same as the delivery address
                </label>
                {!billingSame && <AddressFields value={billing} onChange={setBilling} idPrefix="bill" />}
              </FormSection>

              <FormSection icon={CreditCard} title="Payment">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {PAYMENT_METHODS.map((m) => (
                    <label key={m.value} className={`flex items-start gap-2.5 p-3 rounded-xl border-2 cursor-pointer transition ${paymentMethod === m.value ? "border-primary-500 bg-primary-50" : "border-gray-200 hover:border-gray-300"}`}>
                      <input type="radio" name="bulk-payment" checked={paymentMethod === m.value} onChange={() => setPaymentMethod(m.value)} className="accent-primary-600 mt-0.5" />
                      <span>
                        <span className="block text-sm font-medium text-gray-900">{m.label}</span>
                        <span className="block text-xs text-gray-500">{m.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
                <p className="text-xs text-gray-400 mt-2">Nothing is charged now. You pay for the order after our team accepts the request.</p>
              </FormSection>

              <FormSection icon={MessageSquare} title="Notes for our team (optional)">
                <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className="input-base" placeholder="Anything we should know: delivery timing, packing, part deliveries…" />
              </FormSection>

              {formError && <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl px-4 py-3">{formError}</p>}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleSubmitRequest}
                  disabled={submitting || !rows.some((r) => r.product)}
                  className="btn-primary gap-2 text-base px-6 py-3.5 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {submitting ? <><Loader2 size={18} className="animate-spin" /> Submitting...</> : <><FileText size={18} /> Submit Bulk Order Request <ArrowRight size={18} /></>}
                </button>
              </div>
              <p className="text-xs text-gray-400 text-center">
                Our team reviews the request. Once accepted, it becomes an order with these products, addresses and payment method, and appears under My Orders.
              </p>
            </>
          )}
        </div>
    </>
  )

  return (
    <div className="min-h-screen bg-gray-50/60">
      <div className="section-container py-10 lg:py-14">
        {!signedIn ? (
          listLoading ? <div className="h-64 rounded-2xl bg-gray-100 animate-pulse" /> : form
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-6 items-start">
            {/* Left: new request + the customer's requests */}
            <aside className="card-base-static p-4 lg:sticky lg:top-40 space-y-4">
              <button
                type="button"
                onClick={() => setView({ kind: "new" })}
                className={`w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold transition ${
                  showForm ? "bg-primary-600 text-white shadow-sm" : "bg-primary-50 text-primary-700 hover:bg-primary-100"
                }`}
              >
                <Plus size={16} /> New Bulk Request
              </button>

              <div>
                <p className="px-1 mb-2 text-xs font-semibold text-gray-500 uppercase tracking-wide">My requests {myRequests.length > 0 && `(${myRequests.length})`}</p>
                {listLoading ? (
                  <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-16 rounded-xl bg-gray-100 animate-pulse" />)}</div>
                ) : myRequests.length === 0 ? (
                  <div className="px-3 py-6 text-center text-sm text-gray-400">
                    <PackageOpen size={28} className="mx-auto mb-2 text-gray-300" />
                    No bulk requests yet
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-[60vh] overflow-y-auto pr-1">
                    {myRequests.map((r) => {
                      const meta = STATUS_META[r.status] || STATUS_META.PENDING
                      const active = view?.kind === "request" && view.id === r.id
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setView({ kind: "request", id: r.id })}
                          className={`w-full text-left px-3 py-2.5 rounded-xl border transition ${
                            active ? "border-primary-400 bg-primary-50" : "border-transparent hover:bg-gray-50"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-gray-900 truncate">{r.bulkOrderNumber}</span>
                            <span className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold ${meta.className}`}>{meta.label}</span>
                          </div>
                          <p className="text-xs text-gray-500 truncate mt-0.5">{r.products}</p>
                          <p className="text-[11px] text-gray-400 mt-0.5">{new Date(r.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</p>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            </aside>

            {/* Right: the form, or the chosen request */}
            <section className="min-w-0">
              {showForm ? form : selected ? <RequestDetail r={selected} /> : <div className="h-64 rounded-2xl bg-gray-100 animate-pulse" />}
            </section>
          </div>
        )}
      </div>
    </div>
  )
}

function RequestDetail({ r }: { r: BulkOrderRequest }) {
  const meta = STATUS_META[r.status] || STATUS_META.PENDING
  const StatusIcon = meta.icon
  return (
    <div className="card-base-static p-6 sm:p-8 animate-fade-in-up">
      <div className="flex items-start justify-between gap-3 mb-6">
        <div>
          <span className="eyebrow">Bulk request</span>
          <h1 className="heading-lg">{r.bulkOrderNumber}</h1>
          <p className="text-xs text-gray-400 mt-1">Submitted {new Date(r.createdAt).toLocaleString("en-IN")}</p>
        </div>
        <span className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap ${meta.className}`}>
          <StatusIcon size={13} /> {meta.label}
        </span>
      </div>

      {r.adminComment && (
        <div className={`mb-6 p-4 rounded-xl text-sm flex gap-2 ${r.status === "ACCEPTED" ? "bg-green-50 text-green-800" : r.status === "REJECTED" ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-800"}`}>
          <MessageSquare size={16} className="flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-xs uppercase tracking-wide mb-0.5">Note from our team</p>
            <p>{r.adminComment}</p>
          </div>
        </div>
      )}
      {r.status === "PENDING" && !r.adminComment && (
        <p className="mb-6 p-4 rounded-xl text-sm bg-amber-50 text-amber-800">Our team is reviewing this request. You&apos;ll see their answer here.</p>
      )}

      {r.order && (
        <div className="mb-6 p-4 rounded-xl bg-green-50 border border-green-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm text-green-800">
            <p className="font-semibold">Order #{r.order.orderNumber.slice(0, 8).toUpperCase()} created</p>
            <p className="text-xs mt-0.5">Total {formatPrice(Number(r.order.totalAmount))} incl. GST · {r.order.status.charAt(0) + r.order.status.slice(1).toLowerCase()}</p>
          </div>
          <Link href={`/orders/${r.order.id}`} className="btn-primary gap-1.5 text-sm whitespace-nowrap">View order <ExternalLink size={14} /></Link>
        </div>
      )}

      {r.items && r.items.length > 0 ? (
        <div className="mb-6 overflow-x-auto rounded-xl border border-gray-100">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Product</th>
                <th className="text-right px-4 py-2.5 font-semibold">Qty</th>
                <th className="text-right px-4 py-2.5 font-semibold">Price / unit</th>
                <th className="text-right px-4 py-2.5 font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {r.items.map((l, i) => (
                <tr key={i}>
                  <td className="px-4 py-2.5 text-gray-900">
                    {l.title}
                    {l.variantLabel && <span className="block text-xs text-gray-500">{l.variantLabel}</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right text-gray-700">{l.quantity}</td>
                  <td className="px-4 py-2.5 text-right text-gray-700">{formatPrice(l.unitPrice)}</td>
                  <td className="px-4 py-2.5 text-right font-medium text-gray-900">{formatPrice(l.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-gray-50">
                <td colSpan={3} className="px-4 py-2.5 text-right text-xs font-semibold text-gray-500 uppercase tracking-wide">Total (excl. GST)</td>
                <td className="px-4 py-2.5 text-right font-bold text-gray-900">{formatPrice(r.items.reduce((s, l) => s + l.lineTotal, 0))}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-sm mb-6">
          <div className="sm:col-span-2">
            <dt className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Products</dt>
            <dd className="text-gray-800">{r.products}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="flex items-center gap-1 text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1"><Layers size={11} /> Quantity</dt>
            <dd className="text-gray-800">{r.quantity}</dd>
          </div>
          <div>
            <dt className="flex items-center gap-1 text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1"><Wallet size={11} /> Budget / estimate</dt>
            <dd className="text-gray-800 font-semibold">{r.budget}</dd>
          </div>
        </dl>
      )}

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-sm">
        <div>
          <dt className="flex items-center gap-1 text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1"><Building2 size={11} /> Company</dt>
          <dd className="text-gray-800">
            {r.companyName}
            {r.gstNumber && <span className="block text-xs text-gray-500">GSTIN {r.gstNumber}</span>}
            {r.contactPerson && <span className="block text-xs text-gray-500">{r.contactPerson}{r.mobileNumber ? ` · ${r.mobileNumber}` : ""}</span>}
          </dd>
        </div>
        <div>
          <dt className="flex items-center gap-1 text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1"><CalendarDays size={11} /> Expected delivery</dt>
          <dd className="text-gray-800">{new Date(r.expectedDeliveryDate).toLocaleDateString("en-IN")}</dd>
        </div>
        {r.shippingAddress && (
          <div>
            <dt className="flex items-center gap-1 text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1"><Truck size={11} /> Delivery address</dt>
            <dd className="text-gray-800"><AddressText a={r.shippingAddress} /></dd>
          </div>
        )}
        {r.billingAddress && (
          <div>
            <dt className="flex items-center gap-1 text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1"><Receipt size={11} /> Billing address</dt>
            <dd className="text-gray-800"><AddressText a={r.billingAddress} /></dd>
          </div>
        )}
        {r.paymentMethod && (
          <div>
            <dt className="flex items-center gap-1 text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1"><CreditCard size={11} /> Payment</dt>
            <dd className="text-gray-800">{PAYMENT_METHODS.find((m) => m.value === r.paymentMethod)?.label || r.paymentMethod}</dd>
          </div>
        )}
      </dl>

      {r.attachmentUrl && (
        <a href={r.attachmentUrl} target="_blank" rel="noopener noreferrer" className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-primary-600 hover:text-primary-700">
          <Paperclip size={13} /> View attachment
        </a>
      )}
    </div>
  )
}

function AddressText({ a }: { a: Partial<Address> }) {
  return (
    <>
      <span className="block font-medium">{a.fullName}</span>
      <span className="block">{[a.street, a.apartment, a.landmark].filter(Boolean).join(", ")}</span>
      <span className="block">{[a.city, a.state, a.zip].filter(Boolean).join(", ")}{a.country ? `, ${a.country}` : ""}</span>
      {a.phone && <span className="block text-xs text-gray-500">{a.phone}</span>}
    </>
  )
}

function FormSection({ icon: Icon, title, children }: { icon: any; title: string; children: React.ReactNode }) {
  return (
    <div className="pt-6 border-t border-gray-100">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900 mb-3"><Icon size={16} className="text-primary-600" /> {title}</h3>
      {children}
    </div>
  )
}

/** Address fields as at checkout; a 6-digit PIN code fills in the city and state. */
function AddressFields({ value, onChange, idPrefix }: { value: Address; onChange: (a: Address) => void; idPrefix: string }) {
  const set = (patch: Partial<Address>) => onChange({ ...value, ...patch })
  const [looking, setLooking] = useState(false)
  const onZip = async (zip: string) => {
    set({ zip })
    if (!/^\d{6}$/.test(zip) || value.country !== "India") return
    setLooking(true)
    try {
      const r = await lookupPincode(zip)
      if (r) onChange({ ...value, zip, city: r.district || value.city, state: r.state || value.state })
    } finally {
      setLooking(false)
    }
  }
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <ConfirmField icon={Mail} label="Receiver's name" required>
        <input id={`${idPrefix}-name`} value={value.fullName} onChange={(e) => set({ fullName: e.target.value })} className="input-base" placeholder="Full name" />
      </ConfirmField>
      <ConfirmField icon={Phone} label="Phone" required>
        <input value={value.phone} onChange={(e) => set({ phone: e.target.value })} className="input-base" placeholder="+91 98765 43210" />
      </ConfirmField>
      <ConfirmField icon={MapPin} label="Street address" required full>
        <input value={value.street} onChange={(e) => set({ street: e.target.value })} className="input-base" placeholder="Building, street, area" />
      </ConfirmField>
      <ConfirmField icon={MapPin} label="Unit / floor">
        <input value={value.apartment} onChange={(e) => set({ apartment: e.target.value })} className="input-base" placeholder="Optional" />
      </ConfirmField>
      <ConfirmField icon={MapPin} label="Landmark">
        <input value={value.landmark} onChange={(e) => set({ landmark: e.target.value })} className="input-base" placeholder="Optional" />
      </ConfirmField>
      <ConfirmField icon={MapPin} label="PIN code" required>
        <div className="relative">
          <input value={value.zip} onChange={(e) => onZip(e.target.value.trim())} inputMode="numeric" maxLength={6} className="input-base" placeholder="302001" />
          {looking && <Loader2 size={14} className="animate-spin text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />}
        </div>
      </ConfirmField>
      <ConfirmField icon={MapPin} label="City" required>
        <input value={value.city} onChange={(e) => set({ city: e.target.value })} className="input-base" placeholder="City" />
      </ConfirmField>
      <ConfirmField icon={MapPin} label="State" required>
        <select value={value.state} onChange={(e) => set({ state: e.target.value })} className="input-base">
          <option value="">Choose state…</option>
          {INDIAN_STATES.map((st) => <option key={st} value={st}>{st}</option>)}
        </select>
      </ConfirmField>
      <ConfirmField icon={MapPin} label="Country" required>
        <input value={value.country} onChange={(e) => set({ country: e.target.value })} className="input-base" />
      </ConfirmField>
    </div>
  )
}

function ConfirmField({
  icon: Icon, label, required, full, children,
}: { icon: any; label: string; required?: boolean; full?: boolean; children: React.ReactNode }) {
  return (
    <div className={full ? "sm:col-span-2" : ""}>
      <label className="flex items-center gap-1.5 text-xs font-medium text-gray-700 mb-1">
        <Icon size={13} className="text-gray-400" /> {label} {required && <span className="text-red-500">*</span>}
      </label>
      {children}
    </div>
  )
}
