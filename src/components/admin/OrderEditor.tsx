"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, Plus, Search, Trash2, UserPlus, X } from "lucide-react"
import { formatPrice } from "@/lib/utils"
import { FormField } from "@/components/admin/FormField"

const inputCls = "px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 w-full"

const BUILTIN_ROLE_OPTIONS = [
  { value: "enum:BUYER", label: "Buyer" },
  { value: "enum:VENDOR", label: "Vendor" },
  { value: "enum:DISTRIBUTOR", label: "Distributor" },
  { value: "enum:ADMIN", label: "Admin" },
]

const emptyAddress = { fullName: "", phone: "", email: "", street: "", apartment: "", landmark: "", city: "", state: "", zip: "", country: "India" }
type Address = typeof emptyAddress

interface Customer { id: string; firstName: string; lastName: string; email: string; phone?: string | null; companyName?: string | null }
interface ProductHit {
  id: string; title: string; sku: string | null; thumbnail: string | null; unitPrice: number; hasVariants: boolean; available: number
  variants: { id: string; sku: string; label: string; price: number; available: number }[]
}
interface Line {
  key: string
  id?: string
  productId: string
  title: string
  sku?: string | null
  variantId: string
  variants: ProductHit["variants"]
  hasVariants: boolean
  quantity: string
  /** Price per unit excluding GST — what is saved on the order. */
  unitPrice: string
  /** Line discount in % of the price before GST (the invoice's Disc. % column). */
  discount?: string
  /** The GST-inclusive price the admin typed while "Prices include GST" was on; unitPrice is derived from it. */
  inclPrice?: string
  /** The admin typed this price, so role pricing must not overwrite it. */
  priceTouched?: boolean
  /** Units in stock when the line was added (unknown for lines loaded from an existing order — the server checks those). */
  available?: number
  /** Offer picked for this product: a rule id, "none", or unset = best offer automatically. */
  offerChoice?: string
  /** Price details and offers for this customer, from the last quote. */
  quote?: Quote
  /** A free (buy X get Y) line added from an offer. */
  free?: boolean
}

interface QuoteOffer { ruleId: string; name: string; summary: string; condition: string | null; unitsNeeded: number; eligible: boolean; savings: number; validUntil: string | null }
interface Quote {
  unitPrice: number | null; listPrice?: number; appliedRule?: string; roleName?: string | null
  breaks?: { minQty: number; price: number }[]
  offers?: QuoteOffer[]; appliedOfferId?: string | null
  offerDiscountPerUnit?: number; offerRuleName?: string | null; qtyDiscountPerUnit?: number; qtyRuleName?: string | null
  netUnitPrice?: number
}
interface FreeItem { ruleName: string; buyProductId: string; freeProductId: string; freeTitle: string; quantity: number }

const PRICE_SOURCE: Record<string, string> = { contract: "Contract price", role: "Role price", tier: "Bulk tier price", discount: "Sale price" }

const num = (v: string) => (v === "" || isNaN(Number(v)) ? 0 : Number(v))
const round2 = (n: number) => Math.round(n * 100) / 100
const customerName = (c: Customer) => `${c.firstName} ${c.lastName}`.trim()
let keySeed = 0
const newKey = () => `l${++keySeed}`

function AddressForm({ value, onChange, errors }: { value: Address; onChange: (a: Address) => void; errors: Record<string, string> }) {
  const set = (k: keyof Address) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [k]: e.target.value })
  const field = (k: keyof Address, label: string, required = true, span = "") => (
    <FormField label={label} required={required} className={span}>
      <input value={value[k]} onChange={set(k)} className={`${inputCls} ${errors[k] ? "!border-red-400" : ""}`} />
      {errors[k] && <p className="text-xs text-red-500">{errors[k]}</p>}
    </FormField>
  )
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {field("fullName", "Full name")}
      {field("phone", "Phone")}
      {field("email", "Email", false, "sm:col-span-2")}
      {field("street", "Street address", true, "sm:col-span-2")}
      {field("apartment", "Apartment / building", false)}
      {field("landmark", "Landmark", false)}
      {field("city", "City")}
      {field("state", "State")}
      {field("zip", "PIN / ZIP code")}
      {field("country", "Country")}
    </div>
  )
}

function validateAddress(a: Address): Record<string, string> {
  const e: Record<string, string> = {}
  if (!a.fullName.trim()) e.fullName = "Required"
  if (!/^\+?[\d\s-]{7,15}$/.test(a.phone.trim())) e.phone = "Enter a valid phone number"
  if (a.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email)) e.email = "Enter a valid email"
  for (const k of ["street", "city", "state", "zip", "country"] as const) if (!a[k].trim()) e[k] = "Required"
  return e
}

const toAddress = (a: any): Address => ({
  ...emptyAddress,
  ...(a || {}),
  fullName: a?.fullName || a?.name || "",
  street: a?.street || a?.line1 || "",
  zip: a?.zip || a?.postalCode || "",
})

export default function OrderEditor({ order }: { order?: any }) {
  const router = useRouter()
  const isEdit = !!order
  const token = typeof window !== "undefined" ? localStorage.getItem("token") : ""
  const auth = { Authorization: `Bearer ${token}` }

  // ── Customer ──
  const [customer, setCustomer] = useState<Customer | null>(order?.user ? { ...order.user, id: order.userId } : null)
  const [customerQuery, setCustomerQuery] = useState("")
  const [customerHits, setCustomerHits] = useState<Customer[]>([])
  const [customerOpen, setCustomerOpen] = useState(false)
  const [showNewClient, setShowNewClient] = useState(false)
  const [roles, setRoles] = useState<{ id: string; label: string }[]>([])
  const [newClient, setNewClient] = useState({ firstName: "", lastName: "", email: "", role: "enum:BUYER" })
  const [newClientError, setNewClientError] = useState("")
  const [creatingClient, setCreatingClient] = useState(false)

  // ── Addresses ──
  const [shipping, setShipping] = useState<Address>(toAddress(order?.shippingAddress))
  const [billing, setBilling] = useState<Address>(toAddress(order?.billingAddress || order?.shippingAddress))
  const [sameBilling, setSameBilling] = useState(() => !order || JSON.stringify(toAddress(order.billingAddress || order.shippingAddress)) === JSON.stringify(toAddress(order.shippingAddress)))
  const [shipErrors, setShipErrors] = useState<Record<string, string>>({})
  const [billErrors, setBillErrors] = useState<Record<string, string>>({})

  // ── Lines ──
  const [lines, setLines] = useState<Line[]>(() =>
    (order?.items || []).map((i: any): Line => ({
      key: newKey(),
      id: i.id,
      productId: i.productId,
      // The API appends the variant to the title; show the bare product name and let the variant select carry it.
      title: i.metadata?.variant?.label ? String(i.product.title).replace(` (${i.metadata.variant.label})`, "") : i.product.title,
      sku: i.product.sku,
      variantId: i.variantId || "",
      variants: [],
      hasVariants: !!i.variantId,
      quantity: String(i.quantity),
      unitPrice: String(Number(i.unitPrice)),
      discount: Number(i.discountPercent ?? 0) ? String(Number(i.discountPercent)) : "",
    })),
  )
  const [productQuery, setProductQuery] = useState("")
  const [productHits, setProductHits] = useState<ProductHit[]>([])
  const [productOpen, setProductOpen] = useState(false)
  // Keyboard flow: arrow keys pick a search hit, Enter adds it, then focus moves qty -> price -> back to search.
  const [productActive, setProductActive] = useState(0)
  const [focusTarget, setFocusTarget] = useState<{ key: string; field: "qty" | "price" | "disc" | "variant" } | null>(null)
  const productInput = useRef<HTMLInputElement>(null)

  // ── Amounts ──
  const [discount, setDiscount] = useState(isEdit ? String(Number(order.discountAmount ?? 0)) : "0")
  const [shippingFee, setShippingFee] = useState(isEdit ? String(Number(order.shippingAmount ?? 0)) : "0")
  const [shippingTouched, setShippingTouched] = useState(isEdit)
  const [totalOverride, setTotalOverride] = useState<string | null>(null)
  const [notes, setNotes] = useState<string>(order?.notes || "")
  const [freeItems, setFreeItems] = useState<FreeItem[]>([])
  const [cartOffer, setCartOffer] = useState<{ amount: number; ruleName: string | null } | null>(null)
  const [customerRole, setCustomerRole] = useState<string | null>(null)
  const [invoiceNumber, setInvoiceNumber] = useState<string>(order?.invoiceNumber || "")
  /** Price inputs take GST-inclusive prices; GST is then taken out of the price instead of added on top. */
  const [inclGst, setInclGst] = useState(false)
  const [rates, setRates] = useState<{ cgst: number; sgst: number; igst: number }>(() => {
    // Rates as % of the value the order was taxed on (older orders: the whole subtotal).
    const old = Number(order?.taxableAmount ?? order?.subtotal ?? 0)
    const r = (a: any) => (old > 0 ? Math.round((Number(a ?? 0) / old) * 100 * 1000) / 1000 : 0)
    return { cgst: r(order?.cgstAmount), sgst: r(order?.sgstAmount), igst: r(order?.igstAmount) }
  })

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  const gstPct = round2(rates.cgst + rates.sgst + rates.igst)
  const gstFactor = 1 + gstPct / 100
  /** What the price box shows: the excl.-GST price, or with the toggle on the GST-inclusive one. */
  const shownPrice = (l: Line) => (inclGst ? l.inclPrice ?? (l.unitPrice === "" ? "" : String(round2(num(l.unitPrice) * gstFactor))) : l.unitPrice)

  // The GST rate can change (other state, other customer): keep the inclusive prices typed and re-derive the excl. price.
  useEffect(() => {
    setLines((prev) => prev.map((l) => (l.inclPrice !== undefined ? { ...l, unitPrice: l.inclPrice === "" ? "" : String(num(l.inclPrice) / gstFactor) } : l)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gstPct])

  const toggleInclGst = () => {
    if (inclGst) {
      // Back to excl.-GST prices: settle each derived price at 2 decimals, as it will be saved.
      setLines((prev) => prev.map((l) => (l.inclPrice !== undefined ? { ...l, unitPrice: l.unitPrice === "" ? "" : String(round2(num(l.unitPrice))), inclPrice: undefined } : l)))
    }
    setInclGst(!inclGst)
    setTotalOverride(null)
  }

  // Roles for the "new client" form.
  useEffect(() => {
    fetch("/api/roles", { headers: auth }).then((r) => r.json()).then((d) => setRoles(d.roles || [])).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Existing orders: load each variant product's variants so the variant can still be switched.
  useEffect(() => {
    if (!isEdit) return
    const withVariant = lines.filter((l) => l.variantId)
    if (withVariant.length === 0) return
    ;(async () => {
      const cache = new Map<string, ProductHit["variants"]>()
      for (const l of withVariant) {
        if (cache.has(l.productId)) continue
        const res = await fetch(`/api/orders/admin/product-search?q=${encodeURIComponent(l.sku || l.title)}`, { headers: auth }).then((r) => r.json()).catch(() => null)
        const hit = (res?.products || []).find((p: ProductHit) => p.id === l.productId)
        if (hit) cache.set(l.productId, hit.variants)
      }
      setLines((prev) => prev.map((l) => (cache.has(l.productId) && l.variants.length === 0 ? { ...l, variants: cache.get(l.productId)! } : l)))
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Customer search (debounced).
  useEffect(() => {
    if (isEdit || !customerOpen) return
    const t = setTimeout(() => {
      fetch(`/api/users?search=${encodeURIComponent(customerQuery)}&take=8`, { headers: auth })
        .then((r) => r.json())
        .then((d) => setCustomerHits(d.users || []))
        .catch(() => setCustomerHits([]))
    }, 200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerQuery, customerOpen])

  // Product search (debounced).
  useEffect(() => {
    if (!productOpen) return
    const t = setTimeout(() => {
      fetch(`/api/orders/admin/product-search?q=${encodeURIComponent(productQuery)}`, { headers: auth })
        .then((r) => r.json())
        .then((d) => setProductHits(d.products || []))
        .catch(() => setProductHits([]))
    }, 200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productQuery, productOpen])
  useEffect(() => setProductActive(0), [productHits])

  // Prices follow the selected customer: their role price (or contract / tier / base price) for each line's quantity.
  // Lines of an existing order keep their saved price, and a price the admin typed is never overwritten.
  // Offers (dynamic rules) are worked out for every line too: the chosen offer is taken off the price of lines the
  // admin has not priced by hand, and shown on the others.
  const isPriced = (l: Line) => !!l.id || !!l.priceTouched
  const quoteKey = JSON.stringify([customer?.id, lines.filter((l) => !l.free).map((l) => [l.key, l.productId, l.variantId, l.quantity, isPriced(l), l.offerChoice || "", isPriced(l) ? l.unitPrice : null])])
  useEffect(() => {
    // Without a client the quote still lists the offers, at the general (base / bulk tier) price.
    const todo = lines.filter((l) => l.productId && !l.free)
    if (todo.length === 0) { setFreeItems([]); setCartOffer(null); return }
    const t = setTimeout(() => {
      fetch("/api/orders/admin/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth },
        body: JSON.stringify({
          userId: customer?.id,
          items: todo.map((l) => ({
            productId: l.productId,
            variantId: l.variantId || undefined,
            quantity: Math.max(1, num(l.quantity)),
            offerChoice: l.offerChoice || undefined,
            unitPrice: isPriced(l) && l.unitPrice !== "" ? round2(num(l.unitPrice)) : undefined,
          })),
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!d?.prices) return
          setFreeItems(d.freeItems || [])
          setCartOffer(d.cartDiscount || null)
          setCustomerRole(d.roleName || null)
          setLines((prev) => prev.map((l) => {
            const i = todo.findIndex((x) => x.key === l.key)
            const q: Quote | null = i >= 0 ? d.prices[i] : null
            if (!q) return l
            if (isPriced(l) || q.unitPrice === null) return { ...l, quote: q }
            const price = String(q.netUnitPrice ?? q.unitPrice)
            return price !== l.unitPrice ? { ...l, quote: q, unitPrice: price, inclPrice: undefined } : { ...l, quote: q }
          }))
        })
        .catch(() => {})
    }, 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey])

  const addFreeItem = (f: FreeItem) => {
    setLines((prev) => [
      ...prev.filter((l) => !(l.free && l.productId === f.freeProductId)),
      { key: newKey(), productId: f.freeProductId, title: f.freeTitle, sku: null, variantId: "", variants: [], hasVariants: false, quantity: String(f.quantity), unitPrice: "0", priceTouched: true, free: true },
    ])
    resetTotal()
  }

  // New order: GST rates + default shipping come from the tax / shipping rules for this customer and state.
  const pricingKey = JSON.stringify([customer?.id, shipping.state, lines.map((l) => [l.productId, l.quantity, l.unitPrice])])
  useEffect(() => {
    if (isEdit || !customer || lines.length === 0) return
    const t = setTimeout(() => {
      fetch("/api/orders/admin/pricing", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth },
        body: JSON.stringify({
          userId: customer.id,
          state: shipping.state || undefined,
          items: lines.map((l) => ({ productId: l.productId, quantity: Math.max(1, num(l.quantity)), unitPrice: num(l.unitPrice) })),
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!d) return
          setRates(d.rates)
          if (!shippingTouched) setShippingFee(String(d.shipping ?? 0))
        })
        .catch(() => {})
    }, 400)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pricingKey])

  /** Line Disc. % (0–100) and the line amount after it, before GST. */
  const lineDisc = (l: Line) => Math.min(100, Math.max(0, num(l.discount ?? "")))
  const lineNet = (l: Line) => round2(num(l.quantity) * round2(num(l.unitPrice)) * (1 - lineDisc(l) / 100))

  // Any change to lines / discount / shipping recalculates the total again (drops a hand-typed total).
  const resetTotal = () => setTotalOverride(null)

  const totals = useMemo(() => {
    // Excl.-GST prices are saved at 2 decimals, so add them up the same way the server does.
    // Line amounts are after the line Disc. %, before GST (as the server stores them).
    const subtotal = round2(lines.reduce((s, l) => s + lineNet(l), 0))
    // The order discount also comes off before GST: GST is charged on the taxable value.
    const taxable = round2(Math.max(0, subtotal - num(discount)))
    // GST per line, rounded per line (as the server and Tally do), on each line's share of the taxable value.
    const gstOn = (v: number) => {
      const share = subtotal > 0 ? v / subtotal : 0
      const one = (pct: number) => round2(lines.reduce((s, l) => s + round2((lineNet(l) * share * pct) / 100), 0))
      return one(rates.cgst) + one(rates.sgst) + one(rates.igst)
    }
    const tax = round2(gstOn(taxable))
    const calculated = round2(taxable + tax + num(shippingFee))
    // With GST-inclusive prices GST is inside the typed price, never added again. Splitting a price into
    // price + GST can be off by a few paise; that gap is shown (and saved) as round off.
    const inclTotal = inclGst ? round2(lines.reduce((s, l) => s + num(l.quantity) * num(shownPrice(l)) * (1 - lineDisc(l) / 100), 0)) : 0
    const raw = inclGst ? round2(calculated + (inclTotal - round2(subtotal + gstOn(subtotal)))) : calculated
    return { subtotal, taxable, tax, calculated, roundOff: round2(raw - calculated), raw, total: totalOverride !== null ? num(totalOverride) : raw }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, rates, discount, shippingFee, totalOverride, inclGst])

  const updateLine = (key: string, patch: Partial<Line>) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))
    resetTotal()
  }

  const addProduct = (p: ProductHit) => {
    const first = p.variants[0]
    const key = newKey()
    setFocusTarget({ key, field: "qty" })
    setLines((prev) => [
      ...prev,
      {
        key, productId: p.id, title: p.title, sku: p.sku,
        variantId: p.hasVariants && first ? first.id : "",
        variants: p.variants, hasVariants: p.hasVariants && p.variants.length > 0,
        quantity: "1", unitPrice: String(p.hasVariants && first ? first.price : p.unitPrice),
        available: p.hasVariants && first ? first.available : p.available,
      },
    ])
    setProductQuery("")
    setProductOpen(false)
    setProductActive(0)
    resetTotal()
  }

  // Move focus to a line's field once it has rendered (used after adding a product and on Enter).
  useEffect(() => {
    if (!focusTarget) return
    const el = document.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-line="${focusTarget.key}"][data-field="${focusTarget.field}"]`)
    if (el) {
      el.focus()
      if (el instanceof HTMLInputElement) el.select()
      setFocusTarget(null)
    }
  }, [focusTarget, lines])

  /** Enter in a line field: qty -> price -> product search (so the next product can be typed straight away). */
  const onLineKey = (key: string, field: "qty" | "price" | "disc") => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return
    e.preventDefault()
    if (field === "qty") setFocusTarget({ key, field: "price" })
    else if (field === "price") setFocusTarget({ key, field: "disc" })
    else { productInput.current?.focus(); setProductOpen(true) }
  }

  const onProductSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setProductOpen(true); setProductActive((i) => Math.min(i + 1, Math.max(0, productHits.length - 1))) }
    else if (e.key === "ArrowUp") { e.preventDefault(); setProductActive((i) => Math.max(0, i - 1)) }
    else if (e.key === "Escape") setProductOpen(false)
    else if (e.key === "Enter") {
      e.preventDefault()
      const hit = productOpen ? productHits[productActive] ?? productHits[0] : undefined
      if (hit) addProduct(hit)
    }
  }

  const pickCustomer = async (c: Customer) => {
    setCustomer(c)
    setCustomerOpen(false)
    setCustomerQuery("")
    setError("")
    // Pre-fill the addresses from the customer's profile / saved address.
    let addr: any = null
    try {
      const u = await fetch(`/api/users/${c.id}`, { headers: auth }).then((r) => r.json())
      addr = (u.addresses || [])[0] || null
    } catch { /* fall back to name / email only */ }
    const base: Address = {
      ...emptyAddress,
      fullName: customerName(c), phone: c.phone || "", email: c.email,
      street: addr?.street || "", city: addr?.city || "", state: addr?.state || "", zip: addr?.zip || "", country: addr?.country || "India",
    }
    setShipping(base)
    setBilling(base)
  }

  const createClient = async () => {
    setNewClientError("")
    const { firstName, lastName, email, role } = newClient
    if (!firstName.trim() || !lastName.trim() || !email.trim()) { setNewClientError("First name, last name and email are required"); return }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setNewClientError("Enter a valid email"); return }
    setCreatingClient(true)
    try {
      const body: Record<string, string> = { firstName: firstName.trim(), lastName: lastName.trim(), email: email.trim(), status: "ACTIVE" }
      if (role.startsWith("enum:")) body.role = role.slice(5)
      else body.roleId = role
      const res = await fetch("/api/users", { method: "POST", headers: { "Content-Type": "application/json", ...auth }, body: JSON.stringify(body) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = Array.isArray(d.message) ? d.message.join(", ") : d.message
        setNewClientError(/exist/i.test(msg || "") ? "A user with this email already exists — search for them above" : msg || "Failed to create client")
        return
      }
      await pickCustomer({ id: d.id, firstName: d.firstName, lastName: d.lastName, email: d.email, phone: d.phone })
      setShowNewClient(false)
      setNewClient({ firstName: "", lastName: "", email: "", role: "enum:BUYER" })
    } catch {
      setNewClientError("Failed to create client")
    } finally {
      setCreatingClient(false)
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    if (!isEdit && !customer) { setError("Select a client for this order"); return }
    if (lines.length === 0) { setError("Add at least one product"); return }
    for (const l of lines) {
      if (l.hasVariants && !l.variantId) { setError(`Choose a variant for "${l.title}"`); return }
      if (!Number.isInteger(num(l.quantity)) || num(l.quantity) < 1) { setError(`Enter a quantity of 1 or more for "${l.title}"`); return }
      if (l.available !== undefined && num(l.quantity) > Math.max(0, l.available)) { setError(l.available <= 0 ? `"${l.title}" is out of stock` : `Only ${l.available} of "${l.title}" in stock`); return }
      if (l.unitPrice === "" || num(l.unitPrice) < 0) { setError(`Enter a price for "${l.title}"`); return }
    }
    const se = validateAddress(shipping)
    const be = sameBilling ? {} : validateAddress(billing)
    setShipErrors(se); setBillErrors(be)
    if (Object.keys(se).length || Object.keys(be).length) { setError("Please fix the highlighted address fields"); return }

    const clean = (a: Address) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]).filter(([, v]) => v !== ""))
    const body: any = {
      items: lines.map((l) => ({
        ...(l.id ? { id: l.id } : {}),
        productId: l.productId,
        ...(l.variantId ? { variantId: l.variantId } : {}),
        quantity: num(l.quantity),
        unitPrice: round2(num(l.unitPrice)),
        discountPercent: round2(lineDisc(l)),
      })),
      shippingAddress: clean(shipping),
      billingAddress: clean(sameBilling ? shipping : billing),
      discountAmount: round2(num(discount)),
      shippingAmount: round2(num(shippingFee)),
      notes: notes.trim() || undefined,
    }
    if (!isEdit) body.userId = customer!.id
    if (isEdit || invoiceNumber.trim()) body.invoiceNumber = invoiceNumber.trim()
    if (totalOverride !== null) body.totalAmount = round2(num(totalOverride))
    else if (inclGst && totals.roundOff !== 0) body.totalAmount = totals.raw

    setSaving(true)
    try {
      const res = await fetch(isEdit ? `/api/orders/${order.id}/edit` : "/api/orders/admin", {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json", ...auth },
        body: JSON.stringify(body),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(Array.isArray(d.message) ? d.message.join(", ") : d.message || "Failed to save order")
        return
      }
      router.push(`/admin/orders/${d.order.id}`)
    } catch {
      setError("Failed to save order")
    } finally {
      setSaving(false)
    }
  }

  const customerBox = useRef<HTMLDivElement>(null)
  const productBox = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (customerBox.current && !customerBox.current.contains(e.target as Node)) setCustomerOpen(false)
      if (productBox.current && !productBox.current.contains(e.target as Node)) setProductOpen(false)
    }
    document.addEventListener("mousedown", close)
    return () => document.removeEventListener("mousedown", close)
  }, [])

  const card = "admin-card-static p-6 space-y-4"
  const h2 = "font-semibold text-gray-900 dark:text-gray-100"

  return (
    <form onSubmit={submit} className="space-y-6 max-w-5xl">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <Link href={isEdit ? `/admin/orders/${order.id}` : "/admin/orders"} className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500"><ArrowLeft size={18} /></Link>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-100">{isEdit ? `Edit order #${order.orderNumber}` : "New order"}</h1>
        </div>
      </div>

      {/* Client */}
      <div className={card}>
        <h2 className={h2}>Client</h2>
        {isEdit ? (
          <div className="text-sm text-gray-700 dark:text-gray-300">
            <p className="font-medium">{customer ? customerName(customer) : "Guest"}</p>
            {customer?.email && <p className="text-gray-500">{customer.email}</p>}
          </div>
        ) : (
          <>
            {customer ? (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-2">
                <div className="text-sm">
                  <p className="font-medium text-gray-900 dark:text-gray-100">{customerName(customer)}</p>
                  <p className="text-gray-500">{customer.email}{customer.companyName ? ` · ${customer.companyName}` : ""}</p>
                  {customerRole && <p className="mt-1 inline-flex rounded-full bg-primary-50 dark:bg-primary-900/20 px-2 py-0.5 text-xs font-medium text-primary-700 dark:text-primary-300">{customerRole} pricing</p>}
                </div>
                <button type="button" onClick={() => setCustomer(null)} className="p-1.5 text-gray-400 hover:text-red-600" title="Change client"><X size={16} /></button>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row gap-3">
                <div ref={customerBox} className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                  <input
                    placeholder="Search client by name, email, phone or company..."
                    value={customerQuery}
                    onChange={(e) => { setCustomerQuery(e.target.value); setCustomerOpen(true) }}
                    onFocus={() => setCustomerOpen(true)}
                    className={`${inputCls} pl-9`}
                  />
                  {customerOpen && (
                    <ul className="absolute z-20 mt-1 w-full max-h-64 overflow-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-lg">
                      {customerHits.length === 0 && <li className="px-3 py-2 text-sm text-gray-400">No clients found</li>}
                      {customerHits.map((c) => (
                        <li key={c.id}>
                          <button type="button" onClick={() => pickCustomer(c)} className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 dark:hover:bg-gray-700">
                            <span className="font-medium text-gray-900 dark:text-gray-100">{customerName(c)}</span>
                            <span className="text-gray-500"> · {c.email}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <button type="button" onClick={() => setShowNewClient((v) => !v)} className="inline-flex items-center justify-center gap-2 px-4 py-2 border border-primary-600 text-primary-700 dark:text-primary-400 rounded-lg text-sm hover:bg-primary-50 dark:hover:bg-primary-900/20">
                  <UserPlus size={16} /> New client
                </button>
              </div>
            )}

            {showNewClient && !customer && (
              <div className="rounded-lg border border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50 p-4 space-y-3">
                <p className="text-sm font-medium text-gray-700 dark:text-gray-300">New client</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FormField label="First name" required><input value={newClient.firstName} onChange={(e) => setNewClient({ ...newClient, firstName: e.target.value })} className={inputCls} /></FormField>
                  <FormField label="Last name" required><input value={newClient.lastName} onChange={(e) => setNewClient({ ...newClient, lastName: e.target.value })} className={inputCls} /></FormField>
                  <FormField label="Email" required><input type="email" value={newClient.email} onChange={(e) => setNewClient({ ...newClient, email: e.target.value })} className={inputCls} /></FormField>
                  <FormField label="Role">
                    <select value={newClient.role} onChange={(e) => setNewClient({ ...newClient, role: e.target.value })} className={inputCls}>
                      {BUILTIN_ROLE_OPTIONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                      {roles.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                    </select>
                  </FormField>
                </div>
                {newClientError && <p className="text-sm text-red-600">{newClientError}</p>}
                <div className="flex gap-2">
                  <button type="button" onClick={() => setShowNewClient(false)} className="px-3 py-1.5 border border-gray-200 dark:border-gray-700 rounded-lg text-sm hover:bg-gray-100 dark:hover:bg-gray-800">Cancel</button>
                  <button type="button" onClick={createClient} disabled={creatingClient} className="px-3 py-1.5 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50">{creatingClient ? "Creating..." : "Create & select"}</button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Products */}
      <div className={card}>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h2 className={h2}>Products</h2>
          <div className="flex items-center gap-2.5 text-sm text-gray-600 dark:text-gray-400">
            <span id="incl-gst-label">Prices include GST{gstPct > 0 ? ` (${gstPct}%)` : ""}</span>
            <button
              type="button"
              role="switch"
              aria-checked={inclGst}
              aria-labelledby="incl-gst-label"
              onClick={toggleInclGst}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${inclGst ? "bg-primary-600" : "bg-gray-300 dark:bg-gray-600"}`}
            >
              <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${inclGst ? "translate-x-6" : "translate-x-1"}`} />
            </button>
          </div>
        </div>
        {inclGst && (
          <p className="text-xs text-gray-500 dark:text-gray-400 -mt-2">
            {gstPct > 0
              ? `Enter prices with GST included. Each price is split into the price before GST plus ${gstPct}% GST, so GST is not added a second time.`
              : !isEdit && !customer
                ? "Select a client to work out the GST rate."
                : "No GST applies to this order, so prices with and without GST are the same."}
          </p>
        )}
        {lines.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-gray-500 dark:text-gray-400 text-xs">
                <tr><th className="pb-2 pr-3 font-medium">Product</th><th className="pb-2 pr-3 font-medium w-24">Qty</th><th className="pb-2 pr-3 font-medium w-36">{inclGst ? "Price (incl. GST)" : "Price (excl. GST)"}</th><th className="pb-2 pr-3 font-medium w-20" title="Discount on the price before GST">Disc. %</th><th className="pb-2 pr-3 font-medium w-28 text-right">Line total</th><th className="pb-2 w-8"></th></tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {lines.map((l) => (
                  <tr key={l.key} className="align-top">
                    <td className="py-2 pr-3">
                      <p className="font-medium text-gray-900 dark:text-gray-100">{l.title}</p>
                      {l.hasVariants ? (
                        <select
                          value={l.variantId}
                          onChange={(e) => {
                            const v = l.variants.find((x) => x.id === e.target.value)
                            updateLine(l.key, { variantId: e.target.value, ...(v ? { unitPrice: String(v.price), inclPrice: undefined, available: v.available } : {}) })
                          }}
                          className={`${inputCls} mt-1`}
                        >
                          {l.variants.length === 0 && <option value={l.variantId}>Current variant</option>}
                          {l.variants.map((v) => <option key={v.id} value={v.id}>{v.label} — {v.sku} ({v.available} in stock)</option>)}
                        </select>
                      ) : (
                        l.sku && <p className="text-xs text-gray-500">SKU: {l.sku}</p>
                      )}
                      {l.free && <p className="mt-1 inline-flex rounded bg-purple-50 dark:bg-purple-900/20 px-1.5 py-0.5 text-[11px] font-semibold text-purple-700 dark:text-purple-300">FREE — from offer</p>}
                      {!l.free && l.quote && <LineOffers line={l} hasClient={!!customer} onChoose={(choice) => updateLine(l.key, { offerChoice: choice })} onUseOfferPrice={() => updateLine(l.key, { priceTouched: false, inclPrice: undefined })} />}
                    </td>
                    <td className="py-2 pr-3">
                      <input data-line={l.key} data-field="qty" onKeyDown={onLineKey(l.key, "qty")} type="number" min={1} step={1} value={l.quantity} onChange={(e) => updateLine(l.key, { quantity: e.target.value })} className={`${inputCls} ${l.available !== undefined && num(l.quantity) > Math.max(0, l.available) ? "!border-red-400" : ""}`} />
                      {l.available !== undefined && num(l.quantity) > Math.max(0, l.available) && <p className="text-xs text-red-500 mt-1">{l.available <= 0 ? "Out of stock" : `Only ${l.available} in stock`}</p>}
                    </td>
                    <td className="py-2 pr-3">
                      <input
                        data-line={l.key} data-field="price" onKeyDown={onLineKey(l.key, "price")}
                        type="number" min={0} step="0.01"
                        value={shownPrice(l)}
                        onChange={(e) => {
                          const v = e.target.value
                          if (inclGst) updateLine(l.key, { inclPrice: v, unitPrice: v === "" ? "" : String(num(v) / gstFactor), priceTouched: true })
                          else updateLine(l.key, { unitPrice: v, inclPrice: undefined, priceTouched: true })
                        }}
                        className={inputCls}
                      />
                      {inclGst && gstPct > 0 && l.unitPrice !== "" && (
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1 whitespace-nowrap">
                          {formatPrice(round2(num(l.unitPrice)))} + {formatPrice(round2(num(shownPrice(l)) - round2(num(l.unitPrice))))} GST
                        </p>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      <input
                        data-line={l.key} data-field="disc" onKeyDown={onLineKey(l.key, "disc")}
                        type="number" min={0} max={100} step="0.01" placeholder="0" value={l.discount ?? ""}
                        onChange={(e) => { updateLine(l.key, { discount: e.target.value }); resetTotal() }}
                        className={inputCls} aria-label="Line discount %"
                      />
                    </td>
                    <td className="py-2 pr-3 text-right font-medium text-gray-900 dark:text-gray-100 pt-4">
                      {formatPrice(round2(num(l.quantity) * num(shownPrice(l)) * (1 - lineDisc(l) / 100)))}
                      {inclGst && gstPct > 0 && <span className="block text-[11px] font-normal text-gray-500 dark:text-gray-400">incl. GST</span>}
                    </td>
                    <td className="py-2 pt-3"><button type="button" onClick={() => { setLines((p) => p.filter((x) => x.key !== l.key)); resetTotal() }} className="p-1.5 text-gray-400 hover:text-red-600" title="Remove"><Trash2 size={16} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div ref={productBox} className="relative">
          <Plus className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
          <input
            ref={productInput}
            onKeyDown={onProductSearchKey}
            placeholder="Add product — type a name or SKU, ↑/↓ to choose, Enter to add..."
            value={productQuery}
            onChange={(e) => { setProductQuery(e.target.value); setProductOpen(true) }}
            onFocus={() => setProductOpen(true)}
            className={`${inputCls} pl-9`}
          />
          {productOpen && (
            <ul className="absolute z-20 mt-1 w-full max-h-72 overflow-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-lg">
              {productHits.length === 0 && <li className="px-3 py-2 text-sm text-gray-400">No products found</li>}
              {productHits.map((p, i) => (
                <li key={p.id}>
                  <button type="button" onMouseEnter={() => setProductActive(i)} onClick={() => addProduct(p)} className={`w-full text-left px-3 py-2 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 ${i === productActive ? "bg-primary-50 dark:bg-gray-700" : ""} flex items-center justify-between gap-3`}>
                    <span className="min-w-0">
                      <span className="font-medium text-gray-900 dark:text-gray-100">{p.title}</span>
                      <span className="block text-xs text-gray-500">{p.sku ? `SKU ${p.sku} · ` : ""}{p.hasVariants ? `${p.variants.length} variants` : `${p.available} in stock`}</span>
                    </span>
                    <span className="text-gray-700 dark:text-gray-300 shrink-0">{p.hasVariants && p.variants.length ? `from ${formatPrice(Math.min(...p.variants.map((v) => v.price)))}` : formatPrice(p.unitPrice)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {freeItems.filter((f) => !lines.some((l) => l.free && l.productId === f.freeProductId && num(l.quantity) === f.quantity)).length > 0 && (
        <div className="admin-card-static p-4 space-y-2 -mt-3 border border-purple-100 dark:border-purple-900/40">
          {freeItems.filter((f) => !lines.some((l) => l.free && l.productId === f.freeProductId && num(l.quantity) === f.quantity)).map((f) => (
            <div key={f.ruleName + f.freeProductId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-purple-800 dark:text-purple-300"><b>{f.ruleName}:</b> {f.quantity} × {f.freeTitle} free</span>
              <button type="button" onClick={() => addFreeItem(f)} className="px-3 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-semibold hover:bg-purple-700">
                {lines.some((l) => l.free && l.productId === f.freeProductId) ? "Update free items" : "Add free items"}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Addresses */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className={card}>
          <h2 className={h2}>Shipping address</h2>
          <AddressForm value={shipping} onChange={(a) => { setShipping(a); setShipErrors({}) }} errors={shipErrors} />
        </div>
        <div className={card}>
          <div className="flex items-center justify-between gap-3">
            <h2 className={h2}>Billing address</h2>
            <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
              <input type="checkbox" checked={sameBilling} onChange={(e) => setSameBilling(e.target.checked)} className="accent-primary-600" /> Same as shipping
            </label>
          </div>
          {sameBilling ? <p className="text-sm text-gray-500">Billing address is the same as the shipping address.</p> : <AddressForm value={billing} onChange={(a) => { setBilling(a); setBillErrors({}) }} errors={billErrors} />}
        </div>
      </div>

      {/* Totals */}
      <div className={card}>
        <h2 className={h2}>Order summary</h2>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-3">
            <FormField label="Invoice number">
              <input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} maxLength={50} placeholder="Leave empty to use the order number" className={inputCls} />
              <p className="text-xs text-gray-400">Printed as the Invoice No. on this order&apos;s invoice.</p>
            </FormField>
            <FormField label="Notes"><textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} /></FormField>
          </div>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-gray-600 dark:text-gray-400">{inclGst ? "Subtotal (excl. GST)" : "Subtotal"}</span><span>{formatPrice(totals.subtotal)}</span></div>
            <div className="flex items-center justify-between gap-3"><span className="text-gray-600 dark:text-gray-400">Discount (₹, before GST)</span><input type="number" min={0} step="0.01" value={discount} onChange={(e) => { setDiscount(e.target.value); resetTotal() }} className={`${inputCls} !w-32 text-right`} /></div>
            {cartOffer && round2(num(discount)) !== round2(cartOffer.amount) && (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-green-50 dark:bg-green-900/20 px-3 py-2 text-xs text-green-800 dark:text-green-300">
                <span>Offer available: <b>{cartOffer.ruleName || "Order discount"}</b> ({formatPrice(cartOffer.amount)})</span>
                <button type="button" onClick={() => { setDiscount(String(round2(cartOffer.amount))); resetTotal() }} className="shrink-0 font-semibold underline">Apply</button>
              </div>
            )}
            <div className="flex items-center justify-between gap-3"><span className="text-gray-600 dark:text-gray-400">Shipping (₹)</span><input type="number" min={0} step="0.01" value={shippingFee} onChange={(e) => { setShippingFee(e.target.value); setShippingTouched(true); resetTotal() }} className={`${inputCls} !w-32 text-right`} /></div>
            {!inclGst && <div className="flex justify-between"><span className="text-gray-600 dark:text-gray-400">Taxable value</span><span>{formatPrice(totals.taxable)}</span></div>}
            <div className="flex justify-between"><span className="text-gray-600 dark:text-gray-400">GST / taxes{rates.cgst + rates.sgst + rates.igst > 0 ? ` (${round2(rates.cgst + rates.sgst + rates.igst)}%)` : ""}</span><span>{formatPrice(totals.tax)}{inclGst && totals.tax > 0 ? " (included)" : ""}</span></div>
            {inclGst && totals.roundOff !== 0 && totalOverride === null && (
              <div className="flex justify-between"><span className="text-gray-600 dark:text-gray-400">Round off</span><span>{totals.roundOff > 0 ? "+" : "-"}{formatPrice(Math.abs(totals.roundOff))}</span></div>
            )}
            <div className="flex items-center justify-between gap-3 border-t border-gray-100 dark:border-gray-800 pt-2">
              <span className="font-bold text-gray-900 dark:text-gray-100">Total (₹)</span>
              <input
                type="number" min={0} step="0.01"
                value={totalOverride !== null ? totalOverride : String(totals.raw)}
                onChange={(e) => setTotalOverride(e.target.value)}
                className={`${inputCls} !w-36 text-right font-bold`}
              />
            </div>
            <p className="text-xs text-gray-400">The total is recalculated whenever products, quantities, prices, discount or shipping change. You can also type a final total yourself; the difference is stored as round off on the invoice.</p>
          </div>
        </div>
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 rounded-lg px-3 py-2">{error}</p>}

      <div className="flex gap-3">
        <Link href={isEdit ? `/admin/orders/${order.id}` : "/admin/orders"} className="px-4 py-2.5 border border-gray-200 dark:border-gray-700 rounded-lg text-sm hover:bg-gray-50 dark:hover:bg-gray-800/50">Cancel</Link>
        <button type="submit" disabled={saving} className="px-5 py-2.5 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50">
          {saving ? "Saving..." : isEdit ? "Save changes" : "Create order"}
        </button>
      </div>
    </form>
  )
}

/** Under a product line: where the customer's price comes from, cheaper quantity breaks, and the offers on the product. */
function LineOffers({ line, hasClient, onChoose, onUseOfferPrice }: { line: Line; hasClient: boolean; onChoose: (choice: string | undefined) => void; onUseOfferPrice: () => void }) {
  const q = line.quote!
  const offers = q.offers || []
  const source = q.appliedRule && PRICE_SOURCE[q.appliedRule] ? (q.appliedRule === "role" && q.roleName ? `${q.roleName} price` : PRICE_SOURCE[q.appliedRule]) : null
  const perUnit = round2((q.offerDiscountPerUnit || 0) + (q.qtyDiscountPerUnit || 0))
  const appliedName = q.offerRuleName || q.qtyRuleName
  // Only a new line priced by hand can switch back to the offer price; lines already on the order keep their saved price.
  const priced = !line.id && !!line.priceTouched
  const totalQty = Math.max(1, num(line.quantity))
  return (
    <div className="mt-1.5 space-y-1 text-xs">
      {!hasClient && <p className="text-gray-400">General price shown — pick a client to see their own price.</p>}
      {q.unitPrice != null && (
        <p className="text-gray-500">
          {source ? <span className="font-medium text-green-700 dark:text-green-400">{source}</span> : "Base price"}: {formatPrice(q.unitPrice)}
          {q.listPrice != null && q.listPrice > q.unitPrice && <span className="ml-1 line-through">{formatPrice(q.listPrice)}</span>}
          {(q.breaks || []).slice(0, 2).map((b) => <span key={b.minQty} className="ml-2 whitespace-nowrap">· {b.minQty}+ units: {formatPrice(b.price)}</span>)}
        </p>
      )}
      {offers.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={line.offerChoice || ""}
            onChange={(e) => onChoose(e.target.value || undefined)}
            className="max-w-full rounded-md border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 px-2 py-1 text-xs"
            aria-label={`Offer for ${line.title}`}
          >
            <option value="">Best offer automatically ({offers.length} available)</option>
            {offers.map((o) => (
              <option key={o.ruleId} value={o.ruleId}>
                {o.name} — {o.summary}{!o.eligible && o.unitsNeeded > 0 ? ` (needs ${totalQty + o.unitsNeeded}+ units)` : !o.eligible ? " (not available)" : ""}
              </option>
            ))}
            <option value="none">No offer</option>
          </select>
          {appliedName && perUnit > 0 ? (
            <span className="inline-flex items-center rounded bg-green-50 dark:bg-green-900/20 px-1.5 py-0.5 font-semibold text-green-700 dark:text-green-400">
              {appliedName}: -{formatPrice(perUnit)}/unit
            </span>
          ) : q.appliedOfferId ? (
            <span className="inline-flex items-center rounded bg-purple-50 dark:bg-purple-900/20 px-1.5 py-0.5 font-semibold text-purple-700 dark:text-purple-300">
              {offers.find((o) => o.ruleId === q.appliedOfferId)?.name || "Offer"}: applied — free items below
            </span>
          ) : line.offerChoice && line.offerChoice !== "none" ? (
            <span className="text-amber-600">Condition not met at this quantity</span>
          ) : null}
        </div>
      )}
      {priced && appliedName && perUnit > 0 && q.netUnitPrice != null && round2(num(line.unitPrice)) !== q.netUnitPrice && (
        <p className="text-amber-700 dark:text-amber-400">
          This line has a price set by hand, so the offer is not in it.{" "}
          <button type="button" onClick={onUseOfferPrice} className="font-semibold underline">Use offer price ({formatPrice(q.netUnitPrice)})</button>
        </p>
      )}
    </div>
  )
}
