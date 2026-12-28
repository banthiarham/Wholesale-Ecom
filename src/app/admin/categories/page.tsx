"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Plus, Folder, FolderOpen, Search, Percent } from "lucide-react"
import { SkeletonTable } from "@/components/admin/Skeleton"
import CategoryFormModal, { CategoryNode, flattenTree } from "@/components/admin/CategoryFormModal"

/** Admin → Categories: the top-level categories. Each opens its own page (margins, prices, subcategories). */
export default function AdminCategoriesPage() {
  const router = useRouter()
  const [tree, setTree] = useState<CategoryNode[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [showForm, setShowForm] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/categories")
      const data = await res.json()
      setTree(data.categories || [])
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { load() }, [load])

  const flat = flattenTree(tree)
  const byId = new Map(flat.map((c) => [c.id, c]))
  const pathOf = (c: CategoryNode) => {
    const out: string[] = []
    let cur: CategoryNode | undefined = c
    while (cur) { out.unshift(cur.name.trim()); cur = cur.parentId ? byId.get(cur.parentId) : undefined }
    return out.join(" › ")
  }
  const totalProducts = (n: CategoryNode): number => n._count?.products ?? 0
  const q = search.trim().toLowerCase()
  const hits = q ? flat.filter((c) => c.name.toLowerCase().includes(q) || c.handle.toLowerCase().includes(q)) : []

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Categories</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">Open a category to set its margins, change product selling prices and manage its subcategories.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a category or subcategory…" className="pl-8 pr-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm w-64" />
          </div>
          <button onClick={() => setShowForm(true)} className="flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition text-sm">
            <Plus size={16} /> Add category
          </button>
        </div>
      </div>

      {loading ? (
        <SkeletonTable />
      ) : q ? (
        <div className="admin-card-static divide-y divide-gray-100 dark:divide-gray-800">
          {hits.length === 0 && <p className="p-6 text-sm text-gray-500 dark:text-gray-400">No categories match &quot;{search}&quot;.</p>}
          {hits.map((c) => (
            <Link key={c.id} href={`/admin/categories/${c.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50 dark:hover:bg-gray-800/50">
              <Folder size={16} className="text-amber-500" />
              <span className="flex-1 text-sm text-gray-900 dark:text-gray-100">{pathOf(c)}</span>
              <span className="text-xs text-gray-500">{c.parentId ? "Subcategory" : "Category"} · {totalProducts(c)} products</span>
            </Link>
          ))}
        </div>
      ) : tree.length === 0 ? (
        <button onClick={() => setShowForm(true)} className="w-full rounded-lg border-2 border-dashed border-gray-200 dark:border-gray-700 py-10 text-sm text-gray-500 hover:border-primary-300 hover:text-primary-600">
          <Plus size={16} className="inline mr-1" /> Add your first category
        </button>
      ) : (
        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {tree.map((c) => (
            <Link key={c.id} href={`/admin/categories/${c.id}`} className="admin-card-static p-4 hover:border-primary-200 hover:shadow-sm transition flex items-center gap-3">
              {c.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={c.image} alt="" className="w-12 h-12 rounded-lg object-cover bg-gray-50 border border-gray-100" />
              ) : (
                <div className="w-12 h-12 rounded-lg bg-amber-50 dark:bg-amber-900/20 flex items-center justify-center">
                  {(c.children?.length ?? 0) > 0 ? <FolderOpen size={24} className="text-amber-500" /> : <Folder size={24} className="text-amber-500" />}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{c.name.trim()}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {(c.children?.length ?? 0) > 0 && `${c.children!.length} subcategor${c.children!.length === 1 ? "y" : "ies"} · `}{totalProducts(c)} products
                </p>
              </div>
              <Percent size={14} className="text-gray-300" />
            </Link>
          ))}
        </div>
      )}

      {showForm && (
        <CategoryFormModal
          tree={tree}
          editing={null}
          parentId={null}
          onClose={() => setShowForm(false)}
          onSaved={(c) => { setShowForm(false); router.push(`/admin/categories/${c.id}`) }}
        />
      )}
    </div>
  )
}
