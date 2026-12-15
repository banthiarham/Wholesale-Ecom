"use client"

import { FormField } from "@/components/admin/FormField"

import { useEffect, useState } from "react"
import { Plus, Trash2, Edit, X, ChevronRight, Folder, FolderOpen, ImagePlus, Home, Search } from "lucide-react"
import CategoryMarginPanel from "@/components/admin/CategoryMarginPanel"
import { SkeletonTable } from "@/components/admin/Skeleton"

interface CategoryNode {
  id: string
  name: string
  handle: string
  description: string | null
  image?: string | null
  parentId: string | null
  children?: CategoryNode[]
  _count?: { products: number }
}

interface RoleLite {
  id: string
  name: string
  label: string
  color: string
}

export default function AdminCategoriesPage() {
  const [categories, setCategories] = useState<CategoryNode[]>([])
  const [flatCats, setFlatCats] = useState<CategoryNode[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editingCategory, setEditingCategory] = useState<CategoryNode | null>(null)
  // Folder-style browsing: null = the top level, otherwise the open category.
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [marginKey, setMarginKey] = useState(0)
  const token = typeof window !== "undefined" ? localStorage.getItem("token") : ""

  const emptyForm = { name: "", handle: "", description: "", parentId: "", image: "" }
  const [form, setForm] = useState(emptyForm)
  // Role pricing for the category being edited: one % / Rs. pair per role (only one of the two may be filled).
  const [roles, setRoles] = useState<RoleLite[]>([])
  const [adjust, setAdjust] = useState<Record<string, { pct: string; amt: string }>>({})
  const [savingRoles, setSavingRoles] = useState(false)
  const [uploadingImage, setUploadingImage] = useState(false)
  useEffect(() => {
    loadCategories()
  }, [token])

  const loadCategories = async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/categories")
      const data = await res.json()
      setCategories(data.categories || [])

      const flat: CategoryNode[] = []
      const flatten = (arr: CategoryNode[], depth = 0) => {
        for (const c of arr || []) {
          flat.push({ ...c, name: "  ".repeat(depth) + c.name })
          flatten(c.children || [], depth + 1)
        }
      }
      flatten(data.categories || [])
      setFlatCats(flat)
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const body = { ...form, description: form.description || null, parentId: form.parentId || null, image: form.image }
    try {
      const res = await fetch(editingCategory ? `/api/categories/${editingCategory.id}` : "/api/categories", {
        method: editingCategory ? "PUT" : "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = Array.isArray(data.message) ? data.message.join(", ") : data.message
        throw new Error(/unique/i.test(msg || "") ? "That handle is already used by another category" : msg || "Failed to save category")
      }
      setShowForm(false)
      setEditingCategory(null)
      setForm(emptyForm)
      loadCategories()
      setMarginKey((k) => k + 1)
    } catch (err) {
      console.error(err)
      alert(err instanceof Error ? err.message : "Failed to save category")
    }
  }

  const handleDelete = async (id: string) => {
    const node = findNode(categories, id)
    const kids = node?.children?.length ?? 0
    if (!confirm(kids ? `Delete "${node?.name.trim()}"? Its ${kids} subcategor${kids === 1 ? "y moves" : "ies move"} up to the top level.` : "Delete this category?")) return
    try {
      const res = await fetch(`/api/categories/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || "Failed to delete category")
      if (currentId === id) setCurrentId(node?.parentId ?? null)
      setShowForm(false)
      loadCategories()
    } catch (err) {
      console.error(err)
      alert("Failed to delete category")
    }
  }

  const openEdit = (c: CategoryNode) => {
    setEditingCategory(c)
    setForm({
      name: c.name.trim(),
      handle: c.handle,
      description: c.description || "",
      parentId: c.parentId || "",
      image: c.image || "",
    })
    setAdjust({})
    setShowForm(true)
    loadRoles()
  }

  /** New category; inside a folder it starts as a subcategory of that folder. */
  const openNew = (parentId: string | null) => {
    setEditingCategory(null)
    setForm({ ...emptyForm, parentId: parentId || "" })
    setShowForm(true)
  }

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    if (!file.type.startsWith("image/")) { alert("Please choose an image file (JPG, PNG, WebP).") ; return }
    if (file.size > 5 * 1024 * 1024) { alert("Image must be 5 MB or smaller."); return }
    setUploadingImage(true)
    try {
      const fd = new FormData()
      fd.append("file", file)
      const res = await fetch("/api/categories/upload", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.url) throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Upload failed")
      setForm((f) => ({ ...f, image: data.url }))
    } catch (err) {
      console.error(err)
      alert(err instanceof Error ? err.message : "Failed to upload image")
    } finally {
      setUploadingImage(false)
    }
  }

  const loadRoles = async () => {
    try {
      const res = await fetch("/api/roles", { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json()
      const list: RoleLite[] = Array.isArray(data) ? data : data.roles ?? []
      // Role pricing is for buyer-side roles only — ADMIN is staff.
      setRoles(list.filter((r) => r.name !== "ADMIN"))
    } catch (err) {
      console.error(err)
    }
  }

  const setAdjustField = (roleId: string, field: "pct" | "amt", value: string) =>
    setAdjust((prev) => ({ ...prev, [roleId]: { ...(prev[roleId] || { pct: "", amt: "" }), [field]: value } }))

  // One Save for the whole table: every role with a value filled in is sent together and applied
  // all-or-nothing by the backend.
  const handleSaveRoleAdjust = async () => {
    if (!editingCategory) return
    const entries = roles
      .map((role) => {
        const e = adjust[role.id] || { pct: "", amt: "" }
        const usingPct = e.pct.trim() !== ""
        const raw = usingPct ? e.pct : e.amt
        if (raw.trim() === "") return null
        return { role, usingPct, value: parseFloat(raw) }
      })
      .filter((x): x is { role: RoleLite; usingPct: boolean; value: number } => x !== null)

    if (entries.length === 0) {
      alert("Enter a percentage or amount for at least one role.")
      return
    }
    if (entries.some((x) => Number.isNaN(x.value) || x.value === 0)) {
      alert("Each change must be a non-zero number, e.g. 10 or -15.")
      return
    }
    const summary = entries
      .map((x) => `${x.role.label || x.role.name}: ${x.value > 0 ? "+" : "-"}${x.usingPct ? `${Math.abs(x.value)}%` : `₹${Math.abs(x.value)}`}`)
      .join("\n")
    if (!confirm(`Apply these changes to the existing role prices (every quantity tier) of all products in "${editingCategory.name.trim()}"?\n\n${summary}`)) return

    setSavingRoles(true)
    try {
      const res = await fetch(`/api/categories/${editingCategory.id}/role-price-adjust`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          adjustments: entries.map((x) => ({ roleId: x.role.id, ...(x.usingPct ? { percentage: x.value } : { amount: x.value }) })),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        alert(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Failed to update role prices")
        return
      }
      alert(`Updated ${data.updatedCount} price(s) across ${data.productCount} product(s).`)
      setAdjust({})
    } catch (err) {
      console.error(err)
      alert("Failed to update role prices")
    } finally {
      setSavingRoles(false)
    }
  }

  const current = currentId ? findNode(categories, currentId) : null
  const path = currentId ? pathTo(categories, currentId) : []
  const folders = (current ? current.children : categories) || []
  const q = search.trim().toLowerCase()
  const searchHits = q ? flatCats.filter((c) => c.name.toLowerCase().includes(q) || c.handle.toLowerCase().includes(q)) : []
  const totalProducts = (n: CategoryNode): number => n._count?.products ?? 0
  const open = (id: string | null) => { setCurrentId(id); setSearch(""); setShowForm(false) }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Breadcrumb */}
        <nav className="flex flex-wrap items-center gap-1 text-sm min-w-0">
          <button onClick={() => open(null)} className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-gray-100 dark:hover:bg-gray-800 ${current ? "text-gray-500 dark:text-gray-400" : "font-semibold text-gray-900 dark:text-gray-100"}`}>
            <Home size={14} /> All categories
          </button>
          {path.map((c, i) => (
            <span key={c.id} className="inline-flex items-center gap-1">
              <ChevronRight size={14} className="text-gray-300" />
              <button onClick={() => open(c.id)} className={`px-2 py-1 rounded-md hover:bg-gray-100 dark:hover:bg-gray-800 ${i === path.length - 1 ? "font-semibold text-gray-900 dark:text-gray-100" : "text-gray-500 dark:text-gray-400"}`}>{c.name.trim()}</button>
            </span>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a category…" className="pl-8 pr-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm w-48" />
          </div>
          {current && (
            <>
              <button onClick={() => openEdit(current)} className="flex items-center gap-1.5 px-3 py-2 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800/50 text-sm"><Edit size={14} /> Edit</button>
              <button onClick={() => handleDelete(current.id)} className="p-2 border border-gray-200 dark:border-gray-700 text-gray-500 hover:text-red-600 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20" title="Delete category"><Trash2 size={14} /></button>
            </>
          )}
          <button onClick={() => openNew(currentId)} className="flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition text-sm">
            <Plus size={16} /> {current ? "Add subcategory" : "Add category"}
          </button>
        </div>
      </div>

      {showForm && (
        <div className="admin-card-static p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold text-gray-900 dark:text-gray-100">{editingCategory ? "Edit Category" : form.parentId ? `New subcategory in ${findNode(categories, form.parentId)?.name.trim() ?? "category"}` : "New Category"}</h3>
            <button onClick={() => setShowForm(false)} className="text-gray-400 hover:text-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700"><X size={18} /></button>
          </div>
          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <FormField label="Category Name" required>
              <input required placeholder="Name" value={form.name} onChange={(e) => { const name = e.target.value; setForm({ ...form, name, handle: editingCategory ? form.handle : slugify(name) }) }} className="px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm" />
            </FormField>
            <FormField label="Handle (URL slug)" required hint="Web address of the category page">
              <input required placeholder="Handle (URL slug)" value={form.handle} onChange={(e) => setForm({ ...form, handle: e.target.value })} className="px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm" />
            </FormField>
            <FormField label="Parent Category">
              <select value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })} className="px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm">
              <option value="">No Parent (Root)</option>
              {flatCats.filter((c) => !editingCategory || !isWithin(categories, c.id, editingCategory.id)).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            </FormField>
            <FormField label="Description" className="sm:col-span-2 lg:col-span-3">
              <input placeholder="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm" />
            </FormField>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Category Image</label>
              <div className="flex items-center gap-3">
                {form.image ? (
                  <div className="relative w-24 h-24 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden group bg-gray-50 dark:bg-gray-800">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={form.image} alt="Category" className="w-full h-full object-contain" />
                    <button type="button" onClick={() => setForm({ ...form, image: "" })} className="absolute top-0.5 right-0.5 bg-white dark:bg-gray-800 rounded-full p-0.5 text-gray-500 dark:text-gray-400 hover:text-red-500 dark:hover:text-red-400 opacity-0 group-hover:opacity-100 transition shadow-sm" aria-label="Remove image"><X size={12} /></button>
                  </div>
                ) : null}
                <label className={`w-24 h-24 rounded-lg border-2 border-dashed border-gray-300 dark:border-gray-600 flex flex-col items-center justify-center gap-1 text-xs text-gray-400 dark:text-gray-500 cursor-pointer hover:border-primary-400 dark:hover:border-primary-500 hover:bg-primary-50 dark:hover:bg-primary-900/20 transition ${uploadingImage ? "opacity-50 pointer-events-none" : ""}`}>
                  <ImagePlus size={20} />
                  {uploadingImage ? "Uploading..." : form.image ? "Replace" : "Add image"}
                  <input type="file" accept="image/*" onChange={handleImageSelect} className="hidden" />
                </label>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">Shown to all users on the Categories page and in the home page category widgets. JPG, PNG or WebP, up to 5 MB. Click Save to apply.</p>
            </div>
            <div className="sm:col-span-2 lg:col-span-3 flex justify-end gap-3">
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800/50 rounded-lg text-sm">Cancel</button>
              <button type="submit" className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 text-sm">Save</button>
            </div>
          </form>

          {editingCategory && (
            <div className="mt-6 pt-6 border-t border-gray-200 dark:border-gray-700">
              <h4 className="font-medium text-sm text-gray-900 dark:text-gray-100 mb-1">Role Pricing</h4>
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
                Raise or lower a role&apos;s existing prices for every product in this category, by a percentage or a flat amount (use a minus sign to decrease). Fill only one of the two fields per role.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 dark:bg-gray-800/50 border-b border-gray-100 dark:border-gray-800">
                    <tr>
                      <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-400">Role</th>
                      <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-400">Price Change (%)</th>
                      <th className="px-4 py-3 text-left font-medium text-gray-600 dark:text-gray-400">Price Change (Rs.)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
                    {roles.map((role) => {
                      const entry = adjust[role.id] || { pct: "", amt: "" }
                      const inputCls = "w-36 px-3 py-1.5 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm disabled:opacity-40 disabled:cursor-not-allowed"
                      return (
                        <tr key={role.id}>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <span className="inline-block w-3 h-3 rounded-full" style={{ backgroundColor: role.color || "#6b7280" }} />
                              <span className="font-medium text-gray-900 dark:text-gray-100">{role.label || role.name}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <input
                              type="number"
                              step="0.01"
                              placeholder="e.g. 10 or -15"
                              value={entry.pct}
                              disabled={entry.amt.trim() !== ""}
                              onChange={(e) => setAdjustField(role.id, "pct", e.target.value)}
                              className={inputCls}
                            />
                          </td>
                          <td className="px-4 py-3">
                            <input
                              type="number"
                              step="0.01"
                              placeholder="e.g. 100 or -50"
                              value={entry.amt}
                              disabled={entry.pct.trim() !== ""}
                              onChange={(e) => setAdjustField(role.id, "amt", e.target.value)}
                              className={inputCls}
                            />
                          </td>
                        </tr>
                      )
                    })}
                    {roles.length === 0 && (
                      <tr><td colSpan={3} className="px-4 py-6 text-center text-sm text-gray-400 dark:text-gray-500">No buyer roles found.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-end mt-4">
                <button
                  type="button"
                  onClick={handleSaveRoleAdjust}
                  disabled={savingRoles || roles.length === 0 || roles.every((r) => !(adjust[r.id]?.pct.trim() || adjust[r.id]?.amt.trim()))}
                  className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed text-sm"
                >
                  {savingRoles ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <SkeletonTable />
      ) : q ? (
        <div className="admin-card-static divide-y divide-gray-100 dark:divide-gray-800">
          {searchHits.length === 0 && <p className="p-6 text-sm text-gray-500 dark:text-gray-400">No categories match &quot;{search}&quot;.</p>}
          {searchHits.map((c) => (
            <button key={c.id} onClick={() => open(c.id)} className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-gray-50 dark:hover:bg-gray-800/50">
              <Folder size={16} className="text-amber-500" />
              <span className="flex-1 text-sm text-gray-900 dark:text-gray-100">{pathTo(categories, c.id).map((x) => x.name.trim()).join(" › ")}</span>
              <span className="text-xs text-gray-500">{totalProducts(c)} products</span>
            </button>
          ))}
        </div>
      ) : (
        <>
          {/* Folders: top-level categories, or the open category's subcategories */}
          <div className="admin-card-static p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">{current ? "Subcategories" : "Categories"} <span className="font-normal text-gray-400">({folders.length})</span></h3>
              {current?.parentId !== undefined && current && (
                <button onClick={() => open(current.parentId)} className="text-xs text-gray-500 hover:text-primary-600">↑ Up one level</button>
              )}
            </div>
            {folders.length === 0 ? (
              <button onClick={() => openNew(currentId)} className="w-full rounded-lg border-2 border-dashed border-gray-200 dark:border-gray-700 py-6 text-sm text-gray-500 hover:border-primary-300 hover:text-primary-600">
                <Plus size={16} className="inline mr-1" /> {current ? `Add a subcategory to ${current.name.trim()}` : "Add your first category"}
              </button>
            ) : (
              <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {folders.map((f) => (
                  <div key={f.id} className="group relative rounded-xl border border-gray-100 dark:border-gray-800 hover:border-primary-200 hover:shadow-sm transition">
                    <button onClick={() => open(f.id)} onDoubleClick={() => open(f.id)} className="w-full p-3 text-left">
                      <div className="flex items-center gap-3">
                        {f.image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={f.image} alt="" className="w-11 h-11 rounded-lg object-cover bg-gray-50 border border-gray-100" />
                        ) : (
                          <div className="w-11 h-11 rounded-lg bg-amber-50 dark:bg-amber-900/20 flex items-center justify-center">
                            {(f.children?.length ?? 0) > 0 ? <FolderOpen size={22} className="text-amber-500" /> : <Folder size={22} className="text-amber-500" />}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{f.name.trim()}</p>
                          <p className="text-xs text-gray-500 dark:text-gray-400">
                            {(f.children?.length ?? 0) > 0 && `${f.children!.length} sub · `}{totalProducts(f)} products
                          </p>
                        </div>
                      </div>
                    </button>
                    <div className="absolute top-1.5 right-1.5 hidden group-hover:flex gap-0.5 bg-white dark:bg-gray-900 rounded-md shadow-sm">
                      <button onClick={() => openEdit(f)} className="p-1.5 text-gray-400 hover:text-primary-600" title="Edit"><Edit size={13} /></button>
                      <button onClick={() => handleDelete(f.id)} className="p-1.5 text-gray-400 hover:text-red-600" title="Delete"><Trash2 size={13} /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Margins and products of the open category (its subcategories included) */}
          {current && <CategoryMarginPanel key={`${current.id}-${marginKey}`} categoryId={current.id} onOpenCategory={open} />}
        </>
      )}
    </div>
  )
}

const slugify = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")

function findNode(nodes: CategoryNode[], id: string): CategoryNode | null {
  for (const n of nodes) {
    if (n.id === id) return n
    const hit = findNode(n.children || [], id)
    if (hit) return hit
  }
  return null
}

/** Categories from the top level down to the given one. */
function pathTo(nodes: CategoryNode[], id: string, trail: CategoryNode[] = []): CategoryNode[] {
  for (const n of nodes) {
    if (n.id === id) return [...trail, n]
    const hit = pathTo(n.children || [], id, [...trail, n])
    if (hit.length) return hit
  }
  return []
}

/** True when `id` is `rootId` or one of its subcategories (a category can't be moved under itself). */
function isWithin(nodes: CategoryNode[], id: string, rootId: string) {
  const root = findNode(nodes, rootId)
  return !!root && (root.id === id || !!findNode(root.children || [], id))
}
