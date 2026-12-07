"use client"

import { useState, useEffect, useMemo } from "react"
import { Minus, Plus } from "lucide-react"
import { formatPrice, getCartSessionId } from "@/lib/utils"
import { useCartDrawer } from "@/components/ui/CartDrawer"
import PackageGroupSelector, { PackageGroup, defaultPickKey, parsePickKey } from "./PackageGroupSelector"
import PackagePriceSummary, { PackagePriceBreakdown } from "./PackagePriceSummary"

interface PackageTemplate {
  id: string
  title: string
  description?: string | null
  basePrice: number
  groups: PackageGroup[]
}

interface Props {
  pkg: PackageTemplate
}

/** groupId -> (pickKey "productId" or "productId:variantId" -> units in one package) */
type Picks = Record<string, Record<string, number>>

const authHeaders = (): Record<string, string> => {
  const token = typeof window !== "undefined" ? localStorage.getItem("token") : null
  return token ? { Authorization: `Bearer ${token}` } : {}
}

/** What's still missing in a group, or null when the group is fine. */
function groupProblem(g: PackageGroup, picked: Record<string, number> = {}): string | null {
  const count = Object.keys(picked).length
  const min = Math.max(1, g.minSelect || 1)
  const max = Math.max(min, g.maxSelect || 1)
  if (count === 0) return g.required ? `Choose ${min > 1 ? `${min} products` : "a product"} for ${g.name}` : null
  if (count < min) return `Choose at least ${min} products for ${g.name}`
  if (count > max) return `Choose at most ${max} products for ${g.name}`
  const units = Object.values(picked).reduce((a, b) => a + b, 0)
  if (g.maxQuantity && units > g.maxQuantity) return `At most ${g.maxQuantity} units in ${g.name}`
  return null
}

export default function PackageConfigurator({ pkg }: Props) {
  const [picks, setPicks] = useState<Picks>({})
  const [packs, setPacks] = useState(1)
  const [breakdown, setBreakdown] = useState<PackagePriceBreakdown | null>(null)
  const [pricing, setPricing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState("")
  // Big packages (many parts) start with the breakdown folded, so the sticky price box doesn't cover the page.
  const [showBreakdown, setShowBreakdown] = useState(pkg.groups.length <= 3)
  const { openCartDrawer } = useCartDrawer()

  // Start from the admin's default product (or the only product) in each group.
  useEffect(() => {
    const start: Picks = {}
    for (const g of pkg.groups) {
      const def = g.products.find((p) => p.isDefault && defaultPickKey(p)) || (g.products.length === 1 ? g.products[0] : null)
      const key = def ? defaultPickKey(def) : null
      if (key) start[g.id] = { [key]: 1 }
    }
    setPicks(start)
  }, [pkg.id])

  const selections = useMemo(
    () => Object.entries(picks).flatMap(([groupId, m]) => Object.entries(m).map(([key, quantity]) => ({ groupId, ...parsePickKey(key), quantity }))),
    [picks]
  )
  const problem = useMemo(() => pkg.groups.map((g) => groupProblem(g, picks[g.id])).find(Boolean) || null, [pkg.groups, picks])

  // The exact price for this buyer (role / contract / tier prices at these quantities), from the server.
  useEffect(() => {
    if (problem || selections.length === 0) { setBreakdown(null); setError(""); return }
    let cancelled = false
    setPricing(true)
    const t = setTimeout(() => {
      fetch("/api/packages/price", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ packageId: pkg.id, selections, quantity: packs }),
      })
        .then(async (r) => {
          const d = await r.json().catch(() => ({}))
          if (cancelled) return
          if (!r.ok) { setBreakdown(null); setError(Array.isArray(d.message) ? d.message.join(", ") : d.message || "Couldn't price this package"); return }
          setBreakdown(d); setError("")
        })
        .catch(() => { if (!cancelled) setError("Couldn't price this package") })
        .finally(() => { if (!cancelled) setPricing(false) })
    }, 250)
    return () => { cancelled = true; clearTimeout(t) }
  }, [pkg.id, selections, packs, problem])

  const handleAddToCart = async () => {
    if (problem) { setError(problem); return }
    setError("")
    setAdding(true)
    try {
      const sessionId = getCartSessionId()
      const res = await fetch("/api/packages/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-id": sessionId, ...authHeaders() },
        body: JSON.stringify({ packageId: pkg.id, selections, quantity: packs, sessionId }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Failed to add package to cart")
      }
      window.dispatchEvent(new CustomEvent("cart-updated"))
      openCartDrawer()
    } catch (err: any) {
      setError(err.message || "Failed to add to cart")
    } finally {
      setAdding(false)
    }
  }

  const ready = !problem && !!breakdown && !pricing && !error

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-100 dark:border-gray-800 shadow-sm p-6">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">{pkg.title}</h1>
        {pkg.description && <p className="text-sm text-gray-600 dark:text-gray-400 mt-2">{pkg.description}</p>}
        {Number(pkg.basePrice) > 0 && (
          <div className="mt-3 flex items-center gap-2">
            <span className="text-sm text-gray-500 dark:text-gray-400">Base configuration:</span>
            <span className="text-lg font-bold text-gray-900 dark:text-gray-100">{formatPrice(Number(pkg.basePrice))}</span>
          </div>
        )}
      </div>

      <div className="space-y-4">
        {pkg.groups.map((group) => (
          <PackageGroupSelector
            key={group.id}
            group={group}
            picked={picks[group.id] || {}}
            onChange={(m) => setPicks((prev) => ({ ...prev, [group.id]: m }))}
          />
        ))}
      </div>

      <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-100 dark:border-gray-800 shadow-sm p-6 sticky bottom-4">
        <div className="flex items-center justify-between mb-4">
          <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Number of packages</span>
          <div className="flex items-center border border-gray-200 dark:border-gray-700 rounded-lg">
            <button type="button" onClick={() => setPacks((n) => Math.max(1, n - 1))} disabled={packs <= 1} className="p-2 text-gray-600 dark:text-gray-300 disabled:opacity-30" aria-label="Fewer packages"><Minus size={14} /></button>
            <input type="number" min={1} value={packs} onChange={(e) => setPacks(Math.max(1, Math.floor(Number(e.target.value) || 1)))} className="w-14 text-center text-sm bg-transparent text-gray-900 dark:text-gray-100 focus:outline-none [appearance:textfield]" aria-label="Number of packages" />
            <button type="button" onClick={() => setPacks((n) => n + 1)} className="p-2 text-gray-600 dark:text-gray-300" aria-label="More packages"><Plus size={14} /></button>
          </div>
        </div>

        <PackagePriceSummary breakdown={breakdown} loading={pricing} hint={problem || undefined} collapsed={!showBreakdown} onToggle={() => setShowBreakdown((s) => !s)} />

        {error && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p>}

        <button
          onClick={handleAddToCart}
          disabled={!ready || adding}
          className={`mt-4 w-full flex items-center justify-center gap-2 px-6 py-3 rounded-lg font-semibold transition text-sm ${
            ready && !adding ? "bg-primary-600 text-white hover:bg-primary-700" : "bg-gray-300 dark:bg-gray-700 text-gray-500 dark:text-gray-400 cursor-not-allowed"
          }`}
        >
          {adding ? (
            <>
              <span className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
              Adding...
            </>
          ) : problem ? problem : packs > 1 ? `Add ${packs} Packages to Cart` : "Add Package to Cart"}
        </button>
      </div>
    </div>
  )
}
