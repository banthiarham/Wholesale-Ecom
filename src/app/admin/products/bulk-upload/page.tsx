"use client"

import { useState, useRef, useCallback, useEffect } from "react"
import Link from "next/link"
import { ArrowLeft, Upload, Download, FileSpreadsheet, CheckCircle, AlertTriangle, XCircle, Package, ImagePlus, X, ImageIcon } from "lucide-react"
import * as XLSX from "xlsx"
import { saveAs } from "file-saver"

interface BulkResult {
  totalRows?: number
  created: number
  updated: number
  skipped: number
  skippedDuplicates?: number
  existingUnchanged?: number
  uniqueProductsAffected?: number
  actualUniqueProducts?: number
  categoriesCreated: string[]
  errors: string[]
  imageErrors: string[]
  imagesDownloaded: number
  imagesUploaded: number
  rolePricesSet?: number
  variantsCreated?: number
  variantsUpdated?: number
  rolePriceWarnings?: string[]
}

interface PricingRole {
  id: string
  name: string
  label: string
}

// Per-role pricing columns: "Min Quantity - <Role>" and "Wholesale Price - <Role>".
const roleQtyHeader = (role: PricingRole) => `Min Quantity - ${role.label}`
const rolePriceHeader = (role: PricingRole) => `Wholesale Price - ${role.label}`

const WOO_PRODUCT_HEADERS = [
  "ID", "Type", "SKU", "HSN Code", "GTIN, UPC, EAN, or ISBN", "Name", "Published", "Is featured?",
  "Visibility in catalog", "Short description", "Description", "Date sale price starts",
  "Date sale price ends", "Tax status", "Tax class", "In stock?", "Stock", "Low stock amount",
  "Backorders allowed?", "Sold individually?", "Weight (kg)", "Length (cm)", "Width (cm)",
  "Height (cm)", "Allow customer reviews?", "Purchase note", "Sale price", "Regular price",
  "Categories", "Tags", "Shipping class", "Images", "Download limit", "Download expiry days",
  "Parent", "Grouped products", "Upsells", "Cross-sells", "External URL", "Button text",
  "Position", "Cost of goods", "Brands", "Blocksy Custom Data", "Blocksy Variation Images",
  "B2B Users Base Price", "B2B Users Sale Price", "MD Base Price", "MD Sale Price",
  "COMPUTER DEALER Base Price", "COMPUTER DEALER Sale Price", "Attribute 1 name",
  "Attribute 1 value(s)", "Attribute 1 visible", "Attribute 1 global", "Attribute 1 default",
] as const

function skuFromFilename(filename: string): string {
  const name = filename.replace(/\.[^.]+$/, "") // strip extension
  const match = name.match(/^(.+?)_(\d+)$/) // strip _N suffix
  return match ? match[1] : name
}

export default function AdminBulkProductUploadPage() {
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [result, setResult] = useState<BulkResult | null>(null)

  // Image files state: Map<SKU, File[]>
  const [imageFiles, setImageFiles] = useState<Map<string, File[]>>(new Map())
  const [imagePreviews, setImagePreviews] = useState<Map<string, string[]>>(new Map())
  const [dragOver, setDragOver] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Roles that can have role-based prices — same list as Admin → Role Pricing (ADMIN is staff).
  const [roles, setRoles] = useState<PricingRole[]>([])
  const [rolesError, setRolesError] = useState(false)

  useEffect(() => {
    const token = localStorage.getItem("token") || ""
    fetch("/api/roles", { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("roles request failed"))))
      .then((data) => {
        const list: PricingRole[] = Array.isArray(data) ? data : data.roles ?? []
        setRoles(list.filter((r) => r.name?.toUpperCase() !== "ADMIN"))
      })
      .catch(() => setRolesError(true))
  }, [])

  const roleHeaders = roles.flatMap((role) => [roleQtyHeader(role), rolePriceHeader(role)])
  const allHeaders: string[] = [...WOO_PRODUCT_HEADERS, ...roleHeaders]

  const downloadTemplate = () => {
    const example: Record<string, string | number> = {
      Type: "simple", SKU: "WEP-NEW001", Name: "New Product Name", Published: 1,
      "In stock?": 1, Stock: 200, Description: "Product description here",
      "Regular price": 1299, "Sale price": 999, Categories: "Electronics",
      Tags: "tag1, tag2", Images: "https://example.com/img1.jpg, https://example.com/img2.jpg",
      Brands: "Vendor Name", "HSN Code": "8517", "Cost of goods": 750,
    }
    // Sample role price on the first role only, so it is clear both cells go together.
    if (roles.length > 0) {
      example[roleQtyHeader(roles[0])] = 20
      example[rolePriceHeader(roles[0])] = 899
    }
    const exampleRow = allHeaders.map((header) => example[header] ?? "")
    const ws = XLSX.utils.aoa_to_sheet([allHeaders, exampleRow])
    ws["!cols"] = allHeaders.map((header) => ({ wch: Math.min(Math.max(header.length + 3, 14), 36) }))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, "Products")
    const wbout = XLSX.write(wb, { bookType: "xlsx", type: "array" })
    const blob = new Blob([wbout], { type: "application/octet-stream" })
    saveAs(blob, "woocommerce_products_template.xlsx")
  }

  const handleImageDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files).filter((f) =>
      f.type.startsWith("image/")
    )
    addImageFiles(files)
  }, [])

  const handleImageSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).filter((f) =>
      f.type.startsWith("image/")
    )
    addImageFiles(files)
    if (e.target) e.target.value = ""
  }, [])

  const addImageFiles = (files: File[]) => {
    setImageFiles((prev) => {
      const next = new Map(prev)
      setImagePreviews((prevP) => {
        const nextP = new Map(prevP)
        for (const f of files) {
          const sku = skuFromFilename(f.name)
          const existingP = nextP.get(sku) || []
          if (!nextP.has(sku)) nextP.set(sku, [])
          nextP.get(sku)!.push(URL.createObjectURL(f))
        }
        return nextP
      })
      // We need to do this inside setImageFiles to get proper accumulation
      for (const f of files) {
        const sku = skuFromFilename(f.name)
        const existing = next.get(sku) || []
        if (!next.has(sku)) next.set(sku, [])
        next.get(sku)!.push(f)
      }
      return next
    })
  }

  const removeImage = (sku: string, index: number) => {
    setImageFiles((prev) => {
      const next = new Map(prev)
      const files = next.get(sku)
      if (files) {
        files.splice(index, 1)
        if (files.length === 0) next.delete(sku)
        else next.set(sku, [...files])
      }
      return next
    })
    setImagePreviews((prev) => {
      const next = new Map(prev)
      const previews = next.get(sku)
      if (previews) {
        URL.revokeObjectURL(previews[index])
        previews.splice(index, 1)
        if (previews.length === 0) next.delete(sku)
        else next.set(sku, [...previews])
      }
      return next
    })
  }

  const totalImages = Array.from(imageFiles.values()).reduce((sum, f) => sum + f.length, 0)

  const handleUpload = async () => {
    if (!file) return
    const token = localStorage.getItem("token")
    if (!token) return

    setUploading(true)
    setResult(null)

    const formData = new FormData()
    formData.append("file", file)

    // Build image mapping: originalFilename → SKU
    const mapping: Record<string, string> = {}
    imageFiles.forEach((files, sku) => {
      files.forEach((f) => {
        mapping[f.name] = sku
        formData.append("images", f)
      })
    })
    if (Object.keys(mapping).length > 0) {
      formData.append("imageMapping", JSON.stringify(mapping))
    }

    try {
      // Bulk imports of many rows (each downloading/converting its own image URL)
      // can legitimately run well past the Next.js dev-server rewrite proxy's own
      // request timeout (~30s), which then kills the connection and returns a
      // non-JSON error page — surfacing here as a misleading "Network error" once
      // `res.json()` fails to parse it.
      // Same-origin path: behind Caddy (localhost and production) /api/v1 goes straight to the backend, so slow
      // imports aren't cut off by the Next.js proxy; in plain `next dev` next.config rewrites it to the API.
      // (NEXT_PUBLIC_API_URL can be a Docker-internal host such as http://backend:3000 the browser can't reach.)
      const res = await fetch("/api/v1/products/bulk-upload-excel", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      })
      const data = await res.json()

      if (res.ok) {
        setResult({
          created: data.created || 0,
          updated: data.updated || 0,
          skipped: data.skipped || 0,
          skippedDuplicates: data.skippedDuplicates || 0,
          existingUnchanged: data.existingUnchanged || 0,
          uniqueProductsAffected: data.uniqueProductsAffected || 0,
          actualUniqueProducts: data.actualUniqueProducts || 0,
          categoriesCreated: data.categoriesCreated || [],
          errors: data.errors || [],
          imageErrors: data.imageErrors || [],
          imagesDownloaded: data.imagesDownloaded || 0,
          imagesUploaded: data.imagesUploaded || 0,
          rolePricesSet: data.rolePricesSet || 0,
          variantsCreated: data.variantsCreated || 0,
          variantsUpdated: data.variantsUpdated || 0,
          rolePriceWarnings: data.rolePriceWarnings || [],
        })
      } else {
        setResult({ created: 0, updated: 0, skipped: 0, skippedDuplicates: 0, categoriesCreated: [], errors: [data.message || "Upload failed"], imageErrors: [], imagesDownloaded: 0, imagesUploaded: 0 })
      }
    } catch (e) {
      setResult({ created: 0, updated: 0, skipped: 0, skippedDuplicates: 0, categoriesCreated: [], errors: ["Network error. Please try again."], imageErrors: [], imagesDownloaded: 0, imagesUploaded: 0 })
    }
    setUploading(false)
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/admin/products" className="flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-600 dark:hover:text-primary-400 mb-2"><ArrowLeft size={14} /> Back to Products</Link>
          <div className="flex items-center gap-3">
            <FileSpreadsheet size={24} className="text-primary-600 dark:text-primary-400" />
            <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-100">Bulk Product Upload</h1>
          </div>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Upload WooCommerce CSV or Excel to create new products or update existing ones by SKU</p>
        </div>
      </div>

      {/* How it works */}
      <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800 rounded-xl p-5">
        <h3 className="text-sm font-semibold text-blue-900 dark:text-blue-200 mb-3">How it works</h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-sm text-blue-800 dark:text-blue-300">
          <div className="flex gap-2">
            <span className="font-bold text-blue-600 dark:text-blue-400">1.</span>
            <div>
              <p className="font-medium">Download Template</p>
              <p className="text-blue-700 dark:text-blue-400 text-xs">Get the Excel template with all columns including images</p>
            </div>
          </div>
          <div className="flex gap-2">
            <span className="font-bold text-blue-600 dark:text-blue-400">2.</span>
            <div>
              <p className="font-medium">Fill Product Data</p>
              <p className="text-blue-700 dark:text-blue-400 text-xs">SKU is the key — existing SKUs get updated, new SKUs create products</p>
            </div>
          </div>
          <div className="flex gap-2">
            <span className="font-bold text-blue-600 dark:text-blue-400">3.</span>
            <div>
              <p className="font-medium">Add Images</p>
              <p className="text-blue-700 dark:text-blue-400 text-xs">Paste URLs in the images column, or drop local files named by SKU below</p>
            </div>
          </div>
          <div className="flex gap-2">
            <span className="font-bold text-blue-600 dark:text-blue-400">4.</span>
            <div>
              <p className="font-medium">Upload & Review</p>
              <p className="text-blue-700 dark:text-blue-400 text-xs">See results — products created, updated, and images processed</p>
            </div>
          </div>
        </div>
      </div>

      {/* Template Download */}
      <div className="admin-card-static p-5">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-3">WooCommerce Product Headers</h3>
        <div className="mb-5 flex max-h-40 flex-wrap gap-2 overflow-y-auto rounded-lg bg-gray-50 p-3 dark:bg-gray-800/50">
          {allHeaders.map((header) => (
            <span key={header} className="rounded bg-white px-2 py-1 font-mono text-xs text-gray-700 shadow-sm dark:bg-gray-900 dark:text-gray-300">{header}</span>
          ))}
        </div>
        <div className="mb-5 rounded-lg border border-emerald-100 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300">
          <p className="font-semibold mb-1">Role pricing columns</p>
          <p>
            Each role has two columns: <span className="font-mono">Min Quantity - Role</span> and <span className="font-mono">Wholesale Price - Role</span>.
            Fill <b>both</b> to add that price to the product in Role Pricing: buyers with that role pay the wholesale price once their quantity reaches the minimum.
            Leave both empty to keep the product&apos;s current role prices. Filling them replaces that role&apos;s existing price tier for the product.
          </p>
          {rolesError && <p className="mt-1 text-red-600 dark:text-red-400">Could not load roles, so the template has no role columns. Log in as admin and reload.</p>}
          {!rolesError && roles.length === 0 && <p className="mt-1">No roles found. Add roles under Admin → Roles to get role columns.</p>}
        </div>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Key imported field mappings</h4>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700">
                <th className="px-3 py-2 text-left font-medium text-gray-600 dark:text-gray-400">Column</th>
                <th className="px-3 py-2 text-left font-medium text-gray-600 dark:text-gray-400">Required</th>
                <th className="px-3 py-2 text-left font-medium text-gray-600 dark:text-gray-400">Description</th>
                <th className="px-3 py-2 text-left font-medium text-gray-600 dark:text-gray-400">Example</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
              {[
                { col: "SKU", req: "Yes", desc: "Unique product SKU — used to match existing products", ex: "WEP-001" },
                { col: "Name", req: "Yes", desc: "Product name", ex: "Power Bank 20000mAh" },
                { col: "HSN Code", req: "No", desc: "HSN/SAC code printed on invoices. Replaces the saved code when filled", ex: "8507" },
                { col: "Regular price / Sale price", req: "Yes", desc: "Sale price is used when present; otherwise regular price", ex: "1299 / 999" },
                { col: "Cost of goods", req: "No", desc: "Purchase cost per unit (also read from a \"Cost Price\" column). If the product's category has a margin, its price is set from this", ex: "750" },
                { col: "Min Quantity - Role / Wholesale Price - Role", req: "No", desc: "Role price tier: minimum quantity to unlock it, and the price per unit. Fill both cells for a role", ex: "20 / 899" },
                { col: "Stock", req: "No", desc: "Current inventory quantity", ex: "200" },
                { col: "Description", req: "No", desc: "Full description; short description is used as fallback", ex: "High capacity..." },
                { col: "Published", req: "No", desc: "1 publishes the product; 0 imports it as draft", ex: "1" },
                { col: "Brands", req: "No", desc: "Stored as vendor/supplier name", ex: "ABC Supplies" },
                { col: "Categories", req: "No", desc: "First category is matched or created automatically", ex: "Electronics" },
                { col: "Tags", req: "No", desc: "Comma-separated tags", ex: "electronics, battery" },
                { col: "Images", req: "No", desc: "Comma-separated image URLs — downloaded and stored automatically", ex: "https://img.host/a.jpg" },
                { col: "Parent + Attribute 1 name / value(s)", req: "No", desc: "Variants: give the main product Type \"variable\"; each variant row puts the main product's SKU in Parent, its own SKU, price, stock, and its option (e.g. Color / Red)", ex: "WEP-100 · Color · Red" },
              ].map((r) => (
                <tr key={r.col} className={`hover:bg-gray-50 dark:hover:bg-gray-800/50 ${r.col === "images" ? "bg-amber-50/50 dark:bg-amber-900/10" : ""}`}>
                  <td className="px-3 py-2 font-mono text-xs font-medium text-gray-900 dark:text-gray-100">{r.col}</td>
                  <td className="px-3 py-2"><span className={`px-1.5 py-0.5 rounded text-xs font-medium ${r.req === "Yes" ? "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400" : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400"}`}>{r.req}</span></td>
                  <td className="px-3 py-2 text-gray-600 dark:text-gray-400">{r.desc}</td>
                  <td className="px-3 py-2 text-gray-400 dark:text-gray-500 font-mono text-xs">{r.ex}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button onClick={downloadTemplate} className="mt-4 inline-flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg text-sm hover:bg-green-700 transition">
          <Download size={16} /> Download Excel Template
        </button>
      </div>

      {/* Upload Area */}
      <div className="admin-card-static p-6 space-y-5">
        {/* Excel File */}
        <div className="border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-lg p-8 text-center">
          <input type="file" accept=".csv,.xlsx,.xls" onChange={(e) => setFile(e.target.files?.[0] || null)} className="hidden" id="product-excel-upload" />
          <label htmlFor="product-excel-upload" className="cursor-pointer">
            <Upload size={40} className="text-gray-400 dark:text-gray-500 mx-auto mb-3" />
            <p className="text-sm text-gray-600 dark:text-gray-400">{file ? file.name : "Click to select WooCommerce CSV or Excel file"}</p>
            <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">SKU column is required — matching SKUs will update existing products</p>
          </label>
        </div>

        {/* Image Drag & Drop Zone */}
        <div className="border border-amber-200 dark:border-amber-800 bg-amber-50/30 dark:bg-amber-900/10 rounded-lg p-5">
          <div className="flex items-center gap-2 mb-3">
            <ImagePlus size={16} className="text-amber-600 dark:text-amber-400" />
            <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Product Images (Optional)</h3>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
            Two ways to add images: (1) paste URLs in the <span className="font-mono font-medium text-amber-700 dark:text-amber-400">images</span> column of the Excel, or (2) drop local image files below named by SKU.
          </p>

          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleImageDrop}
            className={`border-2 border-dashed rounded-lg p-6 text-center transition ${dragOver ? "border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-900/20" : "border-gray-200 dark:border-gray-700"}`}
          >
            <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={handleImageSelect} className="hidden" id="image-files-upload" />
            <label htmlFor="image-files-upload" className="cursor-pointer">
              <ImageIcon size={28} className="text-amber-400 dark:text-amber-500 mx-auto mb-2" />
              <p className="text-sm text-gray-600 dark:text-gray-400">Drop image files here or click to browse</p>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">Name files as <span className="font-mono">SKU.jpg</span> or <span className="font-mono">SKU_1.jpg</span> — matched to products by SKU</p>
            </label>
          </div>

          {/* Show dropped images grouped by SKU */}
          {imageFiles.size > 0 && (
            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-gray-700 dark:text-gray-300">{totalImages} image{totalImages !== 1 ? "s" : ""} for {imageFiles.size} SKU{imageFiles.size !== 1 ? "s" : ""}</p>
                <button
                  onClick={() => {
                    setImageFiles(new Map())
                    setImagePreviews(new Map())
                  }}
                  className="text-xs text-red-500 hover:text-red-700 transition"
                >
                  Clear all
                </button>
              </div>
              {Array.from(imageFiles.entries()).map(([sku, files]) => (
                <div key={sku} className="bg-white dark:bg-gray-900 rounded-lg border border-gray-100 dark:border-gray-800 p-3">
                  <p className="text-xs font-semibold text-gray-800 dark:text-gray-200 mb-2">SKU: <span className="font-mono text-primary-600 dark:text-primary-400">{sku}</span> <span className="text-gray-400 dark:text-gray-500 font-normal">({files.length} image{files.length !== 1 ? "s" : ""})</span></p>
                  <div className="flex flex-wrap gap-2">
                    {files.map((f, idx) => (
                      <div key={idx} className="relative group">
                        <div className="w-16 h-16 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden bg-gray-100 dark:bg-gray-800">
                          <img src={imagePreviews.get(sku)?.[idx] || ""} alt={f.name} className="w-full h-full object-cover" />
                        </div>
                        <button
                          onClick={() => removeImage(sku, idx)}
                          className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition text-xs"
                        >
                          <X size={10} />
                        </button>
                        <p className="text-[10px] text-gray-400 dark:text-gray-500 truncate w-16 mt-0.5">{f.name}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <button
          onClick={handleUpload}
          disabled={uploading || !file}
          className="w-full flex items-center justify-center gap-2 py-3 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition disabled:opacity-50 font-medium"
        >
          <Package size={18} />
          {uploading ? "Uploading & Processing..." : "Upload & Process Products"}
        </button>
      </div>

      {/* Results */}
      {result && (
        <div className="admin-card-static p-6">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-4">Upload Results</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 mb-4">
            <div className="bg-green-50 dark:bg-green-900/30 rounded-lg p-4 text-center">
              <CheckCircle size={20} className="text-green-500 dark:text-green-400 mx-auto mb-1" />
              <p className="text-2xl font-bold text-green-700 dark:text-green-400">{result.uniqueProductsAffected ?? result.created + result.updated}</p>
              <p className="text-xs text-green-600 dark:text-green-400">Unique Products Affected</p>
            </div>
            <div className="bg-blue-50 dark:bg-blue-900/20 rounded-lg p-4 text-center">
              <Package size={20} className="text-blue-500 dark:text-blue-400 mx-auto mb-1" />
              <p className="text-2xl font-bold text-blue-700 dark:text-blue-400">{result.created}</p>
              <p className="text-xs text-blue-600 dark:text-blue-400">New Products Created</p>
            </div>
            <div className="bg-cyan-50 dark:bg-cyan-900/20 rounded-lg p-4 text-center">
              <Package size={20} className="text-cyan-500 dark:text-cyan-400 mx-auto mb-1" />
              <p className="text-2xl font-bold text-cyan-700 dark:text-cyan-400">{result.updated}</p>
              <p className="text-xs text-cyan-600 dark:text-cyan-400">Existing Products Updated</p>
            </div>
            <div className="bg-slate-100 dark:bg-slate-800 rounded-lg p-4 text-center">
              <FileSpreadsheet size={20} className="text-slate-500 dark:text-slate-400 mx-auto mb-1" />
              <p className="text-2xl font-bold text-slate-700 dark:text-slate-300">{result.skippedDuplicates || 0}</p>
              <p className="text-xs text-slate-600 dark:text-slate-400">Duplicate Rows Skipped</p>
            </div>
            <div className="bg-indigo-50 dark:bg-indigo-900/20 rounded-lg p-4 text-center">
              <Package size={20} className="text-indigo-500 dark:text-indigo-400 mx-auto mb-1" />
              <p className="text-2xl font-bold text-indigo-700 dark:text-indigo-400">{result.actualUniqueProducts ?? "—"}</p>
              <p className="text-xs text-indigo-600 dark:text-indigo-400">Products in Database</p>
            </div>
            <div className="bg-purple-50 dark:bg-purple-900/20 rounded-lg p-4 text-center">
              <Package size={20} className="text-purple-500 dark:text-purple-400 mx-auto mb-1" />
              <p className="text-2xl font-bold text-purple-700 dark:text-purple-400">{result.categoriesCreated.length}</p>
              <p className="text-xs text-purple-600 dark:text-purple-400">Categories Created</p>
            </div>
            <div className="bg-gray-100 dark:bg-gray-800 rounded-lg p-4 text-center">
              <FileSpreadsheet size={20} className="text-gray-500 dark:text-gray-400 mx-auto mb-1" />
              <p className="text-2xl font-bold text-gray-700 dark:text-gray-300">{result.skipped}</p>
              <p className="text-xs text-gray-600 dark:text-gray-400">Skipped (empty rows)</p>
            </div>
            <div className="bg-red-50 dark:bg-red-900/20 rounded-lg p-4 text-center">
              <XCircle size={20} className="text-red-500 dark:text-red-400 mx-auto mb-1" />
              <p className="text-2xl font-bold text-red-700 dark:text-red-400">{result.errors.length}</p>
              <p className="text-xs text-red-600 dark:text-red-400">Failed Rows</p>
            </div>
            {(result.imagesDownloaded > 0 || result.imagesUploaded > 0) && (
              <>
                <div className="bg-indigo-50 dark:bg-indigo-900/20 rounded-lg p-4 text-center">
                  <ImagePlus size={20} className="text-indigo-500 dark:text-indigo-400 mx-auto mb-1" />
                  <p className="text-2xl font-bold text-indigo-700 dark:text-indigo-400">{result.imagesDownloaded}</p>
                  <p className="text-xs text-indigo-600 dark:text-indigo-400">URLs Downloaded</p>
                </div>
                <div className="bg-amber-50 dark:bg-amber-900/20 rounded-lg p-4 text-center">
                  <ImageIcon size={20} className="text-amber-500 dark:text-amber-400 mx-auto mb-1" />
                  <p className="text-2xl font-bold text-amber-700 dark:text-amber-400">{result.imagesUploaded}</p>
                  <p className="text-xs text-amber-600 dark:text-amber-400">Files Uploaded</p>
                </div>
              </>
            )}
          </div>

          {((result.variantsCreated ?? 0) + (result.variantsUpdated ?? 0)) > 0 && (
            <div className="bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-100 dark:border-emerald-800 rounded-lg p-4 mb-3">
              <div className="flex items-center gap-2">
                <CheckCircle size={16} className="text-emerald-500 dark:text-emerald-400" />
                <p className="text-sm font-medium text-emerald-800 dark:text-emerald-400">
                  Variants: {result.variantsCreated ?? 0} added, {result.variantsUpdated ?? 0} updated (from rows with a Parent SKU)
                </p>
              </div>
            </div>
          )}

          {(result.rolePricesSet ?? 0) > 0 && (
            <div className="bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-100 dark:border-emerald-800 rounded-lg p-4 mb-3">
              <div className="flex items-center gap-2">
                <CheckCircle size={16} className="text-emerald-500 dark:text-emerald-400" />
                <p className="text-sm font-medium text-emerald-800 dark:text-emerald-400">{result.rolePricesSet} role price{result.rolePricesSet === 1 ? "" : "s"} saved to Role Pricing</p>
              </div>
            </div>
          )}

          {result.rolePriceWarnings && result.rolePriceWarnings.length > 0 && (
            <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-800 rounded-lg p-4 mb-3">
              <div className="flex items-center gap-2 mb-2">
                <AlertTriangle size={16} className="text-amber-500 dark:text-amber-400" />
                <p className="text-sm font-medium text-amber-800 dark:text-amber-400">Role Pricing Warnings ({result.rolePriceWarnings.length})</p>
              </div>
              <ul className="text-sm text-amber-700 dark:text-amber-400 list-disc list-inside max-h-40 overflow-y-auto">
                {result.rolePriceWarnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          )}

          {result.categoriesCreated.length > 0 && (
            <div className="bg-purple-50 dark:bg-purple-900/20 border border-purple-100 dark:border-purple-800 rounded-lg p-4 mb-3">
              <div className="flex items-center gap-2 mb-2">
                <Package size={16} className="text-purple-500 dark:text-purple-400" />
                <p className="text-sm font-medium text-purple-800 dark:text-purple-400">Categories Created ({result.categoriesCreated.length})</p>
              </div>
              <p className="text-sm text-purple-700 dark:text-purple-400">{result.categoriesCreated.join(", ")}</p>
            </div>
          )}

          {result.errors.length > 0 && (
            <div className="bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-800 rounded-lg p-4 mb-3">
              <div className="flex items-center gap-2 mb-2">
                <XCircle size={16} className="text-red-500 dark:text-red-400" />
                <p className="text-sm font-medium text-red-800 dark:text-red-400">Failed Rows ({result.errors.length})</p>
              </div>
              <ul className="text-sm text-red-700 dark:text-red-400 list-disc list-inside max-h-40 overflow-y-auto">
                {result.errors.map((e, i) => <li key={i}>{e}</li>)}
              </ul>
            </div>
          )}

          {result.imageErrors && result.imageErrors.length > 0 && (
            <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-800 rounded-lg p-4 mb-3">
              <div className="flex items-center gap-2 mb-2">
                <AlertTriangle size={16} className="text-amber-500 dark:text-amber-400" />
                <p className="text-sm font-medium text-amber-800 dark:text-amber-400">Image Warnings ({result.imageErrors.length})</p>
              </div>
              <ul className="text-sm text-amber-700 dark:text-amber-400 list-disc list-inside max-h-40 overflow-y-auto">
                {result.imageErrors.map((e, i) => <li key={i}>{e}</li>)}
              </ul>
            </div>
          )}

          {(result.created > 0 || result.updated > 0) && (
            <Link href="/admin/products" className="inline-flex items-center gap-2 mt-4 text-sm text-primary-600 dark:text-primary-400 hover:underline">
              View All Products →
            </Link>
          )}
        </div>
      )}
    </div>
  )
}
