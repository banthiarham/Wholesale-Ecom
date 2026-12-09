// Builds the editable catalog workbook from the JSON dump (see scripts/export-catalog.sql).
const X = require('xlsx'), fs = require('fs'), os = require('os'), path = require('path');
const desk = path.join(os.homedir(), 'OneDrive', 'Desktop');
const d = JSON.parse(fs.readFileSync(path.join(desk, 'wc_catalog.json'), 'utf8'));
const TIERS = 3;
const roles = d.roles.filter((r) => r.name !== 'ADMIN');
const tiersBy = {}, roleBy = {};
d.tierPrices.forEach((t) => (tiersBy[t.productId] ||= []).push(t));
d.rolePrices.forEach((r) => (roleBy[r.productId + '|' + r.roleName] ||= []).push(r));

const head = ['Product ID (do not edit)', 'SKU', 'Product Title', 'URL Handle', 'Categories (comma separated, first = main)',
  'Company Name', 'Size (GB)', 'Vendor Name', 'Tags (comma separated)', 'Unit Price (Rs.)', 'Compare At Price (Rs.)',
  'MOQ', 'Inventory Quantity', 'Status (PUBLISHED/DRAFT/ARCHIVED)', 'Allow Backorder (yes/no)', 'Description'];
for (let i = 1; i <= TIERS; i++) head.push(`Tier ${i} Min Qty`, `Tier ${i} Max Qty`, `Tier ${i} Price`);
for (const r of roles) head.push(`${r.label} Price`, `${r.label} Min Qty`, `${r.label} Active (yes/no)`);

const rows = d.products.map((p) => {
  const row = [p.id, p.sku ?? '', p.title, p.handle, (p.categoryNames || []).join(', '), p.companyName ?? '', p.sizeGb ?? '',
    p.vendorName ?? '', (p.tags || []).join(', '), Number(p.unitPrice), p.compareAtPrice == null ? '' : Number(p.compareAtPrice),
    p.moq, p.inventoryQuantity, p.status, p.allowBackorder ? 'yes' : 'no', p.description ?? ''];
  const t = tiersBy[p.id] || [];
  for (let i = 0; i < TIERS; i++) row.push(t[i]?.minQty ?? '', t[i]?.maxQty ?? '', t[i] ? Number(t[i].price) : '');
  for (const r of roles) {
    const rp = (roleBy[p.id + '|' + r.name] || [])[0];
    row.push(rp ? Number(rp.price) : '', rp ? rp.minQty : '', rp ? (rp.isActive ? 'yes' : 'no') : '');
  }
  return row;
});

const ws = X.utils.aoa_to_sheet([head, ...rows]);
ws['!cols'] = head.map((h, i) => ({ wch: i === 15 ? 60 : i === 0 ? 38 : i === 2 || i === 3 ? 40 : Math.min(Math.max(h.length + 2, 12), 28) }));
ws['!freeze'] = { xSplit: 3, ySplit: 1 };
ws['!views'] = [{ state: 'frozen', xSplit: 3, ySplit: 1 }];
ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: head.length - 1 } }) };

const help = [['How to use this sheet'], [''],
  ['1. Edit any cell on the Products sheet. Keep the column headings exactly as they are.'],
  ['2. To ADD a product: add a new row, leave "Product ID" empty, and fill at least Title, Unit Price, MOQ, Inventory and Status.'],
  ['3. Existing products are matched by Product ID (or SKU if the ID is empty). Do not edit the Product ID.'],
  ['4. Categories: use names from the Categories sheet, separated by commas. The first one is the main category.'],
  ['5. Tier prices: up to 3 tiers. Min Qty and Price are required for a tier; Max Qty is optional. Clear all three cells to remove a tier.'],
  ['6. Role prices: each role has Price, Min Qty and Active. Clear the Price cell to remove that role price. Admin has no role price.'],
  ['7. Variants and images are not part of this sheet; they are left untouched.'],
  ['8. Save as .xlsx and upload it via Admin > Products > Bulk Upload (after the importer update is deployed).'], [''],
  ['Roles in this sheet: ' + roles.map((r) => r.label).join(', ')]];
const wsh = X.utils.aoa_to_sheet(help); wsh['!cols'] = [{ wch: 130 }];
const wsc = X.utils.aoa_to_sheet([['Category', 'Handle', 'Active'], ...d.categories.map((c) => [c.name, c.handle, c.isActive ? 'yes' : 'no'])]);
wsc['!cols'] = [{ wch: 36 }, { wch: 36 }, { wch: 8 }];

const wb = X.utils.book_new();
X.utils.book_append_sheet(wb, ws, 'Products');
X.utils.book_append_sheet(wb, wsh, 'Instructions');
X.utils.book_append_sheet(wb, wsc, 'Categories');
const out = path.join(desk, 'wholesalecenter_catalog_2026-10-20.xlsx');
X.writeFile(wb, out);
console.log(out, rows.length, 'rows,', head.length, 'columns');
