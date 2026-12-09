// Reorders the catalog workbook so its first 8 columns are the exact headers Bulk Edit uses.
const X = require('xlsx'), os = require('os'), path = require('path');
const file = path.join(os.homedir(), 'OneDrive', 'Desktop', 'wholesalecenter_catalog_2026-10-20.xlsx');
const wb = X.readFile(file);
const aoa = X.utils.sheet_to_json(wb.Sheets.Products, { header: 1, defval: '' });
const [oldHead, ...body] = aoa;
const rename = {
  'Product ID (do not edit)': 'id', 'SKU': 'sku', 'Product Title': 'title', 'Unit Price (Rs.)': 'unitPrice',
  'Compare At Price (Rs.)': 'compareAtPrice', 'MOQ': 'moq', 'Inventory Quantity': 'inventoryQuantity',
  'Status (PUBLISHED/DRAFT/ARCHIVED)': 'status',
};
const first = ['id', 'sku', 'title', 'unitPrice', 'compareAtPrice', 'moq', 'inventoryQuantity', 'status'];
const idxOf = (n) => oldHead.findIndex((h) => rename[h] === n);
const firstIdx = first.map(idxOf);
const rest = oldHead.map((_, i) => i).filter((i) => !firstIdx.includes(i));
const order = [...firstIdx, ...rest];
if (firstIdx.includes(-1)) throw new Error('missing column');
const newHead = order.map((i) => rename[oldHead[i]] || oldHead[i]);
const rows = body.map((r) => order.map((i) => r[i]));
const ws = X.utils.aoa_to_sheet([newHead, ...rows]);
ws['!cols'] = newHead.map((h) => ({ wch: h === 'id' ? 38 : h === 'title' ? 42 : h === 'Description' ? 60 : h === 'URL Handle' ? 40 : Math.min(Math.max(h.length + 2, 12), 30) }));
ws['!views'] = [{ state: 'frozen', xSplit: 3, ySplit: 1 }];
ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: newHead.length - 1 } }) };
wb.Sheets.Products = ws;
X.writeFile(wb, file);
console.log(newHead.slice(0, 12), rows.length, newHead.length);
