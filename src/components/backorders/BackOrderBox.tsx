"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ClipboardList, Check } from "lucide-react"
import { addToDraft, readDraft, BACKORDER_EVENT } from "@/lib/backOrderDraft"

/**
 * On a product page: when the product is out of stock (or the customer needs more than is in stock), lets them
 * put it on their back-order list. The list is sent from the Back orders page.
 */
export default function BackOrderBox({ product, variantId, variantLabel, available, minQty, signedIn }: {
  product: { id: string; title: string; handle: string; thumbnail: string | null }
  variantId: string | null
  variantLabel?: string | null
  available: number
  minQty: number
  signedIn: boolean
}) {
  const out = available <= 0
  const [open, setOpen] = useState(out)
  const [qty, setQty] = useState(String(Math.max(1, minQty)))
  const [added, setAdded] = useState(false)
  const [count, setCount] = useState(0)

  useEffect(() => { setOpen(out) }, [out, variantId])
  useEffect(() => {
    const sync = () => setCount(readDraft().length)
    sync()
    window.addEventListener(BACKORDER_EVENT, sync)
    return () => window.removeEventListener(BACKORDER_EVENT, sync)
  }, [])

  const add = () => {
    const n = Math.floor(Number(qty))
    if (!Number.isFinite(n) || n < 1) return
    addToDraft({ productId: product.id, variantId, quantity: n, title: product.title, variantLabel: variantLabel || null, thumbnail: product.thumbnail, handle: product.handle })
    setAdded(true)
    setTimeout(() => setAdded(false), 2500)
  }

  if (!out && !open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs font-medium text-primary-600 hover:underline text-left">
        Need more than {available.toLocaleString()}? Request a back order for the rest
      </button>
    )
  }

  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2.5 space-y-2">
      <p className="text-sm font-semibold text-amber-900 flex items-center gap-1.5">
        <ClipboardList size={15} /> {out ? "Out of stock: request a back order" : "Request a back order"}
      </p>
      <p className="text-xs text-amber-800">
        Add it to your back-order list and send the list when you&apos;re ready. Nothing is charged now; once we approve it, it becomes an order at the price on that day.
      </p>
      {signedIn ? (
        <div className="flex items-center gap-2">
          <input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} className="w-20 px-2 py-1.5 border border-amber-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-400" aria-label="Back-order quantity" />
          <button type="button" onClick={add} className="flex-1 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 flex items-center justify-center gap-1.5">
            {added ? <><Check size={14} /> Added to list</> : "Add to back-order list"}
          </button>
        </div>
      ) : (
        <Link href="/login" className="inline-block text-sm font-medium text-primary-600 hover:underline">Sign in to request a back order</Link>
      )}
      {signedIn && count > 0 && (
        <Link href="/back-orders" className="block text-xs font-medium text-amber-900 hover:underline">View back-order list ({count}) →</Link>
      )}
    </div>
  )
}
