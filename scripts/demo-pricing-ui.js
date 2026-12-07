// Logs in through the real login page as each demo user and prints what the storefront shows for the demo products.
const root = 'E:/wholesale';
require(root + '/apps/backend/node_modules/dotenv').config({ path: root + '/apps/backend/.env' });
const { PrismaClient } = require(root + '/apps/backend/node_modules/@prisma/client');
const { chromium } = require(root + '/node_modules/playwright');
const out = process.argv[2];
const BASE = 'http://localhost:3001';

(async () => {
  const prisma = new PrismaClient();
  const prods = await prisma.product.findMany({ where: { sku: { startsWith: 'DEMO-' } }, orderBy: { sku: 'asc' } });
  await prisma.$disconnect();
  const browser = await chromium.launch({ channel: 'chrome' });
  for (const roleName of ['retailer', 'wholesaler', 'distributor']) {
    console.log(`\n=================== ${roleName.toUpperCase()} ===================`);
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2500);
    // the footer has a newsletter email box too: use the login form's own fields
    await page.getByPlaceholder('you@example.com').fill(`demo.${roleName}@demo.test`);
    await page.locator('input[type=password]').first().fill('Demo@12345');
    await page.locator('input[type=password]').first().press('Enter');
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500);
    console.log('after login url:', page.url());

    for (const p of prods) {
      await page.goto(`${BASE}/products/${p.handle}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(1500);
      const info = await page.evaluate(() => {
        const text = document.body.innerText.split('\n').map((l) => l.trim()).filter(Boolean);
        const pick = (re) => text.filter((l) => re.test(l)).slice(0, 8);
        const qtyInput = document.querySelector('input[type=number]');
        return {
          prices: pick(/₹|Min quantity|Below|Contract|Retailer|Wholesaler|Distributor|not available|hidden|login to see/i),
          moqLines: pick(/Min\.? order|MOQ|Minimum/i),
          qty: qtyInput ? { value: qtyInput.value, min: qtyInput.min } : null,
        };
      });
      console.log(`\n-- ${p.sku} (${p.title.slice(0, 40)})`);
      console.log('   qty input:', JSON.stringify(info.qty));
      console.log('   price-ish:', JSON.stringify(info.prices));
      console.log('   moq-ish  :', JSON.stringify(info.moqLines));
      if (['DEMO-A', 'DEMO-E', 'DEMO-F'].includes(p.sku)) await page.screenshot({ path: `${out}/ui-${roleName}-${p.sku}.png` });
    }
    // listing cards
    await page.goto(`${BASE}/products?search=DEMO`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);
    const cards = await page.evaluate(() => document.body.innerText.split('\n').map((l) => l.trim()).filter((l) => /DEMO|₹|MOQ/.test(l)).slice(0, 60));
    console.log('\n-- listing (search DEMO):', JSON.stringify(cards));
    await page.screenshot({ path: `${out}/ui-${roleName}-list.png` });
    await ctx.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
