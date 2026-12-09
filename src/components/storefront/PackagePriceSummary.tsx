"use client"

import { formatPrice } from "@/lib/utils"

export interface PackageComponentPrice {
  groupId: string
  groupName: string
  productId: string
  productTitle: string
  quantity: number
  unitPrice: number
  listPrice: number
  lineTotal: number
  groupDiscount: number
  priceRule?: string | null
  priceRoleName?: string | null
}

export interface PackagePriceBreakdown {
  basePrice: number
  components: PackageComponentPrice[]
  groupDiscounts: { groupId: string; groupName: string; discountType: string; discountValue: number; discountAmount: number }[]
  totalGroupDiscount: number
  subtotal: number
  listTotal: number
  packageQuantity: number
  total: number
}

interface Props {
  breakdown: PackagePriceBreakdown | null
  loading: boolean
  /** Shown instead of prices when the current choice isn't valid yet. */
  hint?: string
  /** Hide the line-by-line breakdown (just the totals), with a toggle to show it. */
  collapsed?: boolean
  onToggle?: () => void
  /** "lines": only the picked items; "totals": only the totals; default both. */
  part?: "lines" | "totals"
}

/** The package's price for this buyer, exactly as the cart will charge it. */
export default function PackagePriceSummary({ breakdown, loading, hint, collapsed, onToggle, part }: Props) {
  if (!breakdown && part === "totals") {
    return <div className="text-sm text-gray-500 dark:text-gray-400">{loading ? "Working out your price..." : "The total shows once every required part is chosen."}</div>
  }
  if (!breakdown) {
    return (
      <div className="text-center text-sm text-gray-500 dark:text-gray-400">
        {loading ? "Working out your price..." : hint || "Choose your components to see the price"}
      </div>
    )
  }

  const b = breakdown
  const roleNames = Array.from(new Set(b.components.filter((c) => c.priceRule === "role" && c.priceRoleName).map((c) => String(c.priceRoleName))))
  const savings = Math.max(0, b.listTotal - b.subtotal)
  // Lines are priced per unit to the paisa; any rounding difference is shown so the rows add up.
  const shownSum = b.basePrice + b.components.reduce((s, c) => s + c.lineTotal, 0) - b.totalGroupDiscount
  const rounding = Math.round((b.subtotal - shownSum) * 100) / 100

  return (
    <div className={`space-y-2 ${loading ? "opacity-60" : ""}`}>
      {part !== "totals" && <>
      {onToggle && (
        <button type="button" onClick={onToggle} className="w-full flex items-center justify-between text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline">
          <span>{collapsed ? `Show price breakdown (${b.components.length} item${b.components.length === 1 ? "" : "s"})` : "Hide price breakdown"}</span>
          <span aria-hidden>{collapsed ? "▾" : "▴"}</span>
        </button>
      )}
      {!collapsed && <div className={`space-y-2 ${part === "lines" ? "" : "max-h-[40vh] overflow-y-auto pr-1"}`}>
      {b.basePrice > 0 && (
        <div className="flex justify-between text-sm">
          <span className="text-gray-600 dark:text-gray-400">Base configuration</span>
          <span className="font-medium text-gray-900 dark:text-gray-100">{formatPrice(b.basePrice)}</span>
        </div>
      )}

      {b.components.map((c) => (
        <div key={`${c.groupId}:${c.productId}`} className="flex justify-between gap-3 text-sm">
          <span className="text-gray-600 dark:text-gray-400 min-w-0">
            <span className="text-xs text-gray-500 dark:text-gray-500">{c.groupName}:</span> {c.productTitle}
            {c.quantity > 1 && <span className="text-gray-500"> × {c.quantity}</span>}
            {c.quantity > 1 && <span className="block text-xs text-gray-400">{formatPrice(c.unitPrice)} each</span>}
          </span>
          <span className="text-right shrink-0">
            <span className="font-medium text-gray-900 dark:text-gray-100">{formatPrice(c.lineTotal)}</span>
            {c.unitPrice < c.listPrice && <span className="block text-xs text-gray-400 line-through">{formatPrice(c.listPrice * c.quantity)}</span>}
          </span>
        </div>
      ))}

      {b.groupDiscounts.length > 0 && (
        <div className="pt-2 border-t border-gray-100 dark:border-gray-800">
          {b.groupDiscounts.map((d) => (
            <div key={d.groupId} className="flex justify-between text-sm text-green-600 dark:text-green-400">
              <span>{d.groupName} discount ({d.discountType === "PERCENTAGE" ? `${d.discountValue}%` : `${formatPrice(d.discountValue)} per unit`})</span>
              <span>-{formatPrice(d.discountAmount)}</span>
            </div>
          ))}
        </div>
      )}

      {Math.abs(rounding) >= 0.01 && (
        <div className="flex justify-between text-xs text-gray-400">
          <span>Rounding</span>
          <span>{rounding > 0 ? "+" : "-"}{formatPrice(Math.abs(rounding))}</span>
        </div>
      )}
      </div>}
      </>}

      {part !== "lines" && <div className={`space-y-1 ${part === "totals" ? "" : "pt-3 border-t border-gray-200 dark:border-gray-700"}`}>
        <div className="flex justify-between items-center">
          <span className="font-bold text-gray-900 dark:text-gray-100">{b.packageQuantity > 1 ? "Price per package" : "Package Total"}</span>
          <span className={`font-bold ${b.packageQuantity > 1 ? "text-gray-900 dark:text-gray-100" : "text-xl text-primary-600 dark:text-primary-400"}`}>{formatPrice(b.subtotal)}</span>
        </div>
        {b.packageQuantity > 1 && (
          <div className="flex justify-between items-center">
            <span className="font-bold text-gray-900 dark:text-gray-100">Total for {b.packageQuantity} packages</span>
            <span className="text-xl font-bold text-primary-600 dark:text-primary-400">{formatPrice(b.total)}</span>
          </div>
        )}
        {savings >= 1 && (
          <p className="text-xs text-green-600 dark:text-green-400 text-right">
            You save {formatPrice(savings * b.packageQuantity)}{roleNames.length > 0 ? ` with your ${roleNames.join(", ")} prices` : ""}
          </p>
        )}
        <p className="text-[11px] text-gray-400 text-right">GST and shipping are added at checkout</p>
      </div>}
    </div>
  )
}
