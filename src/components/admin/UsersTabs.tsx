"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Users, Receipt } from "lucide-react"

/** Tab strip shared by the Users and Receipts admin pages. */
export default function UsersTabs() {
  const pathname = usePathname() || ""
  const tabs = [
    { href: "/admin/users", label: "Users", icon: Users, active: pathname.startsWith("/admin/users") },
    { href: "/admin/receipts", label: "Receipts", icon: Receipt, active: pathname.startsWith("/admin/receipts") },
  ]
  return (
    <div role="tablist" className="flex gap-1 border-b border-gray-200 dark:border-gray-700">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          role="tab"
          aria-selected={t.active}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition ${t.active ? "border-primary-600 text-primary-700 dark:text-primary-400" : "border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"}`}
        >
          <t.icon size={15} /> {t.label}
        </Link>
      ))}
    </div>
  )
}
