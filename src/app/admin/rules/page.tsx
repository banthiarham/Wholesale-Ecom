"use client"

import { useEffect, useState } from "react"
import { Plus, Search, X, Trash2, Edit2, Shield, ToggleLeft, ToggleRight } from "lucide-react"
import { SkeletonTable } from "@/components/admin/Skeleton"
import MultiSelect from "@/components/admin/MultiSelect"

interface DynamicRule {
  id: string
  name: string
  type: string
  description: string | null
  priority: number
  isActive: boolean
  conditions: Record<string, any>
  actions: Record<string, any>
  startDate: string | null
  endDate: string | null
  badgeLabel: string | null
  badgeColor: string | null
  createdAt: string
}

interface Product { id: string; title: string }
interface Category { id: string; name: string }

const RULE_TYPES = [
  { value: "PRODUCT_DISCOUNT", label: "Product Discount" },
  { value: "CART_DISCOUNT", label: "Cart Discount" },
  { value: "PAYMENT_METHOD_DISCOUNT", label: "Payment Method Discount" },
  { value: "REQUIRED_QTY_FOR_PAYMENT_METHOD", label: "Required Qty for Payment Method" },
  { value: "BOGO", label: "BOGO (Buy X Get One Free)" },
  { value: "SHIPPING_RULE", label: "Shipping Rule" },
  { value: "MINIMUM_ORDER_QUANTITY", label: "Minimum Order Quantity" },
  { value: "TAX_RULE", label: "Tax Rule" },
  { value: "CHECKOUT_RESTRICTION", label: "Checkout Restriction" },
  { value: "QUANTITY_BASED_DISCOUNT", label: "Quantity Based Discount" },
  { value: "EXTRA_CHARGE", label: "Extra Charge" },
  { value: "BUY_X_AND_Y_FREE", label: "Buy X and Y Free" },
  { value: "CART_VALUE_FREE_PRODUCT", label: "Free Product over Cart Value" },
  { value: "MAXIMUM_ORDER_QUANTITY", label: "Maximum Order Quantity" },
  { value: "RESTRICT_PRODUCT_VISIBILITY", label: "Restrict Product Visibility" },
  { value: "HIDDEN_PRICE", label: "Hidden Price" },
  { value: "NON_PURCHASABLE", label: "Non-Purchasable" },
  { value: "LOYALTY_ORDER_EARN", label: "Loyalty: Points per Order" },
  { value: "LOYALTY_CATEGORY_BONUS", label: "Loyalty: Category Bonus" },
  { value: "LOYALTY_FIRST_ORDER_BONUS", label: "Loyalty: First Order Bonus" },
  { value: "LOYALTY_REVIEW_BONUS", label: "Loyalty: Review Bonus" },
  { value: "LOYALTY_REFERRAL_BONUS", label: "Loyalty: Referral Bonus" },
] as const

const TYPE_COLORS: Record<string, string> = {
  PRODUCT_DISCOUNT: "bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400",
  CART_DISCOUNT: "bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-400",
  PAYMENT_METHOD_DISCOUNT: "bg-purple-50 dark:bg-purple-900/20 text-purple-700 dark:text-purple-400",
  REQUIRED_QTY_FOR_PAYMENT_METHOD: "bg-violet-50 dark:bg-violet-900/20 text-violet-700 dark:text-violet-400",
  BOGO: "bg-pink-50 dark:bg-pink-900/20 text-pink-700 dark:text-pink-400",
  SHIPPING_RULE: "bg-orange-50 dark:bg-orange-900/20 text-orange-700 dark:text-orange-400",
  MINIMUM_ORDER_QUANTITY: "bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400",
  TAX_RULE: "bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400",
  CHECKOUT_RESTRICTION: "bg-rose-50 dark:bg-rose-900/20 text-rose-700 dark:text-rose-400",
  QUANTITY_BASED_DISCOUNT: "bg-cyan-50 dark:bg-cyan-900/20 text-cyan-700 dark:text-cyan-400",
  EXTRA_CHARGE: "bg-yellow-50 dark:bg-yellow-900/20 text-yellow-700 dark:text-yellow-400",
  BUY_X_AND_Y_FREE: "bg-fuchsia-50 dark:bg-fuchsia-900/20 text-fuchsia-700 dark:text-fuchsia-400",
  CART_VALUE_FREE_PRODUCT: "bg-pink-50 dark:bg-pink-900/20 text-pink-700 dark:text-pink-400",
  MAXIMUM_ORDER_QUANTITY: "bg-teal-50 dark:bg-teal-900/20 text-teal-700 dark:text-teal-400",
  RESTRICT_PRODUCT_VISIBILITY: "bg-slate-50 dark:bg-slate-900/20 text-slate-700 dark:text-slate-400",
  HIDDEN_PRICE: "bg-gray-50 dark:bg-gray-800 text-gray-700 dark:text-gray-400",
  NON_PURCHASABLE: "bg-neutral-50 dark:bg-neutral-900/20 text-neutral-700 dark:text-neutral-400",
  LOYALTY_ORDER_EARN: "bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400",
  LOYALTY_CATEGORY_BONUS: "bg-teal-50 dark:bg-teal-900/20 text-teal-700 dark:text-teal-400",
  LOYALTY_FIRST_ORDER_BONUS: "bg-lime-50 dark:bg-lime-900/20 text-lime-700 dark:text-lime-400",
  LOYALTY_REVIEW_BONUS: "bg-sky-50 dark:bg-sky-900/20 text-sky-700 dark:text-sky-400",
  LOYALTY_REFERRAL_BONUS: "bg-violet-50 dark:bg-violet-900/20 text-violet-700 dark:text-violet-400",
}

type RuleForm = {
  name: string
  type: string
  description: string
  priority: string
  isActive: boolean
  conditions: Record<string, any>
  actions: Record<string, any>
  startDate: string
  endDate: string
  badgeLabel: string
  badgeColor: string
  /** Who the rule applies to: everyone, or only the roles in conditions.roleIds. */
  audience: "all" | "roles"
}

// Several action selects (discountType, shippingType, chargeType) show a visual
// default via value={x || "DEFAULT"} without the user touching them. If that default
// isn't also written into form state, a visually-complete form still submits with the
// field missing, which the backend correctly rejects as a required-field validation
// error. These defaults keep the displayed value and the submitted value in sync.
const defaultsForType = (type: string): { conditions: Record<string, any>; actions: Record<string, any> } => {
  switch (type) {
    case "PRODUCT_DISCOUNT":
    case "CART_DISCOUNT":
    case "PAYMENT_METHOD_DISCOUNT":
      return { conditions: {}, actions: { discountType: "PERCENTAGE" } }
    case "SHIPPING_RULE":
      return { conditions: {}, actions: { shippingType: "FREE" } }
    case "EXTRA_CHARGE":
      return { conditions: {}, actions: { chargeType: "FLAT" } }
    default:
      return { conditions: {}, actions: {} }
  }
}

// Required conditions/actions fields per rule type, mirroring the backend's
// type-specific validation DTOs (rule-conditions.dto.ts / rule-actions.dto.ts).
// Fields not listed here are optional for that type.
const REQUIRED_FIELDS: Record<string, { path: "conditions" | "actions"; key: string; label: string }[]> = {
  PRODUCT_DISCOUNT: [
    { path: "actions", key: "discountType", label: "Discount Type" },
    { path: "actions", key: "discountValue", label: "Discount Value" },
  ],
  CART_DISCOUNT: [
    { path: "actions", key: "discountType", label: "Discount Type" },
    { path: "actions", key: "discountValue", label: "Discount Value" },
  ],
  PAYMENT_METHOD_DISCOUNT: [
    { path: "conditions", key: "paymentMethod", label: "Payment Method" },
    { path: "actions", key: "discountType", label: "Discount Type" },
    { path: "actions", key: "discountValue", label: "Discount Value" },
  ],
  REQUIRED_QTY_FOR_PAYMENT_METHOD: [
    { path: "conditions", key: "paymentMethod", label: "Payment Method" },
    { path: "conditions", key: "minQty", label: "Min Quantity Required" },
  ],
  BOGO: [
    { path: "conditions", key: "buyProductId", label: "Buy Product" },
    { path: "conditions", key: "buyQuantity", label: "Buy Quantity" },
    { path: "actions", key: "freeProductId", label: "Get Free Product" },
  ],
  BUY_X_AND_Y_FREE: [
    { path: "conditions", key: "buyProductId", label: "Buy Product" },
    { path: "conditions", key: "buyQuantity", label: "Buy Quantity" },
    { path: "actions", key: "freeProductId", label: "Get Free Product" },
  ],
  CART_VALUE_FREE_PRODUCT: [
    { path: "conditions", key: "minCartValue", label: "Cart Value" },
    { path: "actions", key: "freeProductId", label: "Free Product" },
  ],
  SHIPPING_RULE: [{ path: "actions", key: "shippingType", label: "Shipping Type" }],
  MINIMUM_ORDER_QUANTITY: [{ path: "actions", key: "minQty", label: "Min Quantity" }],
  TAX_RULE: [{ path: "actions", key: "taxRate", label: "Tax Rate" }],
  EXTRA_CHARGE: [
    { path: "actions", key: "chargeType", label: "Charge Type" },
    { path: "actions", key: "chargeValue", label: "Charge Value" },
  ],
  MAXIMUM_ORDER_QUANTITY: [{ path: "actions", key: "maxQty", label: "Max Quantity" }],
}

function validateRuleForm(form: RuleForm): string[] {
  const errors: string[] = []
  if (!form.name.trim()) errors.push("Rule Name is required")
  if (form.audience === "roles" && !(form.conditions.roleIds?.length > 0)) errors.push("Applies to: choose at least one role, or pick All customers")

  for (const f of REQUIRED_FIELDS[form.type] || []) {
    const val = form[f.path]?.[f.key]
    if (val === undefined || val === null || val === "") errors.push(`${f.label} is required`)
  }

  if (form.type === "QUANTITY_BASED_DISCOUNT" && (!form.actions.tiers || form.actions.tiers.length === 0)) {
    errors.push("At least one discount tier is required")
  }

  return errors
}

const emptyForm = (): RuleForm => ({
  name: "",
  type: "PRODUCT_DISCOUNT",
  description: "",
  priority: "0",
  isActive: true,
  ...defaultsForType("PRODUCT_DISCOUNT"),
  startDate: "",
  endDate: "",
  badgeLabel: "",
  badgeColor: "#7c3aed",
  audience: "all",
})

function ConditionsActionsFields({ form, setForm, products, categories, roles }: { form: RuleForm; setForm: React.Dispatch<React.SetStateAction<RuleForm>>; products: Product[]; categories: Category[]; roles: { id: string; name: string; label: string; color: string | null }[] }) {
  const t = form.type
  const c = form.conditions
  const a = form.actions
  const updateC = (key: string, val: any) => setForm((f) => ({ ...f, conditions: { ...f.conditions, [key]: val } }))
  const updateA = (key: string, val: any) => setForm((f) => ({ ...f, actions: { ...f.actions, [key]: val } }))

  const productItems = products.map((p) => ({ id: p.id, label: p.title }))
  const categoryItems = categories.map((cat) => ({ id: cat.id, label: cat.name }))

  const productMultiSelect = (label: string, selectedIds: string[], onChange: (ids: string[]) => void, maxSelections?: number) => (
    <MultiSelect
      label={label}
      items={productItems}
      selectedIds={selectedIds}
      onChange={onChange}
      mode="inline"
      searchable
      maxSelections={maxSelections}
    />
  )

  const categoryMultiSelect = (label: string, selectedIds: string[], onChange: (ids: string[]) => void) => (
    <MultiSelect
      label={label}
      items={categoryItems}
      selectedIds={selectedIds}
      onChange={onChange}
      mode="inline"
      searchable
    />
  )


  const discountFields = (showProductCat = true, showMinQty = false) => (
    <>
      {showProductCat && (
        <>
          {productMultiSelect("Products", c.productIds || [], (ids) => updateC("productIds", ids))}
          {categoryMultiSelect("Categories", c.categoryIds || [], (ids) => updateC("categoryIds", ids))}
        </>
      )}
      {showMinQty && (
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Min Quantity</label>
          <input type="number" value={c.minQty || ""} onChange={(e) => updateC("minQty", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 10" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
        </div>
      )}
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Discount Type</label>
        <select value={a.discountType || "PERCENTAGE"} onChange={(e) => updateA("discountType", e.target.value)} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500">
          <option value="PERCENTAGE">Percentage (%)</option>
          <option value="FLAT">Flat Amount</option>
        </select>
      </div>
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Discount Value</label>
        <input type="number" step="0.01" value={a.discountValue ?? ""} onChange={(e) => updateA("discountValue", e.target.value ? Number(e.target.value) : undefined)} placeholder={a.discountType === "PERCENTAGE" ? "e.g. 10" : "e.g. 500"} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
      </div>
    </>
  )

  switch (t) {
    case "PRODUCT_DISCOUNT":
      return <>{discountFields(true, true)}</>

    case "CART_DISCOUNT":
      return (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Min Subtotal</label>
            <input type="number" step="0.01" value={c.minSubtotal || ""} onChange={(e) => updateC("minSubtotal", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 5000" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Discount Type</label>
            <select value={a.discountType || "PERCENTAGE"} onChange={(e) => updateA("discountType", e.target.value)} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500">
              <option value="PERCENTAGE">Percentage (%)</option>
              <option value="FLAT">Flat Amount</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Discount Value</label>
            <input type="number" step="0.01" value={a.discountValue ?? ""} onChange={(e) => updateA("discountValue", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 10" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
        </>
      )

    case "PAYMENT_METHOD_DISCOUNT":
      return (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Payment Method</label>
            <select value={c.paymentMethod || ""} onChange={(e) => updateC("paymentMethod", e.target.value)} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500">
              <option value="">Select method</option>
              <option value="COD">Cash on Delivery</option>
              <option value="CREDIT_CARD">Credit Card</option>
              <option value="DEBIT_CARD">Debit Card</option>
              <option value="UPI">UPI</option>
              <option value="NET_BANKING">Net Banking</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Discount Type</label>
            <select value={a.discountType || "PERCENTAGE"} onChange={(e) => updateA("discountType", e.target.value)} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500">
              <option value="PERCENTAGE">Percentage (%)</option>
              <option value="FLAT">Flat Amount</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Discount Value</label>
            <input type="number" step="0.01" value={a.discountValue ?? ""} onChange={(e) => updateA("discountValue", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 5" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
        </>
      )

    case "REQUIRED_QTY_FOR_PAYMENT_METHOD":
      return (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Payment Method</label>
            <select value={c.paymentMethod || ""} onChange={(e) => updateC("paymentMethod", e.target.value)} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500">
              <option value="">Select method</option>
              <option value="COD">Cash on Delivery</option>
              <option value="CREDIT_CARD">Credit Card</option>
              <option value="UPI">UPI</option>
              <option value="NET_BANKING">Net Banking</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Min Quantity Required</label>
            <input type="number" value={c.minQty || ""} onChange={(e) => updateC("minQty", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 50" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
        </>
      )

    case "BOGO":
    case "BUY_X_AND_Y_FREE":
      return (
        <>
          {productMultiSelect("Buy Product", c.buyProductId ? [c.buyProductId] : [], (ids) => updateC("buyProductId", ids[0] || ""), 1)}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Buy Quantity</label>
            <input type="number" value={c.buyQuantity || ""} onChange={(e) => updateC("buyQuantity", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 3" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          {productMultiSelect("Get Free Product", a.freeProductId ? [a.freeProductId] : [], (ids) => updateA("freeProductId", ids[0] || ""), 1)}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Free Quantity</label>
            <input type="number" value={a.freeQuantity || ""} onChange={(e) => updateA("freeQuantity", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 1" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
        </>
      )

    case "CART_VALUE_FREE_PRODUCT":
      return (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Cart value at or above (₹)</label>
            <input type="number" step="0.01" min="1" value={c.minCartValue ?? ""} onChange={(e) => updateC("minCartValue", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 5000" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Value of the items the buyer pays for, before discounts and GST. Free items don&apos;t count.</p>
          </div>
          {productMultiSelect("Free Product", a.freeProductId ? [a.freeProductId] : [], (ids) => updateA("freeProductId", ids[0] || ""), 1)}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Free Quantity</label>
            <input type="number" min="1" value={a.freeQuantity || ""} onChange={(e) => updateA("freeQuantity", e.target.value ? Number(e.target.value) : undefined)} placeholder="1" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <p className="sm:col-span-2 text-xs text-gray-500 dark:text-gray-400">
            Signed-in buyers whose cart reaches this value get the product added to their cart for ₹0 automatically, once per order.
            It is taken out again if the cart drops below the value. Use &quot;Applies to&quot; to limit it to some roles.
          </p>
        </>
      )

    case "SHIPPING_RULE":
      return (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Min Order Value</label>
            <input type="number" step="0.01" value={c.minOrderValue || ""} onChange={(e) => updateC("minOrderValue", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 1000 (leave empty for any)" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Region</label>
            <input type="text" value={c.region || ""} onChange={(e) => updateC("region", e.target.value || undefined)} placeholder="e.g. Maharashtra (leave empty for all)" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Shipping Type</label>
            <select value={a.shippingType || "FREE"} onChange={(e) => updateA("shippingType", e.target.value)} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500">
              <option value="FREE">Free Shipping</option>
              <option value="FLAT_RATE">Flat Rate</option>
              <option value="CONDITIONAL">Conditional</option>
            </select>
          </div>
          {a.shippingType === "FLAT_RATE" && (
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Flat Rate Amount</label>
              <input type="number" step="0.01" value={a.flatRate ?? ""} onChange={(e) => updateA("flatRate", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 99" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
            </div>
          )}
        </>
      )

    case "MINIMUM_ORDER_QUANTITY":
      return (
        <>
          {productMultiSelect("Products (optional)", c.productIds || [], (ids) => updateC("productIds", ids))}
          {categoryMultiSelect("Categories (optional)", c.categoryIds || [], (ids) => updateC("categoryIds", ids))}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Min Quantity</label>
            <input type="number" value={a.minQty || ""} onChange={(e) => updateA("minQty", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 10" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
        </>
      )

    case "TAX_RULE":
      return (
        <>
          {productMultiSelect("Products (optional)", c.productIds || [], (ids) => updateC("productIds", ids))}
          {categoryMultiSelect("Categories (optional)", c.categoryIds || [], (ids) => updateC("categoryIds", ids))}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Region (optional)</label>
            <input type="text" value={c.region || ""} onChange={(e) => updateC("region", e.target.value || undefined)} placeholder="e.g. Maharashtra" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Tax Type</label>
            <select value={a.taxType || "CGST_SGST"} onChange={(e) => updateA("taxType", e.target.value)} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500">
              <option value="CGST_SGST">CGST + SGST</option>
              <option value="IGST">IGST</option>
            </select>
            <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Preview only — actual type is auto-determined per order from Admin → Tax Management&apos;s Business State vs the buyer&apos;s shipping state.</p>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Total GST Rate (%)</label>
            <input type="number" step="0.01" value={a.taxRate ?? ""} onChange={(e) => updateA("taxRate", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 18" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Tax Label</label>
            <input type="text" value={a.taxLabel || ""} onChange={(e) => updateA("taxLabel", e.target.value || undefined)} placeholder="e.g. GST" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
        </>
      )

    case "CHECKOUT_RESTRICTION":
      return (
        <>
          {productMultiSelect("Products (optional)", c.productIds || [], (ids) => updateC("productIds", ids))}
          {categoryMultiSelect("Categories (optional)", c.categoryIds || [], (ids) => updateC("categoryIds", ids))}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Restriction Type</label>
            <input type="text" value={a.restrictionType || ""} onChange={(e) => updateA("restrictionType", e.target.value || undefined)} placeholder="e.g. REGION_BLOCK" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Message</label>
            <textarea value={a.message || ""} onChange={(e) => updateA("message", e.target.value || undefined)} placeholder="Restriction message shown to user" rows={2} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
        </>
      )

    case "QUANTITY_BASED_DISCOUNT":
      return (
        <>
          {productMultiSelect("Products (optional)", c.productIds || [], (ids) => updateC("productIds", ids))}
          {categoryMultiSelect("Categories (optional)", c.categoryIds || [], (ids) => updateC("categoryIds", ids))}
          <div className="col-span-full">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Discount Tiers</label>
            {(a.tiers || []).map((tier: any, i: number) => (
              <div key={i} className="flex gap-2 mb-2">
                <input type="number" value={tier.minQty || ""} onChange={(e) => { const tiers = [...(a.tiers || [])]; tiers[i] = { ...tiers[i], minQty: Number(e.target.value) }; updateA("tiers", tiers) }} placeholder="Min Qty" className="flex-1 px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
                <select value={tier.discountType || "PERCENTAGE"} onChange={(e) => { const tiers = [...(a.tiers || [])]; tiers[i] = { ...tiers[i], discountType: e.target.value }; updateA("tiers", tiers) }} className="w-28 px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500">
                  <option value="PERCENTAGE">%</option>
                  <option value="FLAT">Flat</option>
                </select>
                <input type="number" step="0.01" value={tier.discountValue || ""} onChange={(e) => { const tiers = [...(a.tiers || [])]; tiers[i] = { ...tiers[i], discountValue: Number(e.target.value) }; updateA("tiers", tiers) }} placeholder="Value" className="flex-1 px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
                <button type="button" onClick={() => updateA("tiers", (a.tiers || []).filter((_: any, idx: number) => idx !== i))} className="p-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded"><X size={14} /></button>
              </div>
            ))}
            <button type="button" onClick={() => updateA("tiers", [...(a.tiers || []), { minQty: 0, discountType: "PERCENTAGE", discountValue: 0 }])} className="text-sm text-primary-600 hover:text-primary-700">+ Add Tier</button>
          </div>
        </>
      )

    case "EXTRA_CHARGE":
      return (
        <>
          {productMultiSelect("Products (optional)", c.productIds || [], (ids) => updateC("productIds", ids))}
          {categoryMultiSelect("Categories (optional)", c.categoryIds || [], (ids) => updateC("categoryIds", ids))}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Charge Type</label>
            <select value={a.chargeType || "FLAT"} onChange={(e) => updateA("chargeType", e.target.value)} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500">
              <option value="PERCENTAGE">Percentage (%)</option>
              <option value="FLAT">Flat Amount</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Charge Value</label>
            <input type="number" step="0.01" value={a.chargeValue ?? ""} onChange={(e) => updateA("chargeValue", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 50" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Charge Label</label>
            <input type="text" value={a.chargeLabel || ""} onChange={(e) => updateA("chargeLabel", e.target.value)} placeholder="e.g. Handling Fee" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
        </>
      )

    case "MAXIMUM_ORDER_QUANTITY":
      return (
        <>
          {productMultiSelect("Products (optional)", c.productIds || [], (ids) => updateC("productIds", ids))}
          {categoryMultiSelect("Categories (optional)", c.categoryIds || [], (ids) => updateC("categoryIds", ids))}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Max Quantity</label>
            <input type="number" value={a.maxQty || ""} onChange={(e) => updateA("maxQty", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 100" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
        </>
      )

    case "RESTRICT_PRODUCT_VISIBILITY":
    case "HIDDEN_PRICE":
      return (
        <>
          {productMultiSelect("Products", c.productIds || [], (ids) => updateC("productIds", ids))}
          {categoryMultiSelect("Categories (optional)", c.categoryIds || [], (ids) => updateC("categoryIds", ids))}
        </>
      )

    case "NON_PURCHASABLE":
      return (
        <>
          {productMultiSelect("Products", c.productIds || [], (ids) => updateC("productIds", ids))}
          {categoryMultiSelect("Categories (optional)", c.categoryIds || [], (ids) => updateC("categoryIds", ids))}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Message (optional)</label>
            <textarea value={a.message || ""} onChange={(e) => updateA("message", e.target.value || undefined)} placeholder="Message shown when trying to purchase" rows={2} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
        </>
      )

    case "LOYALTY_ORDER_EARN":
      return (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Min Order Amount (₹)</label>
            <input type="number" step="0.01" value={c.minOrderAmount || ""} onChange={(e) => updateC("minOrderAmount", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 0 (no minimum)" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Points per Unit</label>
            <input type="number" value={a.pointsPerUnit ?? ""} onChange={(e) => updateA("pointsPerUnit", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 10" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Unit Amount (₹)</label>
            <input type="number" step="0.01" value={a.unitAmount ?? ""} onChange={(e) => updateA("unitAmount", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 1000" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <p className="col-span-full text-xs text-gray-500 dark:text-gray-400">Users earn {a.pointsPerUnit || "?"} points for every ₹{a.unitAmount || "?"} spent on an order</p>
        </>
      )

    case "LOYALTY_CATEGORY_BONUS":
      return (
        <>
          {categoryMultiSelect("Categories", c.categoryIds || [], (ids) => updateC("categoryIds", ids))}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Min Order Amount (₹, optional)</label>
            <input type="number" step="0.01" value={c.minOrderAmount || ""} onChange={(e) => updateC("minOrderAmount", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 500" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Bonus Points</label>
            <input type="number" value={a.bonusPoints ?? ""} onChange={(e) => updateA("bonusPoints", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 50" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <p className="col-span-full text-xs text-gray-500 dark:text-gray-400">Users earn {a.bonusPoints || "?"} bonus points when purchasing from the selected category</p>
        </>
      )

    case "LOYALTY_FIRST_ORDER_BONUS":
      return (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Bonus Points</label>
            <input type="number" value={a.bonusPoints ?? ""} onChange={(e) => updateA("bonusPoints", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 100" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <p className="col-span-full text-xs text-gray-500 dark:text-gray-400">Users earn {a.bonusPoints || "?"} bonus points on their first order</p>
        </>
      )

    case "LOYALTY_REVIEW_BONUS":
      return (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Min Rating (1-5, optional)</label>
            <input type="number" min="1" max="5" value={c.minRating || ""} onChange={(e) => updateC("minRating", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 3" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Bonus Points</label>
            <input type="number" value={a.bonusPoints ?? ""} onChange={(e) => updateA("bonusPoints", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 25" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <p className="col-span-full text-xs text-gray-500 dark:text-gray-400">Users earn {a.bonusPoints || "?"} points for writing a review{c.minRating ? ` with rating ≥ ${c.minRating}` : ""}</p>
        </>
      )

    case "LOYALTY_REFERRAL_BONUS":
      return (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Min Order Amount for Referred User (₹, optional)</label>
            <input type="number" step="0.01" value={c.minOrderAmount || ""} onChange={(e) => updateC("minOrderAmount", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 500" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Referrer Points</label>
            <input type="number" value={a.referrerPoints ?? ""} onChange={(e) => updateA("referrerPoints", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 200" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Referred User Points (optional)</label>
            <input type="number" value={a.referredPoints ?? ""} onChange={(e) => updateA("referredPoints", e.target.value ? Number(e.target.value) : undefined)} placeholder="e.g. 50" className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          <p className="col-span-full text-xs text-gray-500 dark:text-gray-400">Referrer earns {a.referrerPoints || "?"} pts{a.referredPoints ? `, referred user earns ${a.referredPoints} pts` : ""} when referred user completes first order</p>
        </>
      )

    default:
      return null
  }
}

export default function AdminRulesPage() {
  const [rules, setRules] = useState<DynamicRule[]>([])
  const [filtered, setFiltered] = useState<DynamicRule[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [roles, setRoles] = useState<{ id: string; name: string; label: string; color: string | null }[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<DynamicRule | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState<RuleForm>(emptyForm())
  const [filterType, setFilterType] = useState("")
  const [formErrors, setFormErrors] = useState<string[]>([])
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null)

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 3000)
      return () => clearTimeout(timer)
    }
  }, [toast])

  const getAuthHeaders = (): Record<string, string> => {
    const t = typeof window !== "undefined" ? localStorage.getItem("token") : null
    const headers: Record<string, string> = {}
    if (t) headers["Authorization"] = `Bearer ${t}`
    return headers
  }

  const authFetch = async (url: string, options: RequestInit = {}): Promise<Response> => {
    const t = typeof window !== "undefined" ? localStorage.getItem("token") : null
    if (!t) {
      window.location.href = "/login"
      throw new Error("Not authenticated")
    }
    const headers: Record<string, string> = { ...options.headers as Record<string, string>, Authorization: `Bearer ${t}` }
    const res = await fetch(url, { ...options, headers })
    if (res.status === 401 || res.status === 403) {
      localStorage.removeItem("token")
      window.location.href = "/login"
      throw new Error("Session expired. Please log in again.")
    }
    return res
  }

  useEffect(() => { loadRules(); loadProducts(); loadCategories(); loadRoles() }, [])
  useEffect(() => {
    const q = search.toLowerCase()
    setFiltered(rules.filter((r) => {
      const matchSearch = r.name.toLowerCase().includes(q) || r.type.toLowerCase().includes(q)
      const matchType = !filterType || r.type === filterType
      return matchSearch && matchType
    }))
  }, [rules, search, filterType])

  const loadRules = async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/rules", { headers: getAuthHeaders() })
      const data = await res.json()
      setRules(Array.isArray(data) ? data : data.rules ?? [])
      setFiltered(Array.isArray(data) ? data : data.rules ?? [])
    } catch (e) { console.error(e) } finally { setLoading(false) }
  }

  const loadProducts = async () => {
    try {
      // Rule conditions can target any product in the catalog, so this picker needs
      // the full list — the default (unspecified) limit on this endpoint is capped
      // much lower for storefront browsing, which silently hid products beyond the
      // first page from the "Products" selector below.
      const res = await fetch("/api/products?status=PUBLISHED,DRAFT,ARCHIVED&limit=2000", { headers: getAuthHeaders() })
      const data = await res.json()
      setProducts(data.products ?? [])
    } catch (e) { console.error(e) }
  }

  const loadCategories = async () => {
    try {
      const res = await fetch("/api/categories")
      const data = await res.json()
      const flat: Category[] = []
      const walk = (arr: any[]) => { for (const c of arr || []) { flat.push({ id: c.id, name: c.name }); walk(c.children) } }
      walk(data.categories || [])
      setCategories(flat)
    } catch (e) { console.error(e) }
  }

  const loadRoles = async () => {
    try {
      const res = await fetch("/api/roles", { headers: getAuthHeaders() })
      if (res.ok) {
        const data = await res.json()
        setRoles((data.roles || []).map((r: any) => ({ id: r.id, name: r.name, label: r.label, color: r.color })))
      }
    } catch (e) { console.error(e) }
  }

  const resetForm = () => { setForm(emptyForm()); setEditing(null); setShowForm(false); setFormErrors([]) }

  const openEdit = (r: DynamicRule) => {
    setEditing(r)
    setForm({
      name: r.name,
      type: r.type,
      description: r.description || "",
      priority: String(r.priority),
      isActive: r.isActive,
      conditions: r.conditions as Record<string, any>,
      actions: r.actions as Record<string, any>,
      startDate: r.startDate ? new Date(r.startDate).toISOString().slice(0, 10) : "",
      endDate: r.endDate ? new Date(r.endDate).toISOString().slice(0, 10) : "",
      badgeLabel: r.badgeLabel || "",
      badgeColor: r.badgeColor || "#7c3aed",
      audience: Array.isArray((r.conditions as any)?.roleIds) && (r.conditions as any).roleIds.length > 0 ? "roles" : "all",
    })
    setShowForm(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormErrors([])

    const clientErrors = validateRuleForm(form)
    if (clientErrors.length > 0) {
      setFormErrors(clientErrors)
      return
    }

    const t = typeof window !== "undefined" ? localStorage.getItem("token") : null
    if (!t) {
      setToast({ type: "error", message: "Your session has expired. Please log in again." })
      window.location.href = "/login"
      return
    }
    setSaving(true)
    const body: any = {
      name: form.name,
      type: form.type,
      description: form.description || null,
      priority: Number(form.priority) || 0,
      isActive: form.isActive,
      conditions: (() => {
        const { roleIds, ...rest } = form.conditions
        return form.audience === "roles" ? { ...rest, roleIds } : rest
      })(),
      actions: form.actions,
      startDate: form.startDate ? new Date(form.startDate).toISOString() : null,
      endDate: form.endDate ? new Date(form.endDate).toISOString() : null,
      badgeLabel: form.badgeLabel.trim() || null,
      badgeColor: form.badgeLabel.trim() ? form.badgeColor : null,
    }
    try {
      const res = await authFetch(editing ? `/api/rules/${editing.id}` : "/api/rules", {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (res.ok) {
        setToast({ type: "success", message: editing ? "Rule updated successfully" : "Rule created successfully" })
        resetForm()
        loadRules()
      } else {
        let msg = "Failed to save rule"
        try {
          const d = await res.json()
          msg = Array.isArray(d.message) ? d.message.join("; ") : d.message || msg
        } catch {}
        setFormErrors([msg])
        setToast({ type: "error", message: res.status === 409 ? "Duplicate rule" : "Failed to save rule" })
      }
    } catch (e) {
      console.error(e)
      setFormErrors([e instanceof Error ? e.message : "Failed to save rule"])
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this rule?")) return
    try {
      await authFetch(`/api/rules/${id}`, { method: "DELETE" })
      setRules((prev) => prev.filter((r) => r.id !== id))
    } catch (e) { console.error(e) }
  }

  const handleToggle = async (id: string) => {
    try {
      const res = await authFetch(`/api/rules/${id}/toggle`, { method: "PATCH" })
      if (res.ok) loadRules()
    } catch (e) { console.error(e) }
  }

  const getTypeLabel = (type: string) => RULE_TYPES.find((r) => r.value === type)?.label || type

  if (loading) return <SkeletonTable rows={4} cols={7} />

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-100">Dynamic Rules</h1>
        <button onClick={() => { resetForm(); setShowForm(true) }} className="flex items-center gap-2 px-4 py-2.5 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 transition"><Plus size={16} /> Add Rule</button>
      </div>

      <div className="flex gap-3">
        <div className="relative flex-1"><Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-500" /><input type="text" placeholder="Search rules..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-full pl-10 pr-4 py-2.5 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" /></div>
        <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="px-3 py-2.5 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500">
          <option value="">All Types</option>
          {RULE_TYPES.map((rt) => <option key={rt.value} value={rt.value}>{rt.label}</option>)}
        </select>
      </div>

      {showForm && (
        <div className="admin-card-static p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{editing ? "Edit Rule" : "Add Dynamic Rule"}</h2>
            <button onClick={resetForm} className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300"><X size={20} /></button>
          </div>

          {formErrors.length > 0 && (
            <div className="mb-4 p-3 rounded-lg text-sm bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-800">
              <ul className="list-disc list-inside space-y-0.5">
                {formErrors.map((err, i) => <li key={i}>{err}</li>)}
              </ul>
            </div>
          )}

          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <input required placeholder="Rule Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
            <select value={form.type} onChange={(e) => { const d = defaultsForType(e.target.value); setForm({ ...form, type: e.target.value, ...d, conditions: { ...d.conditions, ...(form.conditions.roleIds ? { roleIds: form.conditions.roleIds } : {}) } }) }} className="px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500">
              {RULE_TYPES.map((rt) => <option key={rt.value} value={rt.value}>{rt.label}</option>)}
            </select>
            <input placeholder="Description (optional)" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
            <input type="number" placeholder="Priority (lower = higher)" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className="px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
            <input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} className="px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
            <input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} className="px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />

            <div className="sm:col-span-2 lg:col-span-1">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Product Badge (optional)</label>
              <input placeholder="e.g. Festival Offer" value={form.badgeLabel} onChange={(e) => setForm({ ...form, badgeLabel: e.target.value })} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Badge Color</label>
              <div className="flex items-center gap-2">
                <input type="color" value={form.badgeColor} onChange={(e) => setForm({ ...form, badgeColor: e.target.value })} disabled={!form.badgeLabel.trim()} className="w-10 h-10 rounded-lg border border-gray-200 dark:border-gray-700 cursor-pointer disabled:opacity-50" />
                <span className="text-xs text-gray-400 dark:text-gray-500">Shown on the product card wherever this rule applies</span>
              </div>
            </div>

            <div className="col-span-full border-t border-gray-100 dark:border-gray-800 pt-4 mt-2">
              <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-1">Applies to</h3>
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">Who this rule is for. Guests and customers without a matching role never get a role-only rule.</p>
              <div className="flex flex-wrap gap-3 mb-3">
                {([["all", "All customers"], ["roles", "Specific roles only"]] as const).map(([value, label]) => (
                  <label key={value} className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-sm cursor-pointer ${form.audience === value ? "border-primary-500 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300" : "border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300"}`}>
                    <input type="radio" name="rule-audience" value={value} checked={form.audience === value} onChange={() => setForm((f) => ({ ...f, audience: value }))} className="accent-primary-600" />
                    {label}
                  </label>
                ))}
              </div>
              {form.audience === "roles" && (
                <div className="max-w-xl">
                  <MultiSelect
                    label="Roles"
                    items={roles.map((r) => ({ id: r.name, label: r.label }))}
                    selectedIds={form.conditions.roleIds || []}
                    onChange={(ids) => setForm((f) => ({ ...f, conditions: { ...f.conditions, roleIds: ids } }))}
                    mode="inline"
                  />
                  {roles.length === 0 && <p className="text-xs text-amber-600 mt-1">No roles yet. Create them under Roles first.</p>}
                </div>
              )}
            </div>

            <div className="col-span-full border-t border-gray-100 dark:border-gray-800 pt-4 mt-2">
              <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-3">Conditions & Actions for: {getTypeLabel(form.type)}</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <ConditionsActionsFields form={form} setForm={setForm} products={products} categories={categories} roles={roles} />
              </div>
            </div>

            <div className="col-span-full flex gap-3 pt-2">
              <button type="button" onClick={resetForm} className="px-4 py-2 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-sm hover:bg-gray-50 dark:hover:bg-gray-800/50">Cancel</button>
              <button type="submit" disabled={saving} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 disabled:opacity-50">{saving ? "Saving..." : editing ? "Update" : "Create"}</button>
            </div>
          </form>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-gray-900 rounded-lg border border-gray-100 dark:border-gray-800 p-12 text-center"><p className="text-gray-600 dark:text-gray-400">No rules found. Click "Add Rule" to create one.</p></div>
      ) : (
        <div className="admin-card-static overflow-hidden">
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 dark:bg-gray-800/50 border-b border-gray-100 dark:border-gray-800">
              <tr>
                <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-400">Name</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-400">Type</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-400">Applies to</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-400">Priority</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-400">Dates</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-400">Status</th>
                <th className="px-4 py-3 text-right font-medium text-gray-600 dark:text-gray-400">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
              {filtered.map((r) => (
                <tr key={r.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition">
                  <td className="px-4 py-3"><div className="font-medium text-gray-900 dark:text-gray-100">{r.name}</div>{r.description && <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{r.description}</div>}</td>
                  <td className="px-4 py-3"><span className={`px-2 py-0.5 rounded-full text-xs font-medium ${TYPE_COLORS[r.type] || "bg-gray-50 dark:bg-gray-800 text-gray-700 dark:text-gray-400"}`}>{getTypeLabel(r.type)}</span></td>
                  <td className="px-4 py-3">
                    {Array.isArray(r.conditions?.roleIds) && r.conditions.roleIds.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {r.conditions.roleIds.map((name: string) => {
                          const role = roles.find((x) => x.name === name)
                          return <span key={name} className="px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300" style={role?.color ? { backgroundColor: role.color + "22", color: role.color } : undefined}>{role?.label || name}</span>
                        })}
                      </div>
                    ) : <span className="text-xs text-gray-500 dark:text-gray-400">All customers</span>}
                  </td>
                  <td className="px-4 py-3 text-gray-600 dark:text-gray-400">{r.priority}</td>
                  <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400">{r.startDate ? new Date(r.startDate).toLocaleDateString() : "—"} {r.endDate ? `→ ${new Date(r.endDate).toLocaleDateString()}` : ""}</td>
                  <td className="px-4 py-3">
                    <button onClick={() => handleToggle(r.id)} className={`px-2 py-0.5 rounded-full text-xs font-medium cursor-pointer ${r.isActive ? "bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400 hover:bg-green-100 dark:hover:bg-green-900/50" : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700"}`}>
                      {r.isActive ? "Active" : "Inactive"}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button onClick={() => openEdit(r)} className="p-1.5 text-gray-400 dark:text-gray-500 hover:text-primary-600 dark:hover:text-primary-400 rounded hover:bg-primary-50 dark:hover:bg-primary-900/30"><Edit2 size={14} /></button>
                      <button onClick={() => handleDelete(r.id)} className="p-1.5 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400 rounded hover:bg-red-50 dark:hover:bg-red-900/20"><Trash2 size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 right-6 z-50">
          <div
            className={`px-4 py-3 rounded-lg shadow-lg text-sm font-medium ${
              toast.type === "success" ? "bg-green-600 text-white" : "bg-red-600 text-white"
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}
    </div>
  )
}