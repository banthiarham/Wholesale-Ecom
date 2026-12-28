"use client"

import { freeLinesFor, isRewardItem } from "@/lib/freeItems"
import RewardLines from "@/components/cart/RewardLines"
import CartBackOrderNotice from "@/components/backorders/CartBackOrderNotice"
import { syncOfferChoices } from "@/lib/offerChoices"
import { useEffect, useState, useCallback, useMemo } from "react"
import Link from "next/link"
import { ShoppingCart, ArrowLeft, Package, Trash2 } from "lucide-react"
import CartItemCard from "@/components/cart/CartItemCard"
import CartSummary from "@/components/cart/CartSummary"
import { formatPrice, getCartSessionId } from "@/lib/utils"
import { useTranslation } from "@/lib/i18n/LanguageProvider"
import { useStorefrontRules } from "@/lib/rules"
import { useAuth } from "@/lib/auth"

interface TierPrice { minQty: number; maxQty: number | null; price: string }
interface CartItem {
  id: string; quantity: number; unitPrice: number
  product: { id: string; title: string; handle: string; sku: string | null; thumbnail: string | null; moq: number; inventoryQuantity: number; unitPrice: string; compareAtPrice: string | null; tierPrices: TierPrice[] }
}
/** The coupon applied in the cart, carried to checkout for this browser tab. */
const CART_COUPON_KEY = "cartCoupon"

interface Totals { subtotal: number; itemCount: number; tax: number; shipping: number; couponDiscount: number; couponApplied: string | null; total: number }
interface CartData { cart: { id: string; items: CartItem[] }; totals: Totals }

/** A line that belongs to a configured package: priced by the package, so product offers don't apply to it. */
const isPackageLine = (item: any) => !!(item?.packageGroupId || item?.metadata?.packageId)

export default function CartPage() {
  const [data, setData] = useState<CartData | null>(null)
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState(false)
  const [couponLoading, setCouponLoading] = useState(false)
  const [couponError, setCouponError] = useState("")
  const [couponCode, setCouponCode] = useState<string | null>(null)
  const [couponDiscount, setCouponDiscount] = useState(0)
  const { t } = useTranslation()
  const { user } = useAuth()

  const cartItemsForRules = useMemo(
    // Real line quantities and the buyer's own prices (free buy-X-get-Y lines left out), the same basis the order is priced on.
    () => (data?.cart.items ?? []).filter((item: any) => item.metadata?.bogo !== true).map((item) => ({ id: item.product.id, categoryId: (item.product as any).categoryId ?? (item.product as any).category?.id, unitPrice: Number(item.unitPrice), quantity: item.quantity })),
    [data?.cart.items]
  )
  const { productDiscounts, cartDiscount, paymentMethodDiscount, bogo, shipping, taxes, minimumOrderQuantities, maximumOrderQuantities, checkoutRestrictions, quantityDiscounts, extraCharges, hiddenProductIds, hiddenPriceProductIds, nonPurchasableProducts } = useStorefrontRules(cartItemsForRules)

  const ruleProductDiscountMap = useMemo(() => {
    const m = new Map<string, { discountAmount: number; discountPercent: number; ruleName: string }>()
    for (const d of productDiscounts) m.set(d.productId, d)
    return m
  }, [productDiscounts])

  const bogoMap = useMemo(() => {
    const m = new Map<string, { buyQuantity: number; freeProductId: string; freeQuantity: number; ruleName: string }[]>()
    for (const b of bogo) { const arr = m.get(b.buyProductId) || []; arr.push(b); m.set(b.buyProductId, arr) }
    return m
  }, [bogo])

  const qtyDiscountMap = useMemo(() => {
    const m = new Map<string, { tiers: { minQty: number; discountType: string; discountValue: number }[]; ruleName: string }>()
    for (const qd of quantityDiscounts) { if (qd.productId) m.set(qd.productId, qd) }
    return m
  }, [quantityDiscounts])

  const fetchCart = useCallback(async () => {
    try {
      const token = typeof window !== "undefined" ? localStorage.getItem("token") : null
      const headers: Record<string, string> = { "x-session-id": getCartSessionId() }
      if (token) headers["Authorization"] = `Bearer ${token}`
      const res = await fetch("/api/cart", { cache: "no-store", headers })
      if (res.ok) {
        const json = await res.json()
        setData(json)
        void syncOfferChoices(json?.cart?.items || [])
      }
    } catch (err) { console.error(err) } finally { setLoading(false) }
  }, [])

  useEffect(() => { fetchCart() }, [fetchCart])

  const handleUpdate = async (itemId: string, quantity: number) => {
    setUpdating(true)
    try {
      const token = typeof window !== "undefined" ? localStorage.getItem("token") : null
      const headers: Record<string, string> = { "Content-Type": "application/json", "x-session-id": getCartSessionId() }
      if (token) headers["Authorization"] = `Bearer ${token}`
      const res = await fetch("/api/cart", { method: "PUT", headers, body: JSON.stringify({ itemId, quantity }) })
      if (res.ok) { const json = await res.json(); setData(json); recalcCoupon(json.totals.subtotal) }
    } catch (err) { console.error(err) } finally { setUpdating(false) }
  }

  const handleRemove = async (itemId: string) => {
    setUpdating(true)
    try {
      const token = typeof window !== "undefined" ? localStorage.getItem("token") : null
      const headers: Record<string, string> = { "Content-Type": "application/json", "x-session-id": getCartSessionId() }
      if (token) headers["Authorization"] = `Bearer ${token}`
      const res = await fetch("/api/cart", { method: "DELETE", headers, body: JSON.stringify({ itemId }) })
      if (res.ok) { const json = await res.json(); setData(json); recalcCoupon(json.totals.subtotal) }
    } catch (err) { console.error(err) } finally { setUpdating(false) }
  }

  // Sent with the sign-in token so personal loyalty coupons are recognised.
  const couponHeaders = (): Record<string, string> => {
    const token = localStorage.getItem("token")
    return { "Content-Type": "application/json", "x-session-id": getCartSessionId(), ...(token ? { Authorization: `Bearer ${token}` } : {}) }
  }

  const recalcCoupon = (subtotal: number) => {
    if (couponCode && data) {
      fetch("/api/cart/coupon", { method: "POST", headers: couponHeaders(), body: JSON.stringify({ code: couponCode }) })
        .then((res) => res.json())
        .then((result) => { if (result.valid) { setCouponDiscount(result.discountAmount) } else { setCouponCode(null); setCouponDiscount(0); setCouponError(result.message); sessionStorage.removeItem(CART_COUPON_KEY) } })
    }
  }

  const handleApplyCoupon = async (code: string) => {
    setCouponLoading(true); setCouponError("")
    try {
      const res = await fetch("/api/cart/coupon", { method: "POST", headers: couponHeaders(), body: JSON.stringify({ code }) })
      const result = await res.json()
      if (result.valid) { setCouponCode(code.toUpperCase()); setCouponDiscount(result.discountAmount); sessionStorage.setItem(CART_COUPON_KEY, code.toUpperCase()) } else { setCouponError(result.message) }
    } catch (err) { setCouponError("Failed to apply coupon") } finally { setCouponLoading(false) }
  }

  const handleRemoveCoupon = () => { setCouponCode(null); setCouponDiscount(0); setCouponError(""); sessionStorage.removeItem(CART_COUPON_KEY) }

  // A coupon applied earlier in this visit (here or at checkout) is applied again when the cart loads.
  useEffect(() => {
    if (!data || couponCode) return
    const saved = sessionStorage.getItem(CART_COUPON_KEY)
    if (saved) handleApplyCoupon(saved)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!data])

  const totals = data?.totals ?? { subtotal: 0, itemCount: 0, tax: 0, shipping: 0, total: 0 }

  const ruleProductSavings = (data?.cart.items ?? []).filter((item: any) => item.metadata?.bogo !== true && !isPackageLine(item)).reduce((sum, item) => {
    const disc = ruleProductDiscountMap.get(item.product.id); if (!disc) return sum
    return sum + disc.discountAmount * item.quantity
  }, 0)
  const ruleCartSavings = cartDiscount?.discountAmount ?? 0
  const paymentSavings = paymentMethodDiscount?.discountAmount ?? 0
  const qtyDiscountSavings = (data?.cart.items ?? []).filter((item: any) => item.metadata?.bogo !== true && !isPackageLine(item)).reduce((sum, item) => {
    const qd = qtyDiscountMap.get(item.product.id); if (!qd) return sum
    const applicableTier = [...qd.tiers].sort((a, b) => b.minQty - a.minQty).find(t => item.quantity >= t.minQty)
    if (!applicableTier) return sum
    if (applicableTier.discountType === "PERCENTAGE") return sum + (Number(item.unitPrice) * item.quantity * applicableTier.discountValue) / 100
    return sum + applicableTier.discountValue * item.quantity
  }, 0)
  const extraChargesTotal = extraCharges.reduce((sum, ec) => sum + ec.chargeAmount, 0)
  // Discounts come off before GST: tax is charged on the discounted (taxable) value.
  const discountsBeforeTax = ruleProductSavings + ruleCartSavings + paymentSavings + qtyDiscountSavings + couponDiscount
  const taxableValue = Math.round(Math.max(0, totals.subtotal - discountsBeforeTax) * 100) / 100
  const taxShare = totals.subtotal > 0 ? taxableValue / totals.subtotal : 0
  const ruleTaxTotal = taxes.reduce((sum, tax) => sum + (taxableValue * tax.taxRate) / 100, 0)
  // Falls back to the backend's rule-engine-computed totals.tax when the client-side rules
  // hook has no taxes yet (e.g. guest carts, since /rules/evaluate requires auth) — matches
  // the same fallback the Tax row below already renders, so the grand total never silently
  // drops the tax that's visibly listed above it.
  const effectiveTax = taxes.length > 0 ? ruleTaxTotal : totals.tax * taxShare
  const effectiveShipping = shipping ? shipping.cost : totals.shipping
  const adjustedTotal = Math.max(0, totals.subtotal - ruleProductSavings - ruleCartSavings - paymentSavings - qtyDiscountSavings - couponDiscount + extraChargesTotal + effectiveTax + effectiveShipping)
  // Loyalty-reward lines are free and shown in their own box, so they don't count as wholesale savings.
  const totalSavings = (data?.cart.items ?? []).filter((item: any) => !isPackageLine(item) && !isRewardItem(item)).reduce((sum, item) => {
    const listPrice = Number(item.product.unitPrice); const effectivePrice = Number(item.unitPrice)
    const ruleDisc = ruleProductDiscountMap.get(item.product.id); const ruleDiscountPerUnit = ruleDisc ? ruleDisc.discountAmount : 0
    return sum + ((listPrice - effectivePrice) + ruleDiscountPerUnit) * item.quantity
  }, 0) + ruleCartSavings + paymentSavings + qtyDiscountSavings

  const packageSavings = (() => {
    const seen = new Set<string>(); let savings = 0
    for (const item of data?.cart.items ?? []) {
      const meta = (item as any).metadata
      if (meta?.packageId && !seen.has(meta.packageId)) {
        seen.add(meta.packageId)
        // groupDiscounts are per package; already inside the line prices (shown for information only)
        const packs = Number(meta.packageQuantity) || 1
        for (const d of meta.groupDiscounts || []) savings += Number(d.discountAmount || 0) * packs
      }
    }
    return savings
  })()

  // Attribute savings to whichever single rule the backend actually applied
  // (Contract > Role Custom > Tier > Discount > Base) — never split/duplicate across rows.
  const discountBreakdown = (data?.cart.items ?? []).reduce((acc, item) => {
    const meta = (item as any).metadata?.pricing; if (!meta) return acc
    console.log("[PricingEngine:CartSummary]", {
      productId: item.product.id,
      loggedInRole: meta.appliedRoleName,
      basePrice: meta.basePrice,
      rolePrice: meta.rolePrice,
      tierPrice: meta.tierPrice,
      finalPrice: meta.finalPrice,
      appliedRule: meta.appliedRule,
    })
    if (meta.appliedRule === "contract" && meta.contractPrice != null) {
      acc.contract = (acc.contract || 0) + (meta.basePrice - meta.contractPrice) * item.quantity
    } else if (meta.appliedRule === "role" && meta.rolePrice != null) {
      acc.roleSavings = (acc.roleSavings || 0) + (meta.basePrice - meta.rolePrice) * item.quantity
      if (meta.appliedRoleName && !acc.roleName) acc.roleName = meta.appliedRoleName
    } else if (meta.appliedRule === "tier" && meta.tierPrice != null) {
      acc.tierSavings = (acc.tierSavings || 0) + (meta.basePrice - meta.tierPrice) * item.quantity
    } else if (meta.appliedRule === "discount" && meta.seasonalDiscount > 0) {
      acc.seasonal = (acc.seasonal || 0) + meta.seasonalDiscount * item.quantity
      if (meta.appliedDiscounts?.length) meta.appliedDiscounts.forEach((d: string) => { if (!acc.labels.includes(d)) acc.labels.push(d) })
    }
    return acc
  }, { contract: 0, seasonal: 0, roleSavings: 0, tierSavings: 0, roleName: undefined as string | undefined, labels: [] as string[] } as { contract: number; seasonal: number; roleSavings: number; tierSavings: number; roleName: string | undefined; labels: string[] })

  const ruleDiscountLabels: string[] = []
  for (const d of productDiscounts) { if (d.ruleName && !ruleDiscountLabels.includes(d.ruleName)) ruleDiscountLabels.push(d.ruleName) }
  if (cartDiscount?.ruleName && !ruleDiscountLabels.includes(cartDiscount.ruleName)) ruleDiscountLabels.push(cartDiscount.ruleName)
  const bogoFreeItems = bogo.map(b => ({ freeProductId: b.freeProductId, freeQuantity: b.freeQuantity, ruleName: b.ruleName }))

  if (loading) return <div className="min-h-screen flex items-center justify-center bg-gray-50/50"><div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600" /></div>

  if (!data || data.cart.items.length === 0) return (
    <div className="min-h-screen bg-gray-50/50 flex flex-col items-center justify-center py-20">
      <div className="card-base p-10 text-center max-w-md">
        <div className="w-20 h-20 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-5">
          <ShoppingCart size={36} className="text-gray-300" />
        </div>
        <h1 className="heading-lg mb-2">{t("cart.empty")}</h1>
        <p className="body-sm mb-6">Start adding products to see your wholesale savings here.</p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Link href="/products" className="btn-primary flex items-center justify-center gap-2"><Package size={18} /> Browse Products</Link>
          <Link href="/" className="btn-outline flex items-center justify-center gap-2"><ArrowLeft size={18} /> Back to Home</Link>
        </div>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen bg-gray-50/50">
      <main className="section-container py-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="heading-lg">{t("cart.title")}</h1>
            <p className="body-sm mt-1">{totals.itemCount} item{totals.itemCount !== 1 ? "s" : ""} in your cart</p>
          </div>
          {totalSavings > 0 && (
            <div className="hidden sm:flex items-center gap-2 px-4 py-2 bg-green-50 border border-green-100 rounded-xl">
              <span className="text-sm text-green-700 font-medium">Total savings:</span>
              <span className="text-sm font-bold text-green-700">{formatPrice(totalSavings)}</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 space-y-4">
            {(() => {
              const packageGroups = new Map<string, any[]>()
              const standaloneItems: any[] = []

              for (const item of data.cart.items) {
                const meta = (item as any).metadata
                if (meta?.bogo === true) continue // free items are shown under the product that earns them
                const packageId = meta?.packageId
                if (packageId) {
                  if (!packageGroups.has(packageId)) packageGroups.set(packageId, [])
                  packageGroups.get(packageId)!.push(item)
                } else {
                  standaloneItems.push(item)
                }
              }

              return (
                <>
                  {Array.from(packageGroups.entries()).map(([packageId, items]) => {
                    const firstMeta = (items[0] as any).metadata
                    // From the cart lines themselves, so it stays right when the package is added more than once.
                    const packageTotal = items.reduce((sum: number, i: any) => sum + Number(i.unitPrice) * i.quantity, 0)
                    const packs = Number(firstMeta?.packageQuantity) || 1
                    const packageTitle = firstMeta?.packageTitle || "Custom Package"
                    const selectedComponents = firstMeta?.selectedComponents || []
                    const groupDiscounts = firstMeta?.groupDiscounts || []

                    return (
                      <div key={packageId} className="card-base overflow-hidden">
                        <div className="bg-primary-50 px-5 py-3.5 flex items-center justify-between">
                          <div>
                            <h3 className="font-semibold text-gray-900">{packageTitle}</h3>
                            <span className="text-xs text-primary-600">Configured Package{packs > 1 ? ` · ${packs} packages` : ""}</span>
                          </div>
                          <button onClick={() => items.forEach((i: any) => handleRemove(i.id))} className="text-gray-400 hover:text-red-500 p-1.5 rounded-lg hover:bg-red-50 transition" title="Remove package">
                            <Trash2 size={16} />
                          </button>
                        </div>
                        <div className="divide-y divide-gray-50">
                          {items.map((line: any) => {
                            const comp = selectedComponents.find((c: any) => c.productId === line.productId && (c.variantId || null) === (line.variantId || null) && (!line.packageGroupId || c.groupId === line.packageGroupId))
                            return (
                              <div key={line.id} className="px-5 py-3 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-3 min-w-0">
                                  {comp?.groupName && <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded shrink-0">{comp.groupName}</span>}
                                  <span className="text-sm font-medium text-gray-900 truncate">{comp?.productTitle || line.product?.title}</span>
                                  <span className="text-sm text-gray-500 shrink-0">× {line.quantity}</span>
                                </div>
                                <div className="text-right shrink-0">
                                  <span className="text-sm text-gray-900">{formatPrice(Number(line.unitPrice) * line.quantity)}</span>
                                  {line.quantity > 1 && <span className="block text-xs text-gray-400">{formatPrice(Number(line.unitPrice))} each</span>}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                        {groupDiscounts.length > 0 && (
                          <div className="px-5 py-2.5 bg-green-50">
                            {groupDiscounts.map((d: any, i: number) => (
                              <div key={i} className="flex justify-between text-xs text-green-700">
                                <span>Includes {d.groupName} discount ({d.discountType === "PERCENTAGE" ? `${d.discountValue}%` : `${formatPrice(d.discountValue)} per unit`})</span>
                                <span>{formatPrice(Number(d.discountAmount) * packs)} saved</span>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="px-5 py-3.5 bg-gray-50 flex justify-between items-center border-t border-gray-100">
                          <span className="font-bold text-gray-900">Package Total</span>
                          <span className="text-lg font-bold text-primary-600">{formatPrice(packageTotal)}</span>
                        </div>
                      </div>
                    )
                  })}

                  {standaloneItems.map((item) => (
                    <div key={item.id}>
                    <CartItemCard
                      key={item.id}
                      item={item}
                      onUpdate={handleUpdate}
                      onRemove={handleRemove}
                      updating={updating}
                      ruleProductDiscount={ruleProductDiscountMap.get(item.product.id) ?? null}
                      bogoOffers={bogoMap.get(item.product.id) || []}
                      freeLines={freeLinesFor(data.cart.items, item.product.id)}
                      quantityDiscount={qtyDiscountMap.get(item.product.id) ?? null}
                      minQtyRule={minimumOrderQuantities.find(m => m.productId === item.product.id) ?? null}
                      maxQtyRule={maximumOrderQuantities.find(m => m.productId === item.product.id) ?? null}
                    />
                    <CartBackOrderNotice item={item} onUpdate={handleUpdate} onRemove={handleRemove} busy={updating} />
                    </div>
                  ))}

                  <RewardLines items={data.cart.items} onRemove={(i) => handleRemove(i.id)} />
                </>
              )
            })()}

            <Link href="/products" className="inline-flex items-center gap-2 text-sm text-primary-600 font-medium hover:text-primary-700 transition-colors mt-2">
              <ArrowLeft size={16} /> Continue Shopping
            </Link>
          </div>

          <div className="lg:col-span-1 sticky-rail">
            <CartSummary
              subtotal={totals.subtotal} itemCount={totals.itemCount}
              tax={effectiveTax} taxableValue={taxableValue}
              shipping={effectiveShipping} couponDiscount={couponDiscount}
              couponCode={couponCode} total={adjustedTotal}
              totalSavings={totalSavings} contractSavings={discountBreakdown.contract}
              seasonalSavings={discountBreakdown.seasonal} rolePriceSavings={discountBreakdown.roleSavings}
              tierSavings={discountBreakdown.tierSavings} appliedRoleName={discountBreakdown.roleName}
              ruleProductSavings={ruleProductSavings} ruleCartSavings={ruleCartSavings}
              ruleDiscountLabels={ruleDiscountLabels} paymentMethodDiscount={paymentMethodDiscount}
              qtyDiscountSavings={qtyDiscountSavings} extraCharges={extraCharges}
              taxes={taxes} shippingOverride={shipping} bogoFreeItems={bogoFreeItems}
              checkoutRestrictions={checkoutRestrictions} minimumOrderQuantities={minimumOrderQuantities}
              maximumOrderQuantities={maximumOrderQuantities}
              cartItems={(data?.cart.items ?? []).map(i => ({ id: i.id, quantity: i.quantity, product: { id: i.product.id, title: i.product.title }, metadata: (i as any).metadata }))}
              discountLabels={[...discountBreakdown.labels, ...ruleDiscountLabels]}
              packageSavings={packageSavings} onApplyCoupon={handleApplyCoupon}
              onRemoveCoupon={handleRemoveCoupon} couponLoading={couponLoading} couponError={couponError}
            />
          </div>
        </div>
      </main>
    </div>
  )
}