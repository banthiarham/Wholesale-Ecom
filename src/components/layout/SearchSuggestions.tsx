"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Search, Package } from "lucide-react"

interface Suggestion { id: string; title: string; handle: string; thumbnail: string | null; companyName: string | null; category: string | null; inStock: boolean }

/**
 * Live product suggestions under a search box, from the first letter typed. The server ignores capital
 * letters and one-letter typos ("coler" finds "Cooler"). Arrow keys move through the list, Enter opens
 * the highlighted product (or searches when none is highlighted), Escape closes it.
 */
export function useSearchSuggestions(query: string) {
  const [items, setItems] = useState<Suggestion[]>([])
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    const q = query.trim()
    if (!q) { setItems([]); return }
    const ctrl = new AbortController()
    setLoading(true)
    const t = setTimeout(() => {
      fetch(`/api/products/suggest?q=${encodeURIComponent(q)}&limit=8`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : { products: [] }))
        .then((d) => setItems(d.products || []))
        .catch(() => {})
        .finally(() => setLoading(false))
    }, 120)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [query])
  return { items, loading }
}

/** Highlights the typed letters in a title when they appear as typed. */
function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim().toLowerCase()
  const i = q ? text.toLowerCase().indexOf(q) : -1
  if (i < 0) return <>{text}</>
  return <>{text.slice(0, i)}<mark className="bg-amber-100 text-inherit rounded-sm">{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>
}

export default function SearchSuggestions({
  query, open, onClose, onSearchAll, inputRef,
}: {
  query: string
  open: boolean
  onClose: () => void
  onSearchAll: () => void
  inputRef: React.RefObject<HTMLInputElement>
}) {
  const { items, loading } = useSearchSuggestions(query)
  const [active, setActive] = useState(-1)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => { setActive(-1) }, [query])

  // Keyboard support on the search input.
  useEffect(() => {
    const input = inputRef.current
    if (!input || !open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)) }
      else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(-1, a - 1)) }
      else if (e.key === "Escape") onClose()
      else if (e.key === "Enter" && active >= 0 && items[active]) { e.preventDefault(); window.location.href = `/products/${items[active].handle}` }
    }
    input.addEventListener("keydown", onKey)
    return () => input.removeEventListener("keydown", onKey)
  }, [inputRef, open, items, active, onClose])

  if (!open || !query.trim()) return null

  return (
    <div ref={listRef} role="listbox" className="absolute left-0 right-0 top-full mt-1 z-[60] bg-white rounded-md shadow-lg border border-gray-100 overflow-hidden text-left">
      {items.length === 0 ? (
        <p className="px-4 py-3 text-sm text-gray-500">{loading ? "Searching…" : `No products match "${query.trim()}"`}</p>
      ) : (
        <ul className="max-h-[60vh] overflow-y-auto py-1">
          {items.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === active}>
              <Link
                href={`/products/${p.handle}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={onClose}
                onMouseEnter={() => setActive(i)}
                className={`flex items-center gap-3 px-3 py-2 text-sm ${i === active ? "bg-primary-50" : "hover:bg-gray-50"}`}
              >
                <span className="w-9 h-9 shrink-0 rounded bg-gray-50 border border-gray-100 flex items-center justify-center overflow-hidden">
                  {p.thumbnail ? <img src={p.thumbnail} alt="" className="w-full h-full object-contain" /> : <Package size={16} className="text-gray-300" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-gray-900"><Highlight text={p.title} query={query} /></span>
                  <span className="block truncate text-xs text-gray-400">{[p.companyName, p.category].filter(Boolean).join(" · ")}{p.inStock ? "" : `${p.companyName || p.category ? " · " : ""}Out of stock`}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onSearchAll}
        className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-primary-700 border-t border-gray-100 hover:bg-gray-50"
      >
        <Search size={14} /> See all results for &quot;{query.trim()}&quot;
      </button>
    </div>
  )
}
