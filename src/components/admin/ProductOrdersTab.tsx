"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Search } from "lucide-react"
import { formatPrice } from "@/lib/utils"
import { AdminStatusBadge, orderStatusBadgeProps } from "@/lib/adminStatusBadge"

interface Row {
  id: string
  orderNumber: string
  status: string
  totalAmount: number | string
  createdAt: string
  user: { id: string; firstName: string; lastName: string; email: string; companyName: string | null } | null
  quantity: number
  productTotal: number
  items: { quantity: number; unitPrice: number | string; variantLabel: string | null }[]
}

/** Product edit page → Orders tab: every order that contains this product and how many units it took. */
export default function ProductOrdersTab({ productId }: { productId: string }) {
  const [rows, setRows] = useState<Row[]>([])
  const [summary, setSummary] = useState<{ orderCount: number; unitsSold: number; revenue: number } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [q, setQ] = useState("")

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetch(`/api/orders/admin/by-product/${encodeURIComponent(productId)}`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } })
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "Could not load orders")
        return r.json()
      })
      .then((d) => { if (!cancelled) { setRows(d.orders || []); setSummary(d.summary || null); setError("") } })
      .catch((e) => { if (!cancelled) setError(e.message) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [productId])

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return rows
    return rows.filter((r) =>
      r.orderNumber.toLowerCase().includes(s) ||
      `${r.user?.firstName ?? ""} ${r.user?.lastName ?? ""}`.toLowerCase().includes(s) ||
      r.user?.email?.toLowerCase().includes(s) ||
      r.user?.companyName?.toLowerCase().includes(s))
  }, [rows, q])

  if (loading) return <p className="text-sm text-gray-500 dark:text-gray-400 py-6 text-center">Loading orders...</p>
  if (error) return <p className="text-sm text-red-600 py-6 text-center">{error}</p>
  if (rows.length === 0) return <p className="text-sm text-gray-500 dark:text-gray-400 py-6 text-center">No orders contain this product yet.</p>

  return (
    <div className="space-y-4">
      {summary && (
        <div className="grid grid-cols-3 gap-3">
          {[
            { label: "Orders", value: String(summary.orderCount) },
            { label: "Units sold", value: String(summary.unitsSold) },
            { label: "Revenue (this product)", value: formatPrice(summary.revenue) },
          ].map((c) => (
            <div key={c.label} className="rounded-lg border border-gray-200 dark:border-gray-700 px-4 py-3">
              <p className="text-xs text-gray-500 dark:text-gray-400">{c.label}</p>
              <p className="text-lg font-semibold text-gray-900 dark:text-gray-100">{c.value}</p>
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-gray-500 dark:text-gray-400 -mt-2">Units sold and revenue leave out cancelled and refunded orders.</p>

      <div className="relative max-w-sm">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by order # or customer..." className="pl-9 pr-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm w-full" />
      </div>

      <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 dark:bg-gray-800/50 text-left text-xs text-gray-500 dark:text-gray-400">
            <tr>
              <th className="px-4 py-2.5 font-medium">Order</th>
              <th className="px-4 py-2.5 font-medium">Date</th>
              <th className="px-4 py-2.5 font-medium">Customer</th>
              <th className="px-4 py-2.5 font-medium text-right">Qty of this product</th>
              <th className="px-4 py-2.5 font-medium text-right">Price</th>
              <th className="px-4 py-2.5 font-medium text-right">Product total</th>
              <th className="px-4 py-2.5 font-medium text-right">Order total</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
            {shown.map((r) => (
              <tr key={r.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
                <td className="px-4 py-2.5"><Link href={`/admin/orders/${r.id}`} className="font-medium text-primary-600 hover:underline">#{r.orderNumber.slice(0, 8).toUpperCase()}</Link></td>
                <td className="px-4 py-2.5 text-gray-600 dark:text-gray-400 whitespace-nowrap">{new Date(r.createdAt).toLocaleDateString()}</td>
                <td className="px-4 py-2.5">
                  {r.user ? (
                    <Link href={`/admin/users/${r.user.id}`} className="hover:underline">
                      <span className="text-gray-900 dark:text-gray-100">{r.user.firstName} {r.user.lastName}</span>
                      {r.user.companyName && <span className="block text-xs text-gray-500">{r.user.companyName}</span>}
                    </Link>
                  ) : "—"}
                </td>
                <td className="px-4 py-2.5 text-right">
                  <span className="font-semibold text-gray-900 dark:text-gray-100">{r.quantity}</span>
                  {r.items.some((i) => i.variantLabel) && (
                    <span className="block text-xs text-gray-500">{r.items.map((i) => `${i.variantLabel ?? "—"} × ${i.quantity}`).join(", ")}</span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-right text-gray-600 dark:text-gray-400 whitespace-nowrap">
                  {Array.from(new Set(r.items.map((i) => formatPrice(Number(i.unitPrice))))).join(" / ")}
                </td>
                <td className="px-4 py-2.5 text-right font-medium text-gray-900 dark:text-gray-100">{formatPrice(r.productTotal)}</td>
                <td className="px-4 py-2.5 text-right text-gray-600 dark:text-gray-400">{formatPrice(Number(r.totalAmount))}</td>
                <td className="px-4 py-2.5"><AdminStatusBadge status={r.status} {...orderStatusBadgeProps(r.status)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
