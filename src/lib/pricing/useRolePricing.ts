"use client"

import { useState, useEffect } from "react"
import { useAuth } from "@/lib/auth"
import { fetchPricing } from "@/lib/pricing"

interface RolePricingInfo {
  rolePrice: number
  appliedRoleName: string | null
  savings: number
  savingsPercent: number
  finalPrice: number
  /** Quantity the buyer's role must reach to get rolePrice; shown under the price as "Min quantity - N". */
  minQty?: number | null
  /** The role's own minimum order quantity for the product (replaces the product MOQ). */
  moq?: number | null
}

type RolePricingMap = Record<string, RolePricingInfo>

/**
 * Hook that fetches role-based pricing for a list of products.
 * Only fetches for authenticated users.
 * Returns a map of productId → role pricing info.
 *
 * IMPORTANT: Pass a stable reference for `products` (use useMemo in the parent)
 * to avoid infinite re-renders.
 */
export function useRolePricing(
  products: { id: string; unitPrice: number }[],
  quantity: number = 1
): { pricing: RolePricingMap; loading: boolean } {
  const { user, loading: authLoading } = useAuth()
  const [pricingMap, setPricingMap] = useState<RolePricingMap>({})
  const [loading, setLoading] = useState(false)

  // Create a stable string key from product IDs for the useEffect dependency
  const productsKey = products.map((p) => p.id).join(",")

  useEffect(() => {
    if (authLoading || !user || products.length === 0) {
      setPricingMap({})
      setLoading(false)
      return
    }

    let cancelled = false
    setLoading(true)

    // Fetch pricing for each product in parallel
    const fetches = products.map((p) =>
      fetchPricing(p.id, quantity, user.id)
        .then((result) => {
          if (!result) return null

          console.log("[PricingEngine:useRolePricing]", {
            productId: p.id,
            loggedInRole: result.appliedRoleName,
            basePrice: result.basePrice,
            rolePrice: result.rolePrice,
            tierPrice: result.tierPrice,
            finalPrice: result.finalPrice,
            appliedRule: result.appliedRule,
          })

          // Role/contract custom price always wins — show it regardless of whether it's
          // higher or lower than the base/tier price (a custom price is not a "deal").
          if (result.appliedRule === "role" || result.appliedRule === "contract") {
            return {
              productId: p.id,
              info: {
                rolePrice: result.finalPrice,
                appliedRoleName: result.appliedRule === "contract" ? "Contract" : result.appliedRoleName,
                savings: result.basePrice - result.finalPrice,
                savingsPercent: result.discountPercent,
                finalPrice: result.finalPrice,
                minQty: result.appliedRule === "role" ? result.roleMinQty ?? null : result.appliedRule === "contract" ? result.contractMinQty ?? null : null,
                moq: result.roleMoq ?? null,
              } as RolePricingInfo,
            }
          }
          // The buyer has a contract price for this product but is below its minimum quantity:
          // still show the contract price (with its min quantity) rather than the retail price.
          if (result.contractDisplayPrice != null && result.contractQtyReached === false) {
            return {
              productId: p.id,
              info: {
                rolePrice: result.contractDisplayPrice,
                appliedRoleName: "Contract",
                savings: result.basePrice - result.contractDisplayPrice,
                savingsPercent: result.basePrice > 0 ? Math.round(((result.basePrice - result.contractDisplayPrice) / result.basePrice) * 100) : 0,
                finalPrice: result.contractDisplayPrice,
                minQty: result.contractMinQty ?? null,
              } as RolePricingInfo,
            }
          }
          // The buyer's role has a wholesale price for this product but the quantity hasn't reached
          // its minimum yet: still show the wholesale price (with its min quantity) instead of the
          // retail price. What is actually charged below the minimum is decided by the backend.
          if (result.roleDisplayPrice != null && result.roleQtyReached === false) {
            return {
              productId: p.id,
              info: {
                rolePrice: result.roleDisplayPrice,
                appliedRoleName: result.appliedRoleName,
                savings: result.basePrice - result.roleDisplayPrice,
                savingsPercent: result.basePrice > 0 ? Math.round(((result.basePrice - result.roleDisplayPrice) / result.basePrice) * 100) : 0,
                finalPrice: result.roleDisplayPrice,
                minQty: result.roleMinQty ?? null,
                moq: result.roleMoq ?? null,
              } as RolePricingInfo,
            }
          }
          // Otherwise, if the final price is a genuine discount off base (tier/seasonal), include it
          if (result.finalPrice < result.basePrice) {
            return {
              productId: p.id,
              info: {
                rolePrice: result.finalPrice,
                appliedRoleName: result.appliedRoleName,
                savings: result.basePrice - result.finalPrice,
                savingsPercent: Math.round(((result.basePrice - result.finalPrice) / result.basePrice) * 100),
                finalPrice: result.finalPrice,
              } as RolePricingInfo,
            }
          }
          return null
        })
        .catch(() => null)
    )

    Promise.all(fetches).then((results) => {
      if (cancelled) return
      const map: RolePricingMap = {}
      for (const r of results) {
        if (r) map[r.productId] = r.info
      }
      setPricingMap(map)
      setLoading(false)
    })

    return () => {
      cancelled = true
    }
  }, [authLoading, user, productsKey, quantity])

  return { pricing: pricingMap, loading }
}