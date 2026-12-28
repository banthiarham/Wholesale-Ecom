"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { ChevronRight, Edit, Folder, FolderOpen, Home, Plus, Trash2, Percent } from "lucide-react"
import { SkeletonTable } from "@/components/admin/Skeleton"
import CategoryFormModal, { CategoryNode, findNode } from "@/components/admin/CategoryFormModal"
import CategoryPricing, { PricingView } from "@/components/admin/CategoryPricing"

interface ChildCat { id: string; name: string; image: string | null; productCount: number; childCount: number; ownMargins: { key: string; marginPercent: number }[] }
interface View extends PricingView {
  category: { id: string; name: string; handle: string; description: string | null; image: string | null; parentId: string | null }
  path: { id: string; name: string }[]
  children: ChildCat[]
}

/**
 * Admin → Categories → one category or subcategory: its margins, every product with cost, margin and
 * editable selling prices, and its subcategories (each with its own page).
 */
export default function AdminCategoryPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const [view, setView] = useState<View | null>(null)
  const [tree, setTree] = useState<CategoryNode[]>([])
  const [error, setError] = useState("")
  const [form, setForm] = useState<null | { mode: "edit" } | { mode: "new" }>(null)

  const load = useCallback(async () => {
    try {
      const [vRes, tRes] = await Promise.all([
        fetch(`/api/categories/admin/${id}/margins`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } }),
        fetch("/api/categories"),
      ])
      const v = await vRes.json()
      if (!vRes.ok) throw new Error(v.message || "Could not load the category")
      setView(v)
      setTree((await tRes.json()).categories || [])
      setError("")
    } catch (e: any) { setError(e.message) }
  }, [id])
  useEffect(() => { setView(null); load() }, [load])

  const remove = async () => {
    if (!view) return
    const kids = view.children.length
    const where = view.category.parentId ? "the parent category" : "the top level"
    if (!confirm(kids ? `Delete "${view.category.name.trim()}"? Its ${kids} subcategor${kids === 1 ? "y moves" : "ies move"} up to ${where}.` : `Delete "${view.category.name.trim()}"?`)) return
    const res = await fetch(`/api/categories/${view.category.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } })
    if (!res.ok) { alert((await res.json().catch(() => ({}))).message || "Failed to delete"); return }
    router.push(view.category.parentId ? `/admin/categories/${view.category.parentId}` : "/admin/categories")
  }

  if (error) return <div className="admin-card-static p-6 text-sm text-red-600">{error} <Link href="/admin/categories" className="ml-2 text-primary-600 hover:underline">Back to categories</Link></div>
  if (!view) return <SkeletonTable />

  const isSub = !!view.category.parentId
  const editing = findNode(tree, view.category.id)

  return (
    <div className="space-y-4">
      <nav className="flex flex-wrap items-center gap-1 text-sm">
        <Link href="/admin/categories" className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"><Home size={14} /> All categories</Link>
        {view.path.map((c, i) => (
          <span key={c.id} className="inline-flex items-center gap-1">
            <ChevronRight size={14} className="text-gray-300" />
            {i === view.path.length - 1
              ? <span className="px-2 py-1 font-semibold text-gray-900 dark:text-gray-100">{c.name.trim()}</span>
              : <Link href={`/admin/categories/${c.id}`} className="px-2 py-1 rounded-md text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800">{c.name.trim()}</Link>}
          </span>
        ))}
      </nav>

      <div className="admin-card-static p-5 flex flex-wrap items-center gap-4">
        {view.category.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={view.category.image} alt="" className="w-14 h-14 rounded-lg object-cover border border-gray-100" />
        ) : (
          <div className="w-14 h-14 rounded-lg bg-amber-50 dark:bg-amber-900/20 flex items-center justify-center"><FolderOpen size={26} className="text-amber-500" /></div>
        )}
        <div className="flex-1 min-w-0">
          <p className="text-xs uppercase tracking-wide text-gray-400">{isSub ? `Subcategory of ${view.path[view.path.length - 2]?.name.trim()}` : "Category"}</p>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-100">{view.category.name.trim()}</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {view.products.length} product{view.products.length === 1 ? "" : "s"}{view.children.length > 0 && ` · ${view.children.length} subcategor${view.children.length === 1 ? "y" : "ies"}`}
            {view.category.description && ` · ${view.category.description}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setForm({ mode: "edit" })} className="flex items-center gap-1.5 px-3 py-2 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800/50 text-sm"><Edit size={14} /> Edit details</button>
          <button onClick={remove} className="p-2 border border-gray-200 dark:border-gray-700 text-gray-500 hover:text-red-600 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20" title="Delete"><Trash2 size={15} /></button>
        </div>
      </div>

      <div className="admin-card-static p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Subcategories <span className="font-normal text-gray-400">({view.children.length})</span></h3>
          <button onClick={() => setForm({ mode: "new" })} className="flex items-center gap-1.5 px-3 py-1.5 bg-primary-600 text-white rounded-lg hover:bg-primary-700 text-sm"><Plus size={14} /> New subcategory</button>
        </div>
        {view.children.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">No subcategories yet. A subcategory gets its own page, and its margin overrides this one&apos;s.</p>
        ) : (
          <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {view.children.map((c) => {
              const base = c.ownMargins.find((m) => m.key === "base")
              return (
                <Link key={c.id} href={`/admin/categories/${c.id}`} className="rounded-xl border border-gray-100 dark:border-gray-800 hover:border-primary-200 hover:shadow-sm transition p-3 flex items-center gap-3">
                  {c.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.image} alt="" className="w-10 h-10 rounded-lg object-cover bg-gray-50 border border-gray-100" />
                  ) : (
                    <div className="w-10 h-10 rounded-lg bg-amber-50 dark:bg-amber-900/20 flex items-center justify-center"><Folder size={20} className="text-amber-500" /></div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{c.name.trim()}</p>
                    <p className="text-xs text-gray-500">{c.childCount > 0 && `${c.childCount} sub · `}{c.productCount} products</p>
                  </div>
                  {c.ownMargins.length > 0 ? (
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-violet-50 dark:bg-violet-900/20 text-violet-700 dark:text-violet-300 whitespace-nowrap" title="Sets its own margin">
                      <Percent size={10} className="inline -mt-0.5" /> {base ? `${base.marginPercent}%` : "own"}
                    </span>
                  ) : <span className="text-[11px] text-gray-400 whitespace-nowrap">follows</span>}
                </Link>
              )
            })}
          </div>
        )}
      </div>

      <CategoryPricing view={view} onChanged={load} />

      {form && (
        <CategoryFormModal
          tree={tree}
          editing={form.mode === "edit" ? editing || { id: view.category.id, name: view.category.name, handle: view.category.handle, description: view.category.description, image: view.category.image, parentId: view.category.parentId } : null}
          parentId={form.mode === "new" ? view.category.id : null}
          onClose={() => setForm(null)}
          onSaved={(c) => {
            setForm(null)
            if (form.mode === "new") router.push(`/admin/categories/${c.id}`)
            else load()
          }}
        />
      )}
    </div>
  )
}
