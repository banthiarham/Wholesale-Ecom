"use client"

import { Check, Minus, Plus } from "lucide-react"
import Image from "next/image"
import { formatPrice } from "@/lib/utils"

export interface PackageVariantOption {
  id: string
  /** e.g. "Black / 16 GB" */
  label: string
  sku?: string
  image?: string | null
  unitPrice: number
  yourPrice: number
  priceLabel?: string | null
  available: number | null
  inStock: boolean
}

export interface PackageOption {
  id: string
  title: string
  thumbnail?: string | null
  images?: string[]
  unitPrice: number
  compareAtPrice?: number | null
  /** This buyer's price for one unit (role / contract / tier / base). For a product with variants: its cheapest variant. */
  yourPrice: number
  priceLabel?: string | null
  /** Units left (null = stock not tracked). */
  available: number | null
  inStock: boolean
  isDefault?: boolean
  /** When present and not empty, the customer picks one or more of these instead of the product itself. */
  variants?: PackageVariantOption[]
}

export interface PackageGroup {
  id: string
  name: string
  description?: string | null
  required: boolean
  minSelect: number
  maxSelect: number
  allowQuantity?: boolean
  maxQuantity?: number | null
  discountType?: string | null
  discountValue?: number | null
  maxDiscount?: number | null
  products: PackageOption[]
}

/** A pick is keyed "productId" or "productId:variantId". */
export const pickKey = (productId: string, variantId?: string | null) => (variantId ? `${productId}:${variantId}` : productId)
export const parsePickKey = (key: string) => {
  const [productId, variantId] = key.split(":")
  return { productId, variantId: variantId || undefined }
}

/** The first thing to pre-select for a product: the product itself, or its first in-stock variant. */
export function defaultPickKey(p: PackageOption): string | null {
  if (p.variants && p.variants.length) {
    const v = p.variants.find((x) => x.inStock)
    return v ? pickKey(p.id, v.id) : null
  }
  return p.inStock ? p.id : null
}

interface Props {
  group: PackageGroup
  /** pickKey -> units of it in one package */
  picked: Record<string, number>
  onChange: (picked: Record<string, number>) => void
}

/** What the customer may do in a group, in words. */
export function groupRuleText(group: PackageGroup) {
  const min = Math.max(1, group.minSelect || 1)
  if (group.allowQuantity) {
    const least = min > 1 ? `at least ${min} units` : ""
    const most = group.maxQuantity ? `up to ${group.maxQuantity} units` : ""
    return "Mix any products and options" + (least || most ? ` · ${[least, most].filter(Boolean).join(", ")}` : "")
  }
  const max = Math.max(min, group.maxSelect || 1)
  const pick = max === 1 ? "Choose 1" : min === max ? `Choose ${max}` : min > 1 ? `Choose ${min} to ${max}` : `Choose up to ${max}`
  const qty = group.allowQuantity ? (group.maxQuantity ? `, any quantity (max ${group.maxQuantity} units)` : ", any quantity") : ""
  return pick + qty
}

/** Something the customer can tick: a product without variants, or one variant of a product. */
interface Choice {
  key: string
  name: string
  yourPrice: number
  unitPrice: number
  priceLabel?: string | null
  available: number | null
  inStock: boolean
}

export default function PackageGroupSelector({ group, picked, onChange }: Props) {
  // In a quantity group the customer mixes freely (any products, any options); only the units are limited.
  const mix = !!group.allowQuantity
  const max = mix ? Infinity : Math.max(1, group.maxSelect || 1)
  const single = max === 1
  const units = Object.values(picked).reduce((a, b) => a + b, 0)
  const unitsLeft = group.maxQuantity ? group.maxQuantity - units : Infinity
  const chosenCount = Object.keys(picked).length

  const discountBadge = group.discountType && group.discountValue
    ? group.discountType === "PERCENTAGE"
      ? `${group.discountValue}% off`
      : `${formatPrice(Number(group.discountValue))} off per unit`
    : null

  const toggle = (c: Choice) => {
    if (picked[c.key]) {
      const next = { ...picked }
      delete next[c.key]
      onChange(next)
    } else if (!c.inStock) {
      return
    } else if (single) {
      onChange({ [c.key]: 1 })
    } else if (chosenCount < max && unitsLeft >= 1) {
      onChange({ ...picked, [c.key]: 1 })
    }
  }

  const setQty = (c: Choice, qty: number) => {
    const others = units - (picked[c.key] || 0)
    let q = Math.max(1, Math.floor(qty || 1))
    if (group.maxQuantity) q = Math.min(q, group.maxQuantity - others)
    if (c.available != null) q = Math.min(q, c.available)
    onChange({ ...picked, [c.key]: Math.max(1, q) })
  }

  const isBlocked = (c: Choice) => !picked[c.key] && (!c.inStock || (!single && (chosenCount >= max || unitsLeft < 1)))

  /**
   * One row the customer can tick: tick box and name on the left, price on the right, and (when picked in a
   * group with quantities) a quantity stepper underneath, right-aligned with the price.
   */
  const renderChoice = (c: Choice) => {
    const qty = picked[c.key] || 0
    const isSelected = qty > 0
    const blocked = isBlocked(c)
    const showList = c.yourPrice < Number(c.unitPrice)
    return (
      <div
        key={c.key}
        className={`rounded-lg border transition ${
          isSelected ? "border-primary-500 bg-primary-50 dark:bg-primary-900/20" : "border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600"
        } ${blocked ? "opacity-50" : ""}`}
      >
        <button
          type="button"
          onClick={() => toggle(c)}
          disabled={blocked}
          className="w-full flex items-center gap-3 px-3 py-2.5 text-left disabled:cursor-not-allowed"
          aria-pressed={isSelected}
        >
          <span className={`shrink-0 w-5 h-5 ${single ? "rounded-full" : "rounded"} border-2 flex items-center justify-center ${isSelected ? "border-primary-500 bg-primary-500" : "border-gray-300 dark:border-gray-600"}`}>
            {isSelected && <Check size={12} className="text-white" />}
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{c.name}</span>
            {!c.inStock ? (
              <span className="block text-[11px] font-medium text-red-600 dark:text-red-400">Out of stock</span>
            ) : c.available != null && c.available <= 10 ? (
              <span className="block text-[11px] text-amber-600 dark:text-amber-400">Only {c.available} left</span>
            ) : null}
            {c.priceLabel && <span className="block text-[11px] text-green-700 dark:text-green-400 truncate">{c.priceLabel}</span>}
          </span>
          <span className="shrink-0 text-right leading-tight">
            <span className="block text-sm font-bold text-gray-900 dark:text-gray-100">{formatPrice(c.yourPrice)}</span>
            {showList && <span className="block text-[11px] text-gray-400 dark:text-gray-500 line-through">{formatPrice(Number(c.unitPrice))}</span>}
            {group.allowQuantity && <span className="block text-[10px] text-gray-500 dark:text-gray-400">per unit</span>}
          </span>
        </button>

        {isSelected && group.allowQuantity && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-primary-200/70 dark:border-primary-800/60">
            <span className="text-xs font-medium text-gray-600 dark:text-gray-400">Quantity</span>
            <div className="flex items-center border border-gray-200 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-900">
              <button type="button" onClick={() => setQty(c, qty - 1)} disabled={qty <= 1} className="p-1.5 text-gray-600 dark:text-gray-300 disabled:opacity-30" aria-label="Fewer">
                <Minus size={14} />
              </button>
              <input
                type="number"
                min={1}
                value={qty}
                onChange={(e) => setQty(c, Number(e.target.value))}
                className="w-10 text-center text-sm bg-transparent text-gray-900 dark:text-gray-100 focus:outline-none [appearance:textfield]"
                aria-label={`Quantity of ${c.name}`}
              />
              <button
                type="button"
                onClick={() => setQty(c, qty + 1)}
                disabled={unitsLeft < 1 || (c.available != null && qty >= c.available)}
                className="p-1.5 text-gray-600 dark:text-gray-300 disabled:opacity-30"
                aria-label="More"
              >
                <Plus size={14} />
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  const thumb = (src: string | null | undefined, alt: string) => (
    <div className="w-14 h-14 bg-gray-100 dark:bg-gray-800 rounded-lg overflow-hidden shrink-0">
      {src ? (
        <Image src={src} alt={alt} width={56} height={56} className="w-full h-full object-cover" />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-gray-300 dark:text-gray-600 text-xl">📦</div>
      )}
    </div>
  )

  return (
    <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-100 dark:border-gray-800 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-800">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold text-gray-900 dark:text-gray-100">{group.name}</h3>
          {group.required && (
            <span className="px-2 py-0.5 bg-primary-100 dark:bg-primary-900/30 text-primary-700 dark:text-primary-400 text-[11px] font-semibold rounded-full">Required</span>
          )}
          {discountBadge && (
            <span className="px-2 py-0.5 bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 text-[11px] font-semibold rounded-full">{discountBadge}</span>
          )}
          <span className="ml-auto text-xs text-gray-500 dark:text-gray-400">
            {groupRuleText(group)}
            {!single && !mix && <> · {chosenCount}/{max} chosen</>}
            {group.allowQuantity && units > 0 && <> · {units} unit{units > 1 ? "s" : ""}</>}
          </span>
        </div>
        {group.description && <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{group.description}</p>}
      </div>

      {group.products.length === 0 ? (
        <p className="p-4 text-sm text-gray-500 dark:text-gray-400">No products are available in this group right now.</p>
      ) : (
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {group.products.map((product) => {
            const img = product.thumbnail || product.images?.[0]
            const hasVariants = !!product.variants?.length
            // Every card has the same shape: product picture and name on top, then one row per thing to tick
            // (the product itself, or each of its variants).
            const choices: Choice[] = hasVariants
              ? product.variants!.map((v) => ({ key: pickKey(product.id, v.id), name: v.label || v.sku || "Option", yourPrice: v.yourPrice, unitPrice: v.unitPrice, priceLabel: v.priceLabel, available: v.available, inStock: v.inStock }))
              : [{ key: product.id, name: picked[product.id] ? "Selected" : "Select", yourPrice: product.yourPrice, unitPrice: product.unitPrice, priceLabel: product.priceLabel, available: product.available, inStock: product.inStock }]
            const anySelected = choices.some((c) => picked[c.key])
            return (
              <div
                key={product.id}
                className={`flex flex-col gap-3 rounded-xl border-2 p-3 transition ${anySelected ? "border-primary-500 shadow-sm" : "border-gray-100 dark:border-gray-800"}`}
              >
                <div className="flex items-center gap-3">
                  {thumb(img, product.title)}
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 line-clamp-2" title={product.title}>{product.title}</p>
                    {hasVariants && (
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                        {product.variants!.length} option{product.variants!.length === 1 ? "" : "s"}
                        {product.variants!.length > 1 && <> · from {formatPrice(product.yourPrice)}</>}
                      </p>
                    )}
                  </div>
                </div>
                <div className="space-y-2">{choices.map((c) => renderChoice(c))}</div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
