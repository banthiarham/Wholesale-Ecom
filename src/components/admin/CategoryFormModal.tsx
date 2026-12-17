"use client"

import { useEffect, useState } from "react"
import { X, ImagePlus } from "lucide-react"
import { FormField } from "@/components/admin/FormField"

export interface CategoryNode {
  id: string
  name: string
  handle: string
  description: string | null
  image?: string | null
  parentId: string | null
  children?: CategoryNode[]
  _count?: { products: number }
}

interface RoleLite { id: string; name: string; label: string; color: string }

const slugify = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")
const inputCls = "px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm"

/** Flattens the category tree for the parent picker ("  " per level). */
export function flattenTree(nodes: CategoryNode[], depth = 0, out: (CategoryNode & { depth: number })[] = []) {
  for (const c of nodes || []) {
    out.push({ ...c, depth })
    flattenTree(c.children || [], depth + 1, out)
  }
  return out
}

function isWithin(nodes: CategoryNode[], id: string, rootId: string): boolean {
  const root = findNode(nodes, rootId)
  if (!root) return false
  const walk = (n: CategoryNode): boolean => n.id === id || (n.children || []).some(walk)
  return walk(root)
}

export function findNode(nodes: CategoryNode[], id: string): CategoryNode | null {
  for (const n of nodes) {
    if (n.id === id) return n
    const hit = findNode(n.children || [], id)
    if (hit) return hit
  }
  return null
}

/**
 * New category / subcategory, or edit one. A new subcategory starts with its parent set.
 * When editing, the old "raise or lower role prices by % / ₹" tool is shown under the form.
 */
export default function CategoryFormModal({
  tree, editing, parentId, onClose, onSaved,
}: {
  tree: CategoryNode[]
  editing: CategoryNode | null
  parentId: string | null
  onClose: () => void
  onSaved: (category: { id: string; name: string }) => void
}) {
  const token = typeof window !== "undefined" ? localStorage.getItem("token") : ""
  const [form, setForm] = useState({
    name: editing?.name.trim() || "",
    handle: editing?.handle || "",
    description: editing?.description || "",
    parentId: editing ? editing.parentId || "" : parentId || "",
    image: editing?.image || "",
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [uploadingImage, setUploadingImage] = useState(false)
  const [roles, setRoles] = useState<RoleLite[]>([])
  const [adjust, setAdjust] = useState<Record<string, { pct: string; amt: string }>>({})
  const [savingRoles, setSavingRoles] = useState(false)
  const [roleMsg, setRoleMsg] = useState("")
  const flat = flattenTree(tree)
  const parentName = form.parentId ? findNode(tree, form.parentId)?.name.trim() : null

  useEffect(() => {
    if (!editing) return
    fetch("/api/roles", { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((data) => setRoles((Array.isArray(data) ? data : data.roles ?? []).filter((r: RoleLite) => r.name !== "ADMIN")))
      .catch(() => {})
  }, [editing, token])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true); setError("")
    try {
      const body = { ...form, name: form.name.trim(), description: form.description || null, parentId: form.parentId || null, image: form.image }
      const res = await fetch(editing ? `/api/categories/${editing.id}` : "/api/categories", {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = Array.isArray(data.message) ? data.message.join(", ") : data.message
        throw new Error(/unique/i.test(msg || "") ? "That handle is already used by another category" : msg || "Failed to save category")
      }
      const saved = data.category || data
      onSaved({ id: saved.id || editing?.id, name: saved.name || body.name })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save category")
    } finally {
      setSaving(false)
    }
  }

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    if (!file.type.startsWith("image/")) { setError("Please choose an image file (JPG, PNG, WebP)."); return }
    if (file.size > 5 * 1024 * 1024) { setError("Image must be 5 MB or smaller."); return }
    setUploadingImage(true)
    try {
      const fd = new FormData()
      fd.append("file", file)
      const res = await fetch("/api/categories/upload", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.url) throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Upload failed")
      setForm((f) => ({ ...f, image: data.url }))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload image")
    } finally {
      setUploadingImage(false)
    }
  }

  const setAdjustField = (roleId: string, field: "pct" | "amt", value: string) =>
    setAdjust((prev) => ({ ...prev, [roleId]: { ...(prev[roleId] || { pct: "", amt: "" }), [field]: value } }))

  const saveRoleAdjust = async () => {
    if (!editing) return
    const entries = roles
      .map((role) => {
        const e = adjust[role.id] || { pct: "", amt: "" }
        const usingPct = e.pct.trim() !== ""
        const raw = usingPct ? e.pct : e.amt
        if (raw.trim() === "") return null
        return { role, usingPct, value: parseFloat(raw) }
      })
      .filter((x): x is { role: RoleLite; usingPct: boolean; value: number } => x !== null)
    if (entries.length === 0) { setRoleMsg("Enter a percentage or amount for at least one role."); return }
    if (entries.some((x) => Number.isNaN(x.value) || x.value === 0)) { setRoleMsg("Each change must be a non-zero number, e.g. 10 or -15."); return }
    const summary = entries.map((x) => `${x.role.label || x.role.name}: ${x.value > 0 ? "+" : "-"}${x.usingPct ? `${Math.abs(x.value)}%` : `₹${Math.abs(x.value)}`}`).join("\n")
    if (!confirm(`Apply these changes to the existing role prices (every quantity tier) of all products in "${editing.name.trim()}"?\n\n${summary}`)) return
    setSavingRoles(true); setRoleMsg("")
    try {
      const res = await fetch(`/api/categories/${editing.id}/role-price-adjust`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ adjustments: entries.map((x) => ({ roleId: x.role.id, ...(x.usingPct ? { percentage: x.value } : { amount: x.value }) })) }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join(", ") : data.message || "Failed to update role prices")
      setRoleMsg(`Updated ${data.updatedCount} price(s) across ${data.productCount} product(s).`)
      setAdjust({})
    } catch (err) {
      setRoleMsg(err instanceof Error ? err.message : "Failed to update role prices")
    } finally {
      setSavingRoles(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="w-full max-w-3xl rounded-xl bg-white dark:bg-gray-900 shadow-xl p-6" role="dialog" aria-modal="true">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-semibold text-gray-900 dark:text-gray-100">
            {editing ? `Edit ${editing.parentId ? "subcategory" : "category"}` : parentName ? `New subcategory in ${parentName}` : "New category"}
          </h3>
          <button onClick={onClose} className="p-1 rounded text-gray-400 hover:text-gray-600 hover:bg-gray-100 dark:hover:bg-gray-800" aria-label="Close"><X size={18} /></button>
        </div>
        <form onSubmit={submit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Name" required>
            <input required autoFocus placeholder="Name" value={form.name} onChange={(e) => { const name = e.target.value; setForm({ ...form, name, handle: editing ? form.handle : slugify(name) }) }} className={inputCls} />
          </FormField>
          <FormField label="Handle (URL slug)" required hint="Web address of the category page">
            <input required placeholder="handle" value={form.handle} onChange={(e) => setForm({ ...form, handle: e.target.value })} className={inputCls} />
          </FormField>
          <FormField label="Parent category" className="sm:col-span-2">
            <select value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })} className={inputCls}>
              <option value="">None (top-level category)</option>
              {flat.filter((c) => !editing || !isWithin(tree, c.id, editing.id)).map((c) => (
                <option key={c.id} value={c.id}>{"  ".repeat(c.depth)}{c.name.trim()}</option>
              ))}
            </select>
          </FormField>
          <FormField label="Description" className="sm:col-span-2">
            <input placeholder="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputCls} />
          </FormField>
          <div className="sm:col-span-2">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Image</label>
            <div className="flex items-center gap-3">
              {form.image ? (
                <div className="relative w-20 h-20 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden group bg-gray-50 dark:bg-gray-800">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={form.image} alt="Category" className="w-full h-full object-contain" />
                  <button type="button" onClick={() => setForm({ ...form, image: "" })} className="absolute top-0.5 right-0.5 bg-white dark:bg-gray-800 rounded-full p-0.5 text-gray-500 hover:text-red-500 opacity-0 group-hover:opacity-100 transition shadow-sm" aria-label="Remove image"><X size={12} /></button>
                </div>
              ) : null}
              <label className={`w-20 h-20 rounded-lg border-2 border-dashed border-gray-300 dark:border-gray-600 flex flex-col items-center justify-center gap-1 text-xs text-gray-400 cursor-pointer hover:border-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/20 transition ${uploadingImage ? "opacity-50 pointer-events-none" : ""}`}>
                <ImagePlus size={18} />
                {uploadingImage ? "Uploading..." : form.image ? "Replace" : "Add image"}
                <input type="file" accept="image/*" onChange={handleImageSelect} className="hidden" />
              </label>
              <p className="text-xs text-gray-500 dark:text-gray-400">Shown on the storefront Categories page and home page widgets. JPG, PNG or WebP, up to 5 MB.</p>
            </div>
          </div>
          {error && <p className="sm:col-span-2 text-sm text-red-600">{error}</p>}
          <div className="sm:col-span-2 flex justify-end gap-3">
            <button type="button" onClick={onClose} className="px-4 py-2 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800/50 rounded-lg text-sm">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50 text-sm">{saving ? "Saving..." : editing ? "Save" : "Create"}</button>
          </div>
        </form>

        {editing && roles.length > 0 && (
          <div className="mt-6 pt-6 border-t border-gray-200 dark:border-gray-700">
            <h4 className="font-medium text-sm text-gray-900 dark:text-gray-100 mb-1">Raise or lower role prices</h4>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
              Changes a role&apos;s existing prices for every product in this category by a percentage or a flat amount (use a minus sign to decrease). Fill only one of the two per role.
            </p>
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-800/50 text-xs text-gray-500">
                <tr><th className="px-3 py-2 text-left font-medium">Role</th><th className="px-3 py-2 text-left font-medium">Change (%)</th><th className="px-3 py-2 text-left font-medium">Change (₹)</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
                {roles.map((role) => {
                  const entry = adjust[role.id] || { pct: "", amt: "" }
                  const cls = "w-32 px-3 py-1.5 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm disabled:opacity-40"
                  return (
                    <tr key={role.id}>
                      <td className="px-3 py-2"><span className="inline-flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: role.color || "#6b7280" }} />{role.label || role.name}</span></td>
                      <td className="px-3 py-2"><input type="number" step="0.01" placeholder="e.g. 10 or -15" value={entry.pct} disabled={entry.amt.trim() !== ""} onChange={(e) => setAdjustField(role.id, "pct", e.target.value)} className={cls} /></td>
                      <td className="px-3 py-2"><input type="number" step="0.01" placeholder="e.g. 100 or -50" value={entry.amt} disabled={entry.pct.trim() !== ""} onChange={(e) => setAdjustField(role.id, "amt", e.target.value)} className={cls} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <div className="flex items-center justify-end gap-3 mt-3">
              {roleMsg && <p className="text-sm text-gray-600 dark:text-gray-300">{roleMsg}</p>}
              <button type="button" onClick={saveRoleAdjust} disabled={savingRoles} className="px-4 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50">{savingRoles ? "Applying..." : "Apply role price change"}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
