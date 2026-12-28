import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

const DEFAULT_INVOICE_TERMS_LINES = [
  'Goods once sold will not be taken back.',
  'Any warranty is provided by the product manufacturer.',
  'Late payments may attract interest as permitted by law.',
  "All disputes are subject to the seller's local jurisdiction.",
];
const DEFAULT_INVOICE_TERMS = DEFAULT_INVOICE_TERMS_LINES.join(String.fromCharCode(10));

@Injectable()
export class SettingsService {
  constructor(private prisma: PrismaService) {}

  async findAll(): Promise<Record<string, string>> {
    const rows = await this.prisma.siteSetting.findMany();
    const settings: Record<string, string> = {};
    for (const row of rows) {
      settings[row.key] = row.value;
    }
    return { ...this.getDefaults(), ...settings };
  }

  async findAllGrouped(): Promise<Record<string, { key: string; value: string; label: string; type: string }[]>> {
    const rows = await this.prisma.siteSetting.findMany();
    const defaults = this.getDefaultsWithMeta();
    const all = defaults.map((d) => {
      const existing = rows.find((r) => r.key === d.key);
      return {
        key: d.key,
        value: existing ? existing.value : d.value,
        label: existing ? existing.label : d.label,
        type: existing ? existing.type : d.type,
        group: d.group,
      };
    });

    const grouped: Record<string, { key: string; value: string; label: string; type: string }[]> = {};
    for (const item of all) {
      if (!grouped[item.group]) grouped[item.group] = [];
      grouped[item.group].push({ key: item.key, value: item.value, label: item.label, type: item.type });
    }
    return grouped;
  }

  async upsertMany(entries: { key: string; value: string }[]): Promise<Record<string, string>> {
    for (const entry of entries) {
      await this.prisma.siteSetting.upsert({
        where: { key: entry.key },
        update: { value: entry.value },
        create: {
          key: entry.key,
          value: entry.value,
          group: this.getGroupForKey(entry.key),
          label: this.getLabelForKey(entry.key),
          type: this.getTypeForKey(entry.key),
        },
      });
    }
    return this.findAll();
  }

  /** What every invoice prints: the terms text and the one Bank Transfer account the admin picked (if any). */
  async getInvoiceSettings() {
    const all = await this.findAll();
    let bank: Record<string, string> | null = null;
    const gatewayId = all.invoiceBankGatewayId;
    if (gatewayId) {
      const gw = await this.prisma.paymentGateway.findFirst({ where: { id: gatewayId, provider: 'BANK_TRANSFER' } });
      const d = (gw?.settings || {}) as Record<string, any>;
      if (gw && d.bankName) {
        bank = {
          bankName: String(d.bankName || ''),
          accountName: String(d.accountName || ''),
          accountNumber: String(d.accountNumber || ''),
          ifscCode: String(d.ifscCode || ''),
          branch: String(d.branch || ''),
        };
      }
    }
    return {
      terms: all.invoiceTerms,
      deliveryTerms: all.invoiceDeliveryTerms || '',
      // Invoice-only logo; the invoice falls back to the site logo when this is empty.
      logoUrl: all.invoiceLogoUrl || '',
      pan: all.businessPan || '',
      jurisdiction: all.invoiceJurisdiction || '',
      // The seller block at the top of the invoice: invoice-only values, else the site-wide ones.
      businessName: all.invoiceBusinessName || all.siteName || '',
      address: all.businessAddress || '',
      gstin: all.businessGstin || '',
      state: all.businessState || '',
      phone: all.invoicePhone || all.contactPhone || '',
      email: all.invoiceEmail || all.contactEmail || '',
      bank,
    };
  }

  private getDefaults(): Record<string, string> {
    return {
      siteName: 'Wholesale Center',
      tagline: 'B2B Wholesale E-Commerce Platform',
      logoUrl: '',
      faviconUrl: '',
      primaryColor: '#0369a1',
      secondaryColor: '#0f172a',
      accentColor: '#f59e0b',
      headingFont: 'Poppins',
      bodyFont: 'Open Sans',
      headingFontSize: '36',
      bodyFontSize: '16',
      heroBannerUrl: '',
      heroHeadline: 'Bulk Orders. Best Prices. Delivered.',
      heroSubtext: 'Connect with top vendors, get tier pricing, request quotes, and enjoy secure wholesale transactions.',
      heroCtaText: 'Browse Products',
      contactEmail: '',
      contactPhone: '',
      socialLinks: '{"facebook":"","twitter":"","instagram":"","linkedin":""}',
      copyrightText: 'Wholesale Center. All rights reserved.',
      announcementBarEnabled: 'false',
      announcementBarText: '',
      announcementBarColor: '#ffffff',
      announcementBarBgColor: '#ef4444',
      heroCarouselSpeed: '5000',
      heroCarouselAutoplay: 'true',
      roundOffEnabled: 'false',
      businessState: '',
      returnWindowDays: '15',
      invoiceTerms: DEFAULT_INVOICE_TERMS,
      invoiceBankGatewayId: '',
      invoiceDeliveryTerms: '',
      invoiceLogoUrl: '',
      businessAddress: '',
      businessGstin: '',
      businessPan: '',
      invoiceJurisdiction: '',
      invoiceBusinessName: '',
      invoicePhone: '',
      invoiceEmail: '',
    };
  }

  private getDefaultsWithMeta() {
    return [
      { key: 'siteName', value: '', label: 'Site Name', type: 'text', group: 'branding' },
      { key: 'tagline', value: '', label: 'Tagline', type: 'text', group: 'branding' },
      { key: 'logoUrl', value: '', label: 'Logo Image', type: 'image', group: 'branding' },
      { key: 'faviconUrl', value: '', label: 'Favicon', type: 'image', group: 'branding' },
      { key: 'primaryColor', value: '#0369a1', label: 'Primary Color', type: 'color', group: 'colors' },
      { key: 'secondaryColor', value: '#0f172a', label: 'Secondary Color', type: 'color', group: 'colors' },
      { key: 'accentColor', value: '#f59e0b', label: 'Accent Color', type: 'color', group: 'colors' },
      { key: 'headingFont', value: 'Poppins', label: 'Heading Font', type: 'text', group: 'typography' },
      { key: 'bodyFont', value: 'Open Sans', label: 'Body Font', type: 'text', group: 'typography' },
      { key: 'headingFontSize', value: '36', label: 'Heading Font Size (px)', type: 'number', group: 'typography' },
      { key: 'bodyFontSize', value: '16', label: 'Body Font Size (px)', type: 'number', group: 'typography' },
      { key: 'heroBannerUrl', value: '', label: 'Hero Banner Image', type: 'image', group: 'homepage' },
      { key: 'heroHeadline', value: '', label: 'Hero Headline', type: 'text', group: 'homepage' },
      { key: 'heroSubtext', value: '', label: 'Hero Subtext', type: 'text', group: 'homepage' },
      { key: 'heroCtaText', value: '', label: 'Hero CTA Text', type: 'text', group: 'homepage' },
      { key: 'contactEmail', value: '', label: 'Contact Email', type: 'text', group: 'header_footer' },
      { key: 'contactPhone', value: '', label: 'Contact Phone', type: 'text', group: 'header_footer' },
      { key: 'socialLinks', value: '{"facebook":"","twitter":"","instagram":"","linkedin":""}', label: 'Social Links', type: 'json', group: 'header_footer' },
      { key: 'copyrightText', value: '', label: 'Copyright Text', type: 'text', group: 'header_footer' },
      { key: 'announcementBarEnabled', value: 'false', label: 'Enable Announcement Bar', type: 'text', group: 'homepage' },
      { key: 'announcementBarText', value: '', label: 'Announcement Bar Text', type: 'text', group: 'homepage' },
      { key: 'announcementBarColor', value: '#ffffff', label: 'Announcement Text Color', type: 'color', group: 'homepage' },
      { key: 'announcementBarBgColor', value: '#ef4444', label: 'Announcement Background Color', type: 'color', group: 'homepage' },
      { key: 'heroCarouselSpeed', value: '5000', label: 'Carousel Speed (ms)', type: 'number', group: 'homepage' },
      { key: 'heroCarouselAutoplay', value: 'true', label: 'Auto-rotate Carousel', type: 'text', group: 'homepage' },
      { key: 'roundOffEnabled', value: 'false', label: 'Round Off Order Totals', type: 'boolean', group: 'commerce' },
      { key: 'businessState', value: '', label: 'Business State (for GST)', type: 'text', group: 'commerce' },
      { key: 'returnWindowDays', value: '15', label: 'Return & Replacement Window (days after delivery)', type: 'number', group: 'policy' },
      { key: 'invoiceTerms', value: DEFAULT_INVOICE_TERMS, label: 'Invoice Terms & Conditions', type: 'text', group: 'invoice' },
      { key: 'invoiceBankGatewayId', value: '', label: 'Invoice Bank Account', type: 'text', group: 'invoice' },
      { key: 'invoiceDeliveryTerms', value: '', label: 'Invoice Terms of Delivery', type: 'text', group: 'invoice' },
      { key: 'invoiceLogoUrl', value: '', label: 'Invoice Logo', type: 'image', group: 'invoice' },
      { key: 'invoiceBusinessName', value: '', label: 'Invoice Business Name', type: 'text', group: 'invoice' },
      { key: 'invoicePhone', value: '', label: 'Invoice Phone', type: 'text', group: 'invoice' },
      { key: 'invoiceEmail', value: '', label: 'Invoice E-mail', type: 'text', group: 'invoice' },
    ];
  }

  private getGroupForKey(key: string): string {
    const meta = this.getDefaultsWithMeta().find((d) => d.key === key);
    return meta?.group ?? 'general';
  }

  private getLabelForKey(key: string): string {
    const meta = this.getDefaultsWithMeta().find((d) => d.key === key);
    return meta?.label ?? key;
  }

  private getTypeForKey(key: string): string {
    const meta = this.getDefaultsWithMeta().find((d) => d.key === key);
    return meta?.type ?? 'text';
  }
}