"use client"

import { useEffect, useState, useRef } from "react"
import {
  Settings,
  Palette,
  Type,
  LayoutDashboard,
  Navigation,
  Upload,
  Save,
  Loader2,
  CheckCircle,
  X,
  ImageIcon,
  Calculator,
  RotateCcw,
  FileText,
} from "lucide-react"
import { generateShades } from "@/lib/settings/color-utils"
import { SkeletonTable } from "@/components/admin/Skeleton"

const GOOGLE_FONTS = [
  "Inter",
  "Poppins",
  "Montserrat",
  "Roboto",
  "Open Sans",
  "Lato",
  "Playfair Display",
  "Merriweather",
  "Raleway",
  "Nunito",
  "Oswald",
  "Source Sans 3",
  "PT Sans",
  "Work Sans",
  "Rubik",
]

const TABS = [
  { key: "branding", label: "Branding", icon: LayoutDashboard },
  { key: "colors", label: "Colors", icon: Palette },
  { key: "typography", label: "Typography", icon: Type },
  { key: "homepage", label: "Homepage", icon: ImageIcon },
  { key: "header_footer", label: "Header & Footer", icon: Navigation },
  { key: "commerce", label: "Commerce", icon: Calculator },
  { key: "policies", label: "Policies", icon: RotateCcw },
  { key: "invoice", label: "Invoice Settings", icon: FileText },
] as const

type TabKey = (typeof TABS)[number]["key"]

interface SettingsState {
  siteName: string
  tagline: string
  logoUrl: string
  faviconUrl: string
  primaryColor: string
  secondaryColor: string
  accentColor: string
  headingFont: string
  bodyFont: string
  headingFontSize: string
  bodyFontSize: string
  heroBannerUrl: string
  heroHeadline: string
  heroSubtext: string
  heroCtaText: string
  contactEmail: string
  contactPhone: string
  socialLinks: { facebook: string; twitter: string; instagram: string; linkedin: string }
  copyrightText: string
  roundOffEnabled: boolean
  returnWindowDays: string
  invoiceTerms: string
  invoiceBankGatewayId: string
  invoiceDeliveryTerms: string
  invoiceLogoUrl: string
  businessAddress: string
  businessGstin: string
  businessPan: string
  invoiceJurisdiction: string
  invoiceBusinessName: string
  invoicePhone: string
  invoiceEmail: string
}

const DEFAULT_SETTINGS: SettingsState = {
  siteName: "Wholesale Center",
  tagline: "B2B Wholesale E-Commerce Platform",
  logoUrl: "",
  faviconUrl: "",
  primaryColor: "#3b82f6",
  secondaryColor: "#64748b",
  accentColor: "#f59e0b",
  headingFont: "Inter",
  bodyFont: "Inter",
  headingFontSize: "36",
  bodyFontSize: "16",
  heroBannerUrl: "",
  heroHeadline: "Bulk Orders. Best Prices. Delivered.",
  heroSubtext: "Connect with top vendors, get tier pricing, request quotes, and manage your wholesale procurement — all in one platform.",
  heroCtaText: "Browse Products",
  contactEmail: "",
  contactPhone: "",
  socialLinks: { facebook: "", twitter: "", instagram: "", linkedin: "" },
  copyrightText: "Wholesale Center. All rights reserved.",
  roundOffEnabled: false,
  returnWindowDays: "15",
  invoiceTerms: "",
  invoiceBankGatewayId: "",
  invoiceDeliveryTerms: "",
  invoiceLogoUrl: "",
  businessAddress: "",
  businessGstin: "",
  businessPan: "",
  invoiceJurisdiction: "",
  invoiceBusinessName: "",
  invoicePhone: "",
  invoiceEmail: "",
}

export default function AdminSettingsPage() {
  const [activeTab, setActiveTab] = useState<TabKey>("branding")
  const [settings, setSettings] = useState<SettingsState>(DEFAULT_SETTINGS)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState("")
  const [bankGateways, setBankGateways] = useState<{ id: string; isActive: boolean; settings: any }[]>([])
  const logoInputRef = useRef<HTMLInputElement>(null)
  const faviconInputRef = useRef<HTMLInputElement>(null)
  const bannerInputRef = useRef<HTMLInputElement>(null)
  const invoiceLogoInputRef = useRef<HTMLInputElement>(null)

  const token = typeof window !== "undefined" ? localStorage.getItem("token") || "" : ""

  useEffect(() => {
    fetch("/api/payment-gateways", { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => setBankGateways((d.gateways || []).filter((g: any) => g.provider === "BANK_TRANSFER")))
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((data) => {
        if (data.settings) {
          const s = data.settings
          let socialLinks = DEFAULT_SETTINGS.socialLinks
          try {
            if (s.socialLinks) socialLinks = JSON.parse(s.socialLinks)
          } catch {}
          setSettings({
            siteName: s.siteName || DEFAULT_SETTINGS.siteName,
            tagline: s.tagline || DEFAULT_SETTINGS.tagline,
            logoUrl: s.logoUrl || "",
            faviconUrl: s.faviconUrl || "",
            primaryColor: s.primaryColor || DEFAULT_SETTINGS.primaryColor,
            secondaryColor: s.secondaryColor || DEFAULT_SETTINGS.secondaryColor,
            accentColor: s.accentColor || DEFAULT_SETTINGS.accentColor,
            headingFont: s.headingFont || DEFAULT_SETTINGS.headingFont,
            bodyFont: s.bodyFont || DEFAULT_SETTINGS.bodyFont,
            headingFontSize: s.headingFontSize || DEFAULT_SETTINGS.headingFontSize,
            bodyFontSize: s.bodyFontSize || DEFAULT_SETTINGS.bodyFontSize,
            heroBannerUrl: s.heroBannerUrl || "",
            heroHeadline: s.heroHeadline || DEFAULT_SETTINGS.heroHeadline,
            heroSubtext: s.heroSubtext || DEFAULT_SETTINGS.heroSubtext,
            heroCtaText: s.heroCtaText || DEFAULT_SETTINGS.heroCtaText,
            contactEmail: s.contactEmail || "",
            contactPhone: s.contactPhone || "",
            socialLinks,
            copyrightText: s.copyrightText || DEFAULT_SETTINGS.copyrightText,
            roundOffEnabled: s.roundOffEnabled === "true",
            returnWindowDays: s.returnWindowDays ?? DEFAULT_SETTINGS.returnWindowDays,
            invoiceTerms: s.invoiceTerms ?? "",
            invoiceBankGatewayId: s.invoiceBankGatewayId ?? "",
            invoiceDeliveryTerms: s.invoiceDeliveryTerms ?? "",
            invoiceLogoUrl: s.invoiceLogoUrl ?? "",
            businessAddress: s.businessAddress ?? "",
            businessGstin: s.businessGstin ?? "",
            businessPan: s.businessPan ?? "",
            invoiceJurisdiction: s.invoiceJurisdiction ?? "",
            invoiceBusinessName: s.invoiceBusinessName ?? "",
            invoicePhone: s.invoicePhone ?? "",
            invoiceEmail: s.invoiceEmail ?? "",
          })
        }
      })
      .catch((err) => { console.error("Failed to fetch settings:", err) })
      .finally(() => setLoading(false))
  }, [])

  const handleUpload = async (file: File, field: "logoUrl" | "faviconUrl" | "heroBannerUrl" | "invoiceLogoUrl") => {
    const formData = new FormData()
    formData.append("file", file)
    const res = await fetch("/api/settings/upload", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    })
    const data = await res.json()
    if (data.url) {
      setSettings((prev) => ({ ...prev, [field]: data.url }))
    }
  }

  const saveSettings = async () => {
    setSaving(true)
    setError("")
    setSuccess(false)
    try {
      const payload: Record<string, string> = {
        siteName: settings.siteName,
        tagline: settings.tagline,
        logoUrl: settings.logoUrl,
        faviconUrl: settings.faviconUrl,
        primaryColor: settings.primaryColor,
        secondaryColor: settings.secondaryColor,
        accentColor: settings.accentColor,
        headingFont: settings.headingFont,
        bodyFont: settings.bodyFont,
        headingFontSize: settings.headingFontSize,
        bodyFontSize: settings.bodyFontSize,
        heroBannerUrl: settings.heroBannerUrl,
        heroHeadline: settings.heroHeadline,
        heroSubtext: settings.heroSubtext,
        heroCtaText: settings.heroCtaText,
        contactEmail: settings.contactEmail,
        contactPhone: settings.contactPhone,
        socialLinks: JSON.stringify(settings.socialLinks),
        copyrightText: settings.copyrightText,
        roundOffEnabled: String(settings.roundOffEnabled),
        returnWindowDays: String(Math.max(0, Math.floor(Number(settings.returnWindowDays) || 0))),
        invoiceTerms: settings.invoiceTerms,
        invoiceBankGatewayId: settings.invoiceBankGatewayId,
        invoiceDeliveryTerms: settings.invoiceDeliveryTerms,
        invoiceLogoUrl: settings.invoiceLogoUrl,
        businessAddress: settings.businessAddress.trim(),
        businessGstin: settings.businessGstin.trim(),
        businessPan: settings.businessPan.trim(),
        invoiceJurisdiction: settings.invoiceJurisdiction.trim(),
        invoiceBusinessName: settings.invoiceBusinessName.trim(),
        invoicePhone: settings.invoicePhone.trim(),
        invoiceEmail: settings.invoiceEmail.trim(),
      }
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error("Failed to save settings")
      window.dispatchEvent(new CustomEvent("wholesalecenter-settings-updated", { detail: payload }))
      setSuccess(true)
      setTimeout(() => setSuccess(false), 3000)
    } catch {
      setError("Failed to save settings. Please try again.")
      setTimeout(() => setError(""), 3000)
    } finally {
      setSaving(false)
    }
  }

  const update = <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }))
  }

  if (loading) {
    return <SkeletonTable rows={6} cols={3} />
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Site Settings</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">Customize your store&apos;s appearance and content</p>
        </div>
        <div className="flex items-center gap-3">
          {success && (
            <span className="flex items-center gap-1 text-sm text-green-600">
              <CheckCircle size={16} /> Saved successfully
            </span>
          )}
          {error && (
            <span className="flex items-center gap-1 text-sm text-red-500">
              <X size={16} /> {error}
            </span>
          )}
          <button
            onClick={saveSettings}
            disabled={saving}
            className="flex items-center gap-2 px-5 py-2.5 bg-primary-600 text-white font-semibold rounded-lg hover:bg-primary-700 transition disabled:opacity-50"
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            Save Settings
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200 dark:border-gray-800 overflow-x-auto">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition whitespace-nowrap ${
              activeTab === tab.key
                ? "border-primary-600 text-primary-600"
                : "border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600"
            }`}
          >
            <tab.icon size={16} />
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="admin-card-static p-6">
        {activeTab === "branding" && (
          <div className="space-y-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Site Name</label>
              <input
                type="text"
                value={settings.siteName}
                onChange={(e) => update("siteName", e.target.value)}
                className="w-full px-4 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Tagline</label>
              <input
                type="text"
                value={settings.tagline}
                onChange={(e) => update("tagline", e.target.value)}
                className="w-full px-4 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Logo</label>
              <div className="flex items-center gap-4">
                {settings.logoUrl ? (
                  <div className="relative">
                    <img src={settings.logoUrl} alt="Logo" className="h-16 w-auto object-contain border border-gray-200 dark:border-gray-700 rounded-lg p-1" />
                    <button
                      onClick={() => update("logoUrl", "")}
                      className="absolute -top-2 -right-2 w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <div className="h-16 w-24 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg flex items-center justify-center text-gray-400 dark:text-gray-500">
                    <ImageIcon size={24} />
                  </div>
                )}
                <div>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => e.target.files?.[0] && handleUpload(e.target.files[0], "logoUrl")}
                  />
                  <button
                    onClick={() => logoInputRef.current?.click()}
                    className="flex items-center gap-2 px-4 py-2 text-sm border border-gray-200 dark:border-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800/50 transition"
                  >
                    <Upload size={14} /> Upload Logo
                  </button>
                </div>
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Favicon</label>
              <div className="flex items-center gap-4">
                {settings.faviconUrl ? (
                  <div className="relative">
                    <img src={settings.faviconUrl} alt="Favicon" className="h-8 w-8 object-contain border border-gray-200 dark:border-gray-700 rounded" />
                    <button
                      onClick={() => update("faviconUrl", "")}
                      className="absolute -top-2 -right-2 w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <div className="h-8 w-8 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded flex items-center justify-center text-gray-400 dark:text-gray-500">
                    <ImageIcon size={14} />
                  </div>
                )}
                <div>
                  <input
                    ref={faviconInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => e.target.files?.[0] && handleUpload(e.target.files[0], "faviconUrl")}
                  />
                  <button
                    onClick={() => faviconInputRef.current?.click()}
                    className="flex items-center gap-2 px-4 py-2 text-sm border border-gray-200 dark:border-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800/50 transition"
                  >
                    <Upload size={14} /> Upload Favicon
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === "colors" && (
          <div className="space-y-8">
            {([
              { key: "primaryColor" as const, label: "Primary Color", desc: "Main brand color used for buttons, links, highlights" },
              { key: "secondaryColor" as const, label: "Secondary Color", desc: "Supporting color for text, borders, subtle elements" },
              { key: "accentColor" as const, label: "Accent Color", desc: "Attention color for badges, warnings, special highlights" },
            ]).map(({ key, label, desc }) => (
              <div key={key}>
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">{label}</label>
                    <p className="text-xs text-gray-400 dark:text-gray-500">{desc}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={settings[key]}
                      onChange={(e) => update(key, e.target.value)}
                      className="w-10 h-10 rounded-lg border border-gray-200 dark:border-gray-700 cursor-pointer"
                    />
                    <input
                      type="text"
                      value={settings[key]}
                      onChange={(e) => update(key, e.target.value)}
                      className="w-24 px-2 py-1.5 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm font-mono text-center"
                    />
                  </div>
                </div>
                <div className="flex gap-2 mt-2">
                  {Object.entries(generateShades(settings[key])).map(([shade, hex]) => (
                    <div key={shade} className="text-center">
                      <div className="w-10 h-10 rounded-lg border border-gray-200 dark:border-gray-700" style={{ backgroundColor: hex }} />
                      <span className="text-[10px] text-gray-400 dark:text-gray-500">{shade}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === "typography" && (
          <div className="space-y-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Heading Font</label>
              <select
                value={settings.headingFont}
                onChange={(e) => update("headingFont", e.target.value)}
                className="w-full px-4 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              >
                {GOOGLE_FONTS.map((f) => (
                  <option key={f} value={f}>{f}</option>
                ))}
              </select>
              <p className="mt-2 text-lg font-bold" style={{ fontFamily: `'${settings.headingFont}', sans-serif` }}>
                Preview: {settings.siteName}
              </p>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Body Font</label>
              <select
                value={settings.bodyFont}
                onChange={(e) => update("bodyFont", e.target.value)}
                className="w-full px-4 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              >
                {GOOGLE_FONTS.map((f) => (
                  <option key={f} value={f}>{f}</option>
                ))}
              </select>
              <p className="mt-2 text-sm" style={{ fontFamily: `'${settings.bodyFont}', sans-serif` }}>
                Preview: The quick brown fox jumps over the lazy dog.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Heading Font Size (px)</label>
                <input
                  type="number"
                  value={settings.headingFontSize}
                  onChange={(e) => update("headingFontSize", e.target.value)}
                  min="20"
                  max="72"
                  className="w-full px-4 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Body Font Size (px)</label>
                <input
                  type="number"
                  value={settings.bodyFontSize}
                  onChange={(e) => update("bodyFontSize", e.target.value)}
                  min="12"
                  max="24"
                  className="w-full px-4 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                />
              </div>
            </div>
          </div>
        )}

        {activeTab === "homepage" && (
          <div className="space-y-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Hero Banner Image</label>
              <div className="flex items-center gap-4">
                {settings.heroBannerUrl ? (
                  <div className="relative">
                    <img src={settings.heroBannerUrl} alt="Hero Banner" className="h-24 w-40 object-cover border border-gray-200 dark:border-gray-700 rounded-lg" />
                    <button
                      onClick={() => update("heroBannerUrl", "")}
                      className="absolute -top-2 -right-2 w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <div className="h-24 w-40 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg flex items-center justify-center text-gray-400 dark:text-gray-500 text-sm">
                    Default gradient
                  </div>
                )}
                <div>
                  <input
                    ref={bannerInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => e.target.files?.[0] && handleUpload(e.target.files[0], "heroBannerUrl")}
                  />
                  <button
                    onClick={() => bannerInputRef.current?.click()}
                    className="flex items-center gap-2 px-4 py-2 text-sm border border-gray-200 dark:border-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800/50 transition"
                  >
                    <Upload size={14} /> Upload Banner
                  </button>
                </div>
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Hero Headline</label>
              <input
                type="text"
                value={settings.heroHeadline}
                onChange={(e) => update("heroHeadline", e.target.value)}
                className="w-full px-4 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Hero Subtext</label>
              <textarea
                value={settings.heroSubtext}
                onChange={(e) => update("heroSubtext", e.target.value)}
                rows={3}
                className="w-full px-4 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 resize-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Hero CTA Button Text</label>
              <input
                type="text"
                value={settings.heroCtaText}
                onChange={(e) => update("heroCtaText", e.target.value)}
                className="w-full px-4 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              />
            </div>
          </div>
        )}

        {activeTab === "header_footer" && (
          <div className="space-y-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Contact Email</label>
              <input
                type="email"
                value={settings.contactEmail}
                onChange={(e) => update("contactEmail", e.target.value)}
                className="w-full px-4 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                placeholder="support@example.com"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Contact Phone</label>
              <input
                type="tel"
                value={settings.contactPhone}
                onChange={(e) => update("contactPhone", e.target.value)}
                className="w-full px-4 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                placeholder="+91 12345 67890"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">Social Links</label>
              <div className="space-y-3">
                {(["facebook", "twitter", "instagram", "linkedin"] as const).map((platform) => (
                  <div key={platform} className="flex items-center gap-3">
                    <span className="w-24 text-sm text-gray-500 dark:text-gray-400 capitalize">{platform}</span>
                    <input
                      type="url"
                      value={settings.socialLinks[platform]}
                      onChange={(e) =>
                        update("socialLinks", { ...settings.socialLinks, [platform]: e.target.value })
                      }
                      className="flex-1 px-4 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                      placeholder={`https://${platform}.com/yourpage`}
                    />
                  </div>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Copyright Text</label>
              <input
                type="text"
                value={settings.copyrightText}
                onChange={(e) => update("copyrightText", e.target.value)}
                className="w-full px-4 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              />
            </div>
          </div>
        )}

        {activeTab === "policies" && (
          <div className="space-y-6">
            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
              <label htmlFor="returnWindowDays" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Return &amp; Replacement Window (days)
              </label>
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                How many days after an order is marked <b>Delivered</b> a customer can request a return or a replacement.
                Once the window has passed, the Return and Replacement tabs are hidden for that order and new requests are
                refused. Enter <b>0</b> to turn returns and replacements off.
              </p>
              <div className="mt-3 flex items-center gap-3">
                <input
                  id="returnWindowDays"
                  type="number"
                  min={0}
                  max={365}
                  value={settings.returnWindowDays}
                  onChange={(e) => update("returnWindowDays", e.target.value)}
                  className="w-32 px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm"
                />
                <span className="text-sm text-gray-500 dark:text-gray-400">days after delivery</span>
              </div>
            </div>
          </div>
        )}

        {activeTab === "invoice" && (
          <div className="space-y-6">
            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Invoice logo</label>
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                Printed at the top left of every invoice. Leave empty to use the site logo from Branding.
              </p>
              <div className="mt-3 flex items-center gap-4">
                {settings.invoiceLogoUrl ? (
                  <div className="relative">
                    <img src={settings.invoiceLogoUrl} alt="Invoice logo" className="h-16 w-auto max-w-[12rem] object-contain border border-gray-200 dark:border-gray-700 rounded-lg p-1 bg-white" />
                    <button
                      type="button"
                      onClick={() => update("invoiceLogoUrl", "")}
                      className="absolute -top-2 -right-2 w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center"
                      aria-label="Remove invoice logo"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <div className="h-16 w-24 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg flex items-center justify-center text-gray-400 dark:text-gray-500">
                    <ImageIcon size={24} />
                  </div>
                )}
                <input
                  ref={invoiceLogoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => { if (e.target.files?.[0]) handleUpload(e.target.files[0], "invoiceLogoUrl"); e.target.value = "" }}
                />
                <button
                  type="button"
                  onClick={() => invoiceLogoInputRef.current?.click()}
                  className="flex items-center gap-2 px-4 py-2 text-sm border border-gray-200 dark:border-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800/50 transition"
                >
                  <Upload size={14} /> {settings.invoiceLogoUrl ? "Replace logo" : "Upload logo"}
                </button>
              </div>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400">These details are printed on every invoice. The invoice layout stays the same; only the text in it comes from here.</p>
            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
              <label htmlFor="invoiceBusinessName" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Business name</label>
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Printed in bold at the top of every invoice and next to the signature. Leave empty to use the site name.</p>
              <input id="invoiceBusinessName" type="text" maxLength={150} placeholder={settings.siteName || "Site name"} value={settings.invoiceBusinessName} onChange={(e) => update("invoiceBusinessName", e.target.value)} className="mt-3 w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm" />
            </div>
            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
              <label htmlFor="invoicePhone" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Phone</label>
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Printed as "M :" under the business address. Leave empty to use the contact phone.</p>
              <input id="invoicePhone" type="text" maxLength={60} placeholder={settings.contactPhone || "Contact phone"} value={settings.invoicePhone} onChange={(e) => update("invoicePhone", e.target.value)} className="mt-3 w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm" />
            </div>
            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
              <label htmlFor="invoiceEmail" className="block text-sm font-medium text-gray-700 dark:text-gray-300">E-mail</label>
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Printed as "E-Mail :" in the seller details. Leave empty to use the contact e-mail.</p>
              <input id="invoiceEmail" type="text" maxLength={120} placeholder={settings.contactEmail || "Contact e-mail"} value={settings.invoiceEmail} onChange={(e) => update("invoiceEmail", e.target.value)} className="mt-3 w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm" />
            </div>
            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
              <label htmlFor="businessAddress" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Business address</label>
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Printed under your business name at the top of every invoice.</p>
              <textarea id="businessAddress" rows={2} maxLength={300} value={settings.businessAddress} onChange={(e) => update("businessAddress", e.target.value)} className="mt-3 w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm" />
            </div>
            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
              <label htmlFor="businessGstin" className="block text-sm font-medium text-gray-700 dark:text-gray-300">GSTIN/UIN</label>
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Your GST number, e.g. 08ABVFA3902H1ZA. Its first two digits are the state code printed on the invoice.</p>
              <input id="businessGstin" type="text" maxLength={15} value={settings.businessGstin} onChange={(e) => update("businessGstin", e.target.value)} className="mt-3 w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm" />
            </div>
            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
              <label htmlFor="businessPan" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Company's PAN</label>
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Printed at the bottom left of every invoice.</p>
              <input id="businessPan" type="text" maxLength={10} value={settings.businessPan} onChange={(e) => update("businessPan", e.target.value)} className="mt-3 w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm" />
            </div>
            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
              <label htmlFor="invoiceJurisdiction" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Jurisdiction</label>
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Printed under the invoice, e.g. &quot;SUBJECT TO JAIPUR JURISDICTION&quot;.</p>
              <input id="invoiceJurisdiction" type="text" maxLength={120} value={settings.invoiceJurisdiction} onChange={(e) => update("invoiceJurisdiction", e.target.value)} className="mt-3 w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm" />
            </div>
            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
              <label htmlFor="invoiceDeliveryTerms" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Terms of Delivery
              </label>
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                Printed in the &quot;Terms of Delivery&quot; box at the top of every invoice, e.g. &quot;Door delivery within 7 days&quot;.
              </p>
              <textarea
                id="invoiceDeliveryTerms"
                rows={3}
                maxLength={500}
                value={settings.invoiceDeliveryTerms}
                onChange={(e) => update("invoiceDeliveryTerms", e.target.value)}
                className="mt-3 w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm"
              />
            </div>
            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
              <label htmlFor="invoiceTerms" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Terms &amp; Conditions
              </label>
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                Printed on every invoice as a numbered list. Write one term per line.
              </p>
              <textarea
                id="invoiceTerms"
                rows={7}
                value={settings.invoiceTerms}
                onChange={(e) => update("invoiceTerms", e.target.value)}
                className="mt-3 w-full px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm"
              />
            </div>
            <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
              <label htmlFor="invoiceBank" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Bank account shown on invoices
              </label>
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                Pick one of the Bank Transfer accounts set up under Payment Gateways. Its details are printed on every invoice.
              </p>
              <select
                id="invoiceBank"
                value={settings.invoiceBankGatewayId}
                onChange={(e) => update("invoiceBankGatewayId", e.target.value)}
                className="mt-3 w-full max-w-md px-3 py-2 border border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 rounded-lg text-sm"
              >
                <option value="">No bank details on invoices</option>
                {bankGateways.map((g) => (
                  <option key={g.id} value={g.id}>
                    {[g.settings?.bankName, g.settings?.accountNumber ? `A/c ${g.settings.accountNumber}` : ""].filter(Boolean).join(" — ") || "Bank account"}
                    {g.isActive ? "" : " (inactive)"}
                  </option>
                ))}
              </select>
              {bankGateways.length === 0 && (
                <p className="mt-2 text-xs text-amber-600">No Bank Transfer gateway exists yet. Add one under Payment Gateways first.</p>
              )}
            </div>
          </div>
        )}

        {activeTab === "commerce" && (
          <div className="space-y-6">
            <div className="flex items-start justify-between gap-4 p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Round Off Order Totals</label>
                <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                  When enabled, order totals with decimals (e.g. ₹105.15) are rounded to the nearest whole rupee
                  at checkout, and the round-off adjustment is shown as a line item in the order summary.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.roundOffEnabled}
                onClick={() => update("roundOffEnabled", !settings.roundOffEnabled)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  settings.roundOffEnabled ? "bg-primary-600" : "bg-gray-300 dark:bg-gray-600"
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    settings.roundOffEnabled ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
