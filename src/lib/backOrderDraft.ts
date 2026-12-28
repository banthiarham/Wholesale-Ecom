/**
 * The customer's back-order list before they send it (kept in this browser, like a cart). Sending it creates a
 * back-order request on the server; the admin turns that into an order.
 */
export interface BackOrderDraftLine {
  productId: string
  variantId: string | null
  quantity: number
  title: string
  variantLabel?: string | null
  thumbnail?: string | null
  handle?: string | null
}

const KEY = "backOrderDraft"
export const BACKORDER_EVENT = "backorder-updated"

export function readDraft(): BackOrderDraftLine[] {
  if (typeof window === "undefined") return []
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "[]")
    return Array.isArray(v) ? v.filter((l) => l && l.productId && l.quantity > 0) : []
  } catch { return [] }
}

export function writeDraft(lines: BackOrderDraftLine[]) {
  localStorage.setItem(KEY, JSON.stringify(lines))
  window.dispatchEvent(new Event(BACKORDER_EVENT))
}

/** Adds units (to a line already there, if any). */
export function addToDraft(line: BackOrderDraftLine) {
  const lines = readDraft()
  const i = lines.findIndex((l) => l.productId === line.productId && (l.variantId || null) === (line.variantId || null))
  if (i >= 0) lines[i] = { ...lines[i], quantity: lines[i].quantity + line.quantity }
  else lines.push({ ...line, variantId: line.variantId || null })
  writeDraft(lines)
}

export function draftCount(): number {
  return readDraft().length
}
