"use client"

import Link from "next/link"
import { ClipboardList } from "lucide-react"
import { addToDraft } from "@/lib/backOrderDraft"

/**
 * Under a cart line that asks for more than is in stock: order what is here and put the rest on the
 * back-order list (or move the whole line there when nothing is in stock).
 */
export default function CartBackOrderNotice({ item, onUpdate, onRemove, busy }: {
  item: any
  onUpdate: (itemId: string, quantity: number) => Promise<void> | void
  onRemove: (itemId: string) => Promise<void> | void
  busy?: boolean
}) {
  const available: number | null = item.availableQuantity ?? null
  if (available == null || item.quantity <= available || item.metadata?.bogo === true) return null
  const extra = item.quantity - available
  const line = {
    productId: item.product.id,
    variantId: item.variantId || item.variant?.id || null,
    title: item.product.title,
    variantLabel: item.variantLabel || null,
    thumbnail: item.product.thumbnail || null,
    handle: item.product.handle || null,
  }
  const split = async () => {
    addToDraft({ ...line, quantity: extra })
    await onUpdate(item.id, available)
  }
  const moveAll = async () => {
    addToDraft({ ...line, quantity: item.quantity })
    await onRemove(item.id)
  }
  return (
    <div className="-mt-2 mb-2 rounded-b-xl border border-t-0 border-amber-200 bg-amber-50 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 text-sm">
      <ClipboardList size={15} className="text-amber-600 shrink-0" />
      <span className="flex-1 text-amber-900">
        {available > 0
          ? <>Only <b>{available.toLocaleString()}</b> in stock. Order those now and request the other <b>{extra.toLocaleString()}</b> as a back order?</>
          : <>Out of stock right now. You can request it as a back order instead.</>}
      </span>
      <button type="button" disabled={busy} onClick={available > 0 ? split : moveAll} className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap">
        {available > 0 ? `Order ${available.toLocaleString()}, back-order ${extra.toLocaleString()}` : "Move to back-order list"}
      </button>
      <Link href="/back-orders" className="text-xs font-medium text-amber-900 hover:underline whitespace-nowrap">Back-order list →</Link>
    </div>
  )
}
