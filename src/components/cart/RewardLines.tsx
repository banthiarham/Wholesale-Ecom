"use client"

import Link from "next/link"
import { Gift, Trash2 } from "lucide-react"
import { formatPrice } from "@/lib/utils"
import { isRewardItem } from "@/lib/freeItems"

/**
 * Loyalty-reward products in the cart: ₹0, quantity fixed. They can be removed (and added again later
 * from Loyalty) until an order is placed with them.
 */
export default function RewardLines({ items, onRemove, busyId, compact = false }: {
  items: any[]
  onRemove?: (item: any) => void
  busyId?: string | null
  compact?: boolean
}) {
  const rewards = (items || []).filter(isRewardItem)
  if (!rewards.length) return null
  return (
    <div className={compact ? "divide-y divide-gray-100" : "card-base overflow-hidden"}>
      {!compact && (
        <div className="px-5 py-3 bg-amber-50 border-b border-amber-100 flex items-center gap-2">
          <Gift size={16} className="text-amber-600" />
          <h3 className="text-sm font-semibold text-amber-900">Loyalty rewards</h3>
          <span className="text-xs text-amber-700">Free · quantity fixed · used up once you place the order</span>
        </div>
      )}
      <ul className="divide-y divide-gray-100">
        {rewards.map((item) => {
          const worth = Number(item.variant?.price ?? item.product?.unitPrice ?? 0) * item.quantity
          const variantLabel = item.metadata?.variant?.label || item.variant?.label
          return (
            <li key={item.id} className={`flex items-center gap-3 ${compact ? "px-5 py-3" : "px-5 py-3.5"}`}>
              <div className="w-12 h-12 shrink-0 rounded-lg bg-gray-50 overflow-hidden flex items-center justify-center">
                {item.product?.thumbnail
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={item.product.thumbnail} alt="" className="w-full h-full object-cover" />
                  : <Gift size={18} className="text-amber-500" />}
              </div>
              <div className="min-w-0 flex-1">
                {item.product?.handle
                  ? <Link href={`/products/${item.product.handle}`} className="text-sm font-medium text-gray-900 hover:text-primary-600 line-clamp-1">{item.product?.title}</Link>
                  : <p className="text-sm font-medium text-gray-900 line-clamp-1">{item.product?.title}</p>}
                <p className="text-xs text-gray-500">
                  {variantLabel ? `${variantLabel} · ` : ""}Qty {item.quantity}
                  <span className="ml-1.5 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-800">Reward</span>
                </p>
              </div>
              <div className="text-right shrink-0">
                <p className="text-sm font-bold text-green-600">FREE</p>
                {worth > 0 && <p className="text-xs text-gray-400 line-through">{formatPrice(worth)}</p>}
              </div>
              {onRemove && (
                <button onClick={() => onRemove(item)} disabled={busyId === item.id} className="p-1.5 text-gray-400 hover:text-red-500 rounded-lg hover:bg-red-50 disabled:opacity-50" title="Remove (you can add it again from Loyalty)">
                  <Trash2 size={15} />
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
