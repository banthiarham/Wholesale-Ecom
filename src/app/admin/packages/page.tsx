"use client"

import { useEffect, useState, useRef } from "react"
import {
  Plus,
  Pencil,
  Trash2,
  ChevronDown,
  ChevronUp,
  X,
  GripVertical,
  Layers,
  Package,
  Save,
  Loader2,
  Search,
  ImagePlus,
} from "lucide-react"
import { SkeletonTable } from "@/components/admin/Skeleton"
import { AdminStatusBadge, type AdminBadgeVariant } from "@/lib/adminStatusBadge"

interface PackageGroup {
  id?: string
  name: string
  description?: string
  required: boolean
  minSelect: number
  maxSelect: number
  /** Customer chooses how many units of each picked product. */
  allowQuantity?: boolean
  /** Most units in the group in total (empty = no limit). */
  maxQuantity?: number | null
  sortOrder: number
  discountType?: string
  discountValue?: number
  maxDiscount?: number
  categoryId?: string
  productIds?: string[]
  /** Product with variants → the variant ids this group offers. Missing = all of its variants. */
  productVariantIds?: Record<string, string[]>
  defaultProductId?: string
}

interface PackageTemplate {
  id: string
  title: string
  handle: string
  description?: string
  basePrice: number
  thumbnail?: string
  images: string[]
  status: string
  tags: string[]
  groups: any[]
  createdAt: string
  updatedAt: string
}

interface Category {
  id: string
  name: string
  handle: string
  _count?: { products: number }
  children?: Category[]
}

interface VariantOption {
  id: string
  label: string
  sku?: string
  price: number
  isActive: boolean
}

/** Categories come as a tree; the dropdown lists every level, sub-categories indented under their parent. */
function flattenCategories(list: Category[], depth = 0): { cat: Category; depth: number }[] {
  return list.flatMap((c) => [{ cat: c, depth }, ...flattenCategories(c.children || [], depth + 1)])
}

interface Product {
  id: string
  title: string
  handle: string
  unitPrice: string
  thumbnail?: string
  status: string
  sku?: string
  hasVariants?: boolean
}

const emptyGroup: PackageGroup = {
  name: "",
  required: true,
  minSelect: 1,
  maxSelect: 1,
  sortOrder: 0,
}

export default function AdminPackagesPage() {
  const [packages, setPackages] = useState<PackageTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  // Form state
  const [title, setTitle] = useState("")
  const [handle, setHandle] = useState("")
  const [description, setDescription] = useState("")
  const [basePrice, setBasePrice] = useState(0)
  const [status, setStatus] = useState("DRAFT")
  const [groups, setGroups] = useState<PackageGroup[]>([{ ...emptyGroup }])
  // Package pictures shown to customers; the first one is the main picture.
  const [images, setImages] = useState<string[]>([])
  const [uploadingImages, setUploadingImages] = useState(false)

  // Lookup data
  const [categories, setCategories] = useState<Category[]>([])
  const [products, setProducts] = useState<Product[]>([])
  // Variants of products with variants, fetched the first time such a product is picked in a group.
  const [variantCache, setVariantCache] = useState<Record<string, VariantOption[] | "loading">>({})

  useEffect(() => {
    loadPackages()
    loadLookupData()
  }, [])

  const getToken = () => localStorage.getItem("token")

  const loadPackages = async () => {
    setLoading(true)
    try {
      const token = getToken()
      const res = await fetch("/api/packages", { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json()
      setPackages(data.packages || [])
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  const loadLookupData = async () => {
    try {
      const token = getToken()
      const [catRes, prodRes] = await Promise.all([
        fetch("/api/categories", { headers: { Authorization: `Bearer ${token}` } }),
        fetch("/api/products?status=PUBLISHED,DRAFT&limit=500", { headers: { Authorization: `Bearer ${token}` } }),
      ])
      const catData = await catRes.json()
      const prodData = await prodRes.json()
      setCategories(catData.categories || catData || [])
      setProducts(prodData.products || [])
    } catch (err) {
      console.error(err)
    }
  }

  const ensureVariants = async (productId: string) => {
    if (variantCache[productId]) return
    const p = products.find((x) => x.id === productId)
    if (!p?.hasVariants) return
    setVariantCache((c) => ({ ...c, [productId]: "loading" }))
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(p.handle)}`, { headers: { Authorization: `Bearer ${getToken()}` } })
      const data = await res.json()
      const full = data.product || data
      const list: VariantOption[] = (full.variants || []).map((v: any) => ({
        id: v.id,
        label: Object.values(v.options || {}).join(" / ") || v.sku || "Variant",
        sku: v.sku,
        price: Number(v.price),
        isActive: v.isActive !== false,
      }))
      setVariantCache((c) => ({ ...c, [productId]: list }))
    } catch (err) {
      console.error(err)
      setVariantCache((c) => ({ ...c, [productId]: [] }))
    }
  }

  const MAX_IMAGES = 5
  const uploadImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const room = MAX_IMAGES - images.length
    if (room <= 0) { setError(`At most ${MAX_IMAGES} pictures per package`); return }
    const fd = new FormData()
    Array.from(files).slice(0, room).forEach((f) => fd.append("images", f))
    setUploadingImages(true)
    setError("")
    try {
      const res = await fetch("/api/products/variant-images", { method: "POST", headers: { Authorization: `Bearer ${getToken()}` }, body: fd })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Upload failed")
      setImages((prev) => [...prev, ...(data.uploaded || [])].slice(0, MAX_IMAGES))
    } catch (err: any) {
      setError(`Uploading the picture failed: ${err.message}`)
    } finally {
      setUploadingImages(false)
    }
  }

  const generateHandle = (t: string) =>
    t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")

  const handleTitleChange = (val: string) => {
    setTitle(val)
    if (!editingId) setHandle(generateHandle(val))
  }

  const resetForm = () => {
    setTitle("")
    setHandle("")
    setDescription("")
    setBasePrice(0)
    setStatus("DRAFT")
    setGroups([{ ...emptyGroup }])
    setImages([])
    setEditingId(null)
    setShowForm(false)
    setError("")
  }

  const handleEdit = (pkg: PackageTemplate) => {
    setTitle(pkg.title)
    setHandle(pkg.handle)
    setDescription(pkg.description || "")
    setBasePrice(Number(pkg.basePrice))
    setStatus(pkg.status)
    setImages(Array.from(new Set([pkg.thumbnail, ...(pkg.images || [])].filter(Boolean) as string[])))
    setGroups(
      pkg.groups.map((g: any) => ({
        name: g.name,
        description: g.description,
        required: g.required,
        minSelect: g.minSelect,
        maxSelect: g.maxSelect,
        allowQuantity: !!g.allowQuantity,
        maxQuantity: g.maxQuantity ?? null,
        sortOrder: g.sortOrder,
        discountType: g.discountType,
        discountValue: g.discountValue ? Number(g.discountValue) : undefined,
        maxDiscount: g.maxDiscount ? Number(g.maxDiscount) : undefined,
        categoryId: g.categoryId || undefined,
        productIds: g.products?.map((p: any) => p.productId || p.id) || [],
        productVariantIds: Object.fromEntries((g.products || []).filter((p: any) => p.variantIds?.length).map((p: any) => [p.productId, p.variantIds])),
        defaultProductId: g.products?.find((p: any) => p.isDefault)?.productId || undefined,
      }))
    )
    setEditingId(pkg.id)
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!title || !handle) {
      setError("Title and handle are required")
      return
    }
    if (groups.some((g) => !g.name)) {
      setError("All groups must have a name")
      return
    }
    const badLimits = groups.find((g) => (!g.allowQuantity && (g.minSelect || 1) > (g.maxSelect || 1)) || (g.maxQuantity != null && g.maxQuantity < (g.minSelect || 1)))
    if (badLimits) {
      setError(`"${badLimits.name}": the minimum can't be more than the maximum`)
      return
    }

    for (const g of groups) {
      if (g.categoryId) continue
      for (const pid of g.productIds || []) {
        if (g.productVariantIds?.[pid] && g.productVariantIds[pid].length === 0) {
          setError(`"${g.name}": pick at least one variant of "${products.find((p) => p.id === pid)?.title || "a product"}", or untick the product`)
          return
        }
      }
    }

    setSaving(true)
    setError("")
    try {
      const token = getToken()
      const body = {
        title,
        handle,
        description: description || undefined,
        basePrice,
        status,
        thumbnail: images[0] || null,
        images,
        groups: groups.map((g, i) => ({
          name: g.name,
          required: g.required,
          minSelect: g.minSelect,
          maxSelect: g.maxSelect,
          allowQuantity: !!g.allowQuantity,
          maxQuantity: g.allowQuantity && g.maxQuantity ? g.maxQuantity : null,
          sortOrder: i,
          description: g.description || undefined,
          categoryId: g.categoryId || undefined,
          productIds: g.categoryId ? undefined : (g.productIds?.length ? g.productIds : undefined),
          productVariantIds: g.categoryId ? undefined : Object.fromEntries(Object.entries(g.productVariantIds || {}).filter(([pid]) => (g.productIds || []).includes(pid))),
          discountType: g.discountType || undefined,
          discountValue: g.discountType ? g.discountValue : undefined,
          maxDiscount: g.discountType === "PERCENTAGE" ? g.maxDiscount : undefined,
          defaultProductId: g.defaultProductId || undefined,
        })),
      }

      const res = await fetch(
        editingId ? `/api/packages/${editingId}` : "/api/packages",
        {
          method: editingId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
        }
      )

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.message || "Failed to save package")
      }

      await loadPackages()
      resetForm()
    } catch (err: any) {
      setError(err.message || "Failed to save")
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this package template?")) return
    try {
      const token = getToken()
      await fetch(`/api/packages/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } })
      await loadPackages()
    } catch (err) {
      console.error(err)
    }
  }

  const updateGroup = (index: number, updates: Partial<PackageGroup>) => {
    setGroups((prev) => prev.map((g, i) => (i === index ? { ...g, ...updates } : g)))
  }

  const removeGroup = (index: number) => {
    setGroups((prev) => prev.filter((_, i) => i !== index))
  }

  const addGroup = () => {
    setGroups((prev) => [...prev, { ...emptyGroup, name: `Group ${prev.length + 1}`, sortOrder: prev.length }])
  }

  const moveGroup = (index: number, direction: "up" | "down") => {
    const newIndex = direction === "up" ? index - 1 : index + 1
    if (newIndex < 0 || newIndex >= groups.length) return
    setGroups((prev) => {
      const arr = [...prev]
      ;[arr[index], arr[newIndex]] = [arr[newIndex], arr[index]]
      return arr.map((g, i) => ({ ...g, sortOrder: i }))
    })
  }

  const packageStatusBadgeProps = (s: string): { variant?: AdminBadgeVariant } => {
    switch (s) {
      case "PUBLISHED": return { variant: "success" }
      case "DRAFT": return { variant: "warning" }
      case "ARCHIVED": return { variant: "neutral" }
      default: return { variant: "neutral" }
    }
  }

  if (loading) return <SkeletonTable rows={4} cols={5} />

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Package Templates</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Create configurable product packages with component groups</p>
        </div>
        <button
          onClick={() => { resetForm(); setShowForm(true) }}
          className="flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition text-sm font-medium"
        >
          <Plus size={16} /> Create Package
        </button>
      </div>

      {/* Package List */}
      {packages.length === 0 ? (
        <div className="admin-card-static p-12 text-center">
          <div className="w-16 h-16 bg-gray-100 dark:bg-gray-800 rounded-full flex items-center justify-center mx-auto mb-3">
            <Layers size={28} className="text-gray-300 dark:text-gray-600" />
          </div>
          <p className="text-sm font-medium text-gray-900 dark:text-gray-100">No package templates yet</p>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">Create a package to let customers configure their own products</p>
        </div>
      ) : (
        <div className="admin-card-static overflow-hidden">
          <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 dark:bg-gray-800/50">
              <tr>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Title</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Handle</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Base Price</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Groups</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Status</th>
                <th className="text-right px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
              {packages.map((pkg) => (
                <tr key={pkg.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition">
                  <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">
                    <div className="flex items-center gap-3">
                      {pkg.thumbnail || pkg.images?.[0] ? (
                        <img src={pkg.thumbnail || pkg.images[0]} alt="" className="w-10 h-10 rounded-md object-cover border border-gray-200 dark:border-gray-700" />
                      ) : (
                        <div className="w-10 h-10 rounded-md bg-gray-100 dark:bg-gray-800 flex items-center justify-center"><Layers size={16} className="text-gray-400" /></div>
                      )}
                      {pkg.title}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-500 dark:text-gray-400 font-mono">{pkg.handle}</td>
                  <td className="px-4 py-3 text-sm text-gray-900 dark:text-gray-100">₹{Number(pkg.basePrice).toLocaleString("en-IN")}</td>
                  <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{pkg.groups?.length || 0} groups</td>
                  <td className="px-4 py-3">
                    <AdminStatusBadge status={pkg.status} {...packageStatusBadgeProps(pkg.status)} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button onClick={() => handleEdit(pkg)} className="text-primary-600 dark:text-primary-400 hover:underline text-sm mr-3">Edit</button>
                    <button onClick={() => handleDelete(pkg.id)} className="text-red-600 dark:text-red-400 hover:underline text-sm">Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* Create/Edit Form */}
      {showForm && (
        <div className="admin-card-static p-6">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{editingId ? "Edit Package" : "Create Package"}</h2>
            <button onClick={resetForm} className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300">
              <X size={20} />
            </button>
          </div>

          {error && <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg text-sm text-red-700 dark:text-red-400">{error}</div>}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Title *</label>
              <input type="text" value={title} onChange={(e) => handleTitleChange(e.target.value)} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm dark:bg-gray-800 dark:text-gray-100" placeholder="Custom Desktop PC" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Handle *</label>
              <input type="text" value={handle} onChange={(e) => setHandle(e.target.value)} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm dark:bg-gray-800 dark:text-gray-100" placeholder="custom-desktop-pc" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Base Price (₹)</label>
              <input type="number" value={basePrice} onChange={(e) => setBasePrice(Number(e.target.value))} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm dark:bg-gray-800 dark:text-gray-100" min={0} />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value)} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm dark:bg-gray-800 dark:text-gray-100">
                <option value="DRAFT">Draft</option>
                <option value="PUBLISHED">Published</option>
                <option value="ARCHIVED">Archived</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Description</label>
              <textarea value={description} onChange={(e) => setDescription(e.target.value)} className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm dark:bg-gray-800 dark:text-gray-100" rows={3} placeholder="Optional package description..." />
            </div>
          </div>

          {/* Pictures shown to customers */}
          <div className="mb-6">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Package Images (max {MAX_IMAGES})</label>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">Shown to customers on the package page and in the package list. The first picture is the main one.</p>
            <div className="flex flex-wrap gap-3">
              {images.map((src, i) => (
                <div key={src} className={`relative w-28 h-28 rounded-lg overflow-hidden border-2 ${i === 0 ? "border-primary-500" : "border-gray-200 dark:border-gray-700"}`}>
                  <img src={src} alt={`Package picture ${i + 1}`} className="w-full h-full object-cover" />
                  {i === 0 ? (
                    <span className="absolute bottom-0 inset-x-0 bg-primary-600 text-white text-[10px] text-center py-0.5">Main picture</span>
                  ) : (
                    <button type="button" onClick={() => setImages((prev) => [src, ...prev.filter((x) => x !== src)])} className="absolute bottom-0 inset-x-0 bg-black/60 text-white text-[10px] py-0.5 hover:bg-black/80">Make main</button>
                  )}
                  <button type="button" onClick={() => setImages((prev) => prev.filter((x) => x !== src))} title="Remove picture" className="absolute top-1 right-1 p-0.5 rounded-full bg-white/90 text-gray-600 hover:text-red-600 shadow"><X size={12} /></button>
                </div>
              ))}
              {images.length < MAX_IMAGES && (
                <label className={`w-28 h-28 rounded-lg border-2 border-dashed border-gray-300 dark:border-gray-600 flex flex-col items-center justify-center gap-1 text-xs text-gray-500 dark:text-gray-400 cursor-pointer hover:border-primary-400 hover:text-primary-600 ${uploadingImages ? "opacity-60 pointer-events-none" : ""}`}>
                  {uploadingImages ? <Loader2 size={20} className="animate-spin" /> : <ImagePlus size={20} />}
                  {uploadingImages ? "Uploading…" : "Add picture"}
                  <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => { uploadImages(e.target.files); e.target.value = "" }} />
                </label>
              )}
            </div>
          </div>

          {/* Groups */}
          <div className="mb-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Component Groups</h3>
              <button onClick={addGroup} className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-primary-600 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/30 rounded-lg transition">
                <Plus size={14} /> Add Group
              </button>
            </div>

            <div className="space-y-4">
              {groups.map((group, index) => (
                <div key={index} className="border border-gray-200 dark:border-gray-700 rounded-lg p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-gray-400 dark:text-gray-500">#{index + 1}</span>
                      <input type="text" value={group.name} onChange={(e) => updateGroup(index, { name: e.target.value })} className="px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-sm font-medium text-gray-900 dark:text-gray-100 dark:bg-gray-800 w-40" placeholder="Group name" />
                    </div>
                    <div className="flex items-center gap-1">
                      <button onClick={() => moveGroup(index, "up")} disabled={index === 0} className="p-1 text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 disabled:opacity-30">
                        <ChevronUp size={16} />
                      </button>
                      <button onClick={() => moveGroup(index, "down")} disabled={index === groups.length - 1} className="p-1 text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 disabled:opacity-30">
                        <ChevronDown size={16} />
                      </button>
                      <button onClick={() => removeGroup(index)} className="p-1 text-red-400 hover:text-red-600 dark:hover:text-red-400 ml-2">
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={group.required} onChange={(e) => updateGroup(index, { required: e.target.checked })} className="rounded border-gray-300 dark:border-gray-700" />
                      <span className="text-gray-700 dark:text-gray-300">Required</span>
                    </label>
                    <div>
                      <label className="text-xs text-gray-500 dark:text-gray-400" title={group.allowQuantity ? "Fewest units the customer must pick in this group" : "Fewest different products the customer must pick in this group"}>{group.allowQuantity ? "Min units" : "Min products"}</label>
                      <input type="number" value={group.minSelect} onChange={(e) => updateGroup(index, { minSelect: Number(e.target.value) })} className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-sm dark:bg-gray-800 dark:text-gray-100" min={1} />
                    </div>
                    <div className={group.allowQuantity ? "invisible" : ""}>
                      <label className="text-xs text-gray-500 dark:text-gray-400" title="Most different products the customer may pick in this group (e.g. 2 = two different RAMs)">Max products</label>
                      <input type="number" value={group.maxSelect} onChange={(e) => updateGroup(index, { maxSelect: Number(e.target.value) })} className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-sm dark:bg-gray-800 dark:text-gray-100" min={1} />
                    </div>
                    <div>
                      <label className="text-xs text-gray-500 dark:text-gray-400">Category</label>
                      <select value={group.categoryId || ""} onChange={(e) => updateGroup(index, { categoryId: e.target.value || undefined, productIds: e.target.value ? undefined : group.productIds })} className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-sm dark:bg-gray-800 dark:text-gray-100">
                        <option value="">— Select category —</option>
                        {flattenCategories(categories).map(({ cat, depth }) => (
                          <option key={cat.id} value={cat.id}>{"\u00A0\u00A0\u00A0".repeat(depth)}{cat.name} ({cat._count?.products ?? 0} {cat._count?.products === 1 ? "product" : "products"})</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Several products / quantities per group (e.g. RAM: 2 sticks of brand A + 1 of brand B) */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3 p-3 rounded-lg bg-gray-50 dark:bg-gray-800/50">
                    <label className="flex items-start gap-2 text-sm">
                      <input type="checkbox" checked={!!group.allowQuantity} onChange={(e) => updateGroup(index, { allowQuantity: e.target.checked, maxQuantity: e.target.checked ? group.maxQuantity : null })} className="rounded border-gray-300 dark:border-gray-700 mt-0.5" />
                      <span>
                        <span className="text-gray-700 dark:text-gray-300">Customer chooses the quantity</span>
                        <span className="block text-xs text-gray-500 dark:text-gray-400">The customer can mix any products and options in this group, each with its own quantity (e.g. 1 x Black + 1 x White of one cabinet and 5 x another). Only the total units are limited.</span>
                      </span>
                    </label>
                    {group.allowQuantity && (
                      <div>
                        <label className="text-xs text-gray-500 dark:text-gray-400">Max total units in this group (optional)</label>
                        <input type="number" min={1} value={group.maxQuantity ?? ""} onChange={(e) => updateGroup(index, { maxQuantity: e.target.value ? Math.max(1, Number(e.target.value)) : null })} placeholder="No limit" className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-sm dark:bg-gray-800 dark:text-gray-100" />
                      </div>
                    )}
                  </div>

                  {/* Product selection (only when no category) */}
                  {!group.categoryId && (
                    <GroupProductPicker
                      products={products.filter((p) => p.status === "PUBLISHED" || p.status === "DRAFT")}
                      selectedIds={group.productIds || []}
                      variantIds={group.productVariantIds || {}}
                      variantCache={variantCache}
                      ensureVariants={ensureVariants}
                      onChange={(productIds, productVariantIds) => updateGroup(index, { productIds, productVariantIds })}
                    />
                  )}

                  {/* Discount section */}
                  <details className="text-sm">
                    <summary className="text-xs text-gray-500 dark:text-gray-400 cursor-pointer hover:text-gray-700 dark:hover:text-gray-300">Group Discount (optional)</summary>
                    <div className="grid grid-cols-3 gap-3 mt-2">
                      <div>
                        <label className="text-xs text-gray-500 dark:text-gray-400">Type</label>
                        <select value={group.discountType || ""} onChange={(e) => updateGroup(index, { discountType: e.target.value || undefined, discountValue: e.target.value ? group.discountValue : undefined, maxDiscount: e.target.value ? group.maxDiscount : undefined })} className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-sm dark:bg-gray-800 dark:text-gray-100">
                          <option value="">None</option>
                          <option value="PERCENTAGE">Percentage</option>
                          <option value="FLAT">Flat (per unit)</option>
                        </select>
                      </div>
                      {group.discountType && (
                        <>
                          <div>
                            <label className="text-xs text-gray-500 dark:text-gray-400">Value</label>
                            <input type="number" value={group.discountValue || ""} onChange={(e) => updateGroup(index, { discountValue: e.target.value ? Number(e.target.value) : undefined })} className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-sm dark:bg-gray-800 dark:text-gray-100" />
                          </div>
                          {group.discountType === "PERCENTAGE" && (
                            <div>
                              <label className="text-xs text-gray-500 dark:text-gray-400">Max Discount (₹)</label>
                              <input type="number" value={group.maxDiscount || ""} onChange={(e) => updateGroup(index, { maxDiscount: e.target.value ? Number(e.target.value) : undefined })} className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-sm dark:bg-gray-800 dark:text-gray-100" />
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </details>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button onClick={handleSave} disabled={saving} className="flex items-center gap-2 px-6 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50 transition text-sm font-medium">
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              {editingId ? "Update Package" : "Create Package"}
            </button>
            <button onClick={resetForm} className="px-6 py-2 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800/50 text-sm text-gray-700 dark:text-gray-300 transition">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Picks the products a package group offers: a search box over all products, the ticked products listed
 * on top, and for a product with variants a tick box per variant (all ticked = every variant, also ones
 * added later).
 */
function GroupProductPicker({
  products,
  selectedIds,
  variantIds,
  variantCache,
  ensureVariants,
  onChange,
}: {
  products: Product[]
  selectedIds: string[]
  variantIds: Record<string, string[]>
  variantCache: Record<string, VariantOption[] | "loading">
  ensureVariants: (productId: string) => void
  onChange: (productIds: string[], productVariantIds: Record<string, string[]>) => void
}) {
  const [query, setQuery] = useState("")

  // Load the variants of picked products that have them (also when an existing package is opened).
  useEffect(() => {
    for (const id of selectedIds) ensureVariants(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds.join(","), products.length])

  const byId = new Map(products.map((p) => [p.id, p]))
  const selected = selectedIds.map((id) => byId.get(id)).filter(Boolean) as Product[]
  const q = query.trim().toLowerCase()
  const matches = products.filter((p) => !q || p.title.toLowerCase().includes(q) || (p.sku || "").toLowerCase().includes(q))

  const toggleProduct = (id: string, on: boolean) => {
    const next = { ...variantIds }
    delete next[id] // freshly ticked = all variants
    onChange(on ? [...selectedIds, id] : selectedIds.filter((x) => x !== id), next)
  }

  const toggleVariant = (productId: string, variantId: string, on: boolean, all: VariantOption[]) => {
    const current = variantIds[productId] ?? all.map((v) => v.id)
    const picked = on ? Array.from(new Set([...current, variantId])) : current.filter((x) => x !== variantId)
    const next = { ...variantIds }
    if (all.every((v) => picked.includes(v.id))) delete next[productId]
    else next[productId] = picked
    onChange(selectedIds, next)
  }

  const price = (n: number | string) => `₹${Number(n).toLocaleString("en-IN")}`

  return (
    <div className="mb-3 space-y-2">
      <label className="text-xs text-gray-500 dark:text-gray-400 block">Products (select multiple)</label>

      {selected.length > 0 && (
        <div className="border border-primary-200 dark:border-primary-800 rounded-lg p-2 space-y-2 bg-primary-50/40 dark:bg-primary-900/10">
          <div className="text-xs font-medium text-gray-600 dark:text-gray-300 px-1">Selected ({selected.length})</div>
          {selected.map((p) => {
            const vs = variantCache[p.id]
            const picked = variantIds[p.id]
            return (
              <div key={p.id} className="bg-white dark:bg-gray-900 rounded-md border border-gray-200 dark:border-gray-700 px-3 py-2">
                <div className="flex items-center gap-2 text-sm">
                  <span className="text-gray-900 dark:text-gray-100 truncate flex-1">{p.title}</span>
                  {!p.hasVariants && <span className="text-xs text-gray-400 dark:text-gray-500">{price(p.unitPrice)}</span>}
                  <button type="button" onClick={() => toggleProduct(p.id, false)} title="Remove" className="p-0.5 text-gray-400 hover:text-red-500"><X size={14} /></button>
                </div>
                {p.hasVariants && (
                  <div className="mt-2">
                    {vs === "loading" || vs === undefined ? (
                      <div className="text-xs text-gray-400 flex items-center gap-1"><Loader2 size={12} className="animate-spin" /> Loading variants…</div>
                    ) : vs.length === 0 ? (
                      <div className="text-xs text-amber-600">This product has no variants to offer.</div>
                    ) : (
                      <>
                        <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">
                          Variants offered in this group{picked ? ` (${picked.length} of ${vs.length})` : " (all)"}:
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {vs.map((v) => {
                            const on = !picked || picked.includes(v.id)
                            return (
                              <label key={v.id} className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded-full border cursor-pointer ${on ? "border-primary-400 bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300" : "border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400"}`}>
                                <input type="checkbox" checked={on} onChange={(e) => toggleVariant(p.id, v.id, e.target.checked, vs)} className="rounded border-gray-300 dark:border-gray-700" />
                                {v.label} · {price(v.price)}{!v.isActive && " (inactive)"}
                              </label>
                            )
                          })}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <div className="relative">
        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search products by name or SKU…"
          className="w-full pl-8 pr-3 py-1.5 border border-gray-200 dark:border-gray-700 rounded-lg text-sm dark:bg-gray-800 dark:text-gray-100"
        />
      </div>
      <div className="max-h-56 overflow-y-auto border border-gray-200 dark:border-gray-700 rounded-lg p-2 space-y-1">
        {matches.length === 0 && <div className="text-xs text-gray-400 px-2 py-1">No products match "{query}"</div>}
        {matches.map((p) => (
          <label key={p.id} className="flex items-center gap-2 text-sm px-2 py-1 rounded hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer">
            <input type="checkbox" checked={selectedIds.includes(p.id)} onChange={(e) => toggleProduct(p.id, e.target.checked)} className="rounded border-gray-300 dark:border-gray-700" />
            <span className="text-gray-900 dark:text-gray-100 truncate">{p.title}</span>
            {p.hasVariants && <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400">variants</span>}
            <span className="text-xs text-gray-400 dark:text-gray-500 ml-auto">{p.hasVariants ? "from " : ""}{price(p.unitPrice)}</span>
          </label>
        ))}
      </div>
    </div>
  )
}
