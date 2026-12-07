// Logs in as each demo user (see demo-pricing-data.js) and checks prices, MOQs, tiers and dynamic rules over the API.
const root = 'E:/wholesale/apps/backend';
require(root + '/node_modules/dotenv').config({ path: root + '/.env' });
const { PrismaClient } = require(root + '/node_modules/@prisma/client');
const prisma = new PrismaClient();
const API = 'http://localhost:3000/api/v1';

const results = [];
const check = (area, label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push({ ok, area, label, got, want });
  if (!ok) console.log(`  FAIL [${area}] ${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};
const r2 = (n) => Math.round(n * 100) / 100;
// DELETE /cart removes one item by id, so empty the cart straight in the database between scenarios.
const clear = (userId) => prisma.cartItem.deleteMany({ where: { cart: { userId } } });

async function http(method, url, token, body) {
  const res = await fetch(API + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

(async () => {
  const roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.name, r]));
  const prods = await prisma.product.findMany({ where: { sku: { startsWith: 'DEMO-' } }, include: { tierPrices: true, variants: true } });
  const P = Object.fromEntries(prods.map((p) => [p.sku, p]));
  const rolePrices = await prisma.rolePrice.findMany({ where: { productId: { in: prods.map((p) => p.id) } } });
  const contracts = await prisma.contractPrice.findMany({ where: { productId: { in: prods.map((p) => p.id) } } });

  // Independent model of what a buyer should be charged / allowed.
  const model = (roleName, userId, prod, qty, variant) => {
    const rows = rolePrices.filter((r) => r.productId === prod.id && r.roleId === roles[roleName].id && r.isActive).sort((a, b) => a.minQty - b.minQty);
    const base = Number(variant ? variant.price : prod.unitPrice);
    const scale = variant && Number(prod.unitPrice) > 0 ? base / Number(prod.unitPrice) : 1;
    const moq = rows.length && rows[0].minQty > 1 ? rows[0].minQty : prod.moq;
    let price = base, rule = 'base';
    const contract = !variant && contracts.find((c) => c.productId === prod.id && c.userId === userId);
    const roleTier = [...rows].sort((a, b) => b.minQty - a.minQty).find((r) => qty >= r.minQty);
    const prodTier = variant ? null : [...prod.tierPrices].filter((t) => qty >= t.minQty && (!t.maxQty || qty <= t.maxQty)).sort((a, b) => b.minQty - a.minQty)[0];
    if (contract && qty >= contract.minQty) { price = Number(contract.price); rule = 'contract'; }
    else if (roleTier) { price = r2(Number(roleTier.price) * scale); rule = 'role'; }
    else if (prodTier) { price = Number(prodTier.price); rule = 'tier'; }
    return { price, rule, moq };
  };

  for (const roleName of ['retailer', 'wholesaler', 'distributor']) {
    console.log(`\n=== ${roleName.toUpperCase()} ===`);
    const email = `demo.${roleName}@demo.test`;
    const login = await http('POST', '/auth/login', null, { email, password: 'Demo@12345' });
    const token = login.data?.accessToken || login.data?.access_token || login.data?.token;
    check('login', `${roleName} can log in`, !!token, true);
    if (!token) { console.log('  login response', JSON.stringify(login.data).slice(0, 200)); continue; }
    const me = login.data.user;
    check('login', `${roleName} effectiveRole`, me?.effectiveRole, roleName);
    const userId = me.id;

    // 1) Price engine at a grid of quantities
    const grid = [1, 2, 4, 5, 9, 10, 19, 20, 49, 50, 99, 100, 199, 200, 299, 300, 499, 500];
    for (const sku of ['DEMO-A', 'DEMO-B', 'DEMO-C', 'DEMO-D', 'DEMO-E', 'DEMO-F']) {
      const prod = P[sku];
      for (const q of grid) {
        const r = await http('GET', `/pricing/calculate?productId=${prod.id}&quantity=${q}`, token);
        const m = model(roleName, userId, prod, q);
        // below the buyer's MOQ the order can't happen; still the engine must not charge a role price it hasn't unlocked
        check('price', `${sku} qty ${q} finalPrice`, r2(r.data.finalPrice), m.price);
        check('price', `${sku} qty ${q} rule`, r.data.appliedRule, m.rule);
        if (q === 1) check('moq', `${sku} roleMoq reported`, r.data.roleMoq ?? null, m.moq > 1 && m.moq !== prod.moq ? m.moq : (m.moq > 1 && rolePrices.some((x) => x.productId === prod.id && x.roleId === roles[roleName].id) ? m.moq : null));
      }
    }
    // variants product
    for (const v of P['DEMO-G'].variants) {
      for (const q of [1, 2, 4, 5, 6]) {
        const r = await http('GET', `/pricing/calculate?productId=${P['DEMO-G'].id}&quantity=${q}&variantId=${v.id}`, token);
        const m = model(roleName, userId, P['DEMO-G'], q, v);
        check('price', `DEMO-G ${v.sku} qty ${q}`, r2(r.data.finalPrice), m.price);
      }
    }

    // 2) Cart: MOQ enforcement, price at MOQ and across tier boundaries
    for (const sku of ['DEMO-A', 'DEMO-B', 'DEMO-C', 'DEMO-D', 'DEMO-E']) {
      const prod = P[sku];
      const m1 = model(roleName, userId, prod, 1);
      const moq = m1.moq;
      await clear(userId);
      if (moq > 1) {
        const bad = await http('POST', '/cart', token, { productId: prod.id, quantity: moq - 1 });
        check('moq', `${sku}: adding ${moq - 1} (below MOQ ${moq}) is rejected`, bad.status >= 400, true);
      }
      const add = await http('POST', '/cart', token, { productId: prod.id, quantity: moq });
      const blocked = sku === 'DEMO-E' && roleName === 'retailer';
      if (blocked) { check('rules', `${sku}: non-purchasable for retailer blocks add-to-cart`, add.status >= 400, true); continue; }
      check('moq', `${sku}: adding exactly MOQ ${moq} works`, add.status < 300, true);
      if (add.status >= 300) { console.log('   ', JSON.stringify(add.data).slice(0, 160)); continue; }
      const line = add.data.cart.items.find((i) => i.productId === prod.id);
      check('cart', `${sku} @${moq} unit price in cart`, r2(Number(line.unitPrice)), model(roleName, userId, prod, moq).price);
      for (const q of [moq + 1, 10, 20, 50, 100, 300].filter((x) => x >= moq)) {
        const up = await http('PUT', '/cart', token, { itemId: line.id, quantity: q });
        if (up.status >= 300) { console.log(`    update ${sku} to ${q}:`, up.status, JSON.stringify(up.data).slice(0, 120)); continue; }
        const l2 = up.data.cart.items.find((i) => i.productId === prod.id);
        check('cart', `${sku} update to ${q}: unit price`, r2(Number(l2.unitPrice)), model(roleName, userId, prod, q).price);
      }
      const below = await http('PUT', '/cart', token, { itemId: line.id, quantity: Math.max(1, moq - 1) });
      if (moq > 1) check('moq', `${sku}: lowering cart qty below MOQ is rejected`, below.status >= 400, true);
    }

    // 3) Dynamic rules through the cart summary
    await clear(userId);
    const addB = await http('POST', '/cart', token, { productId: P['DEMO-B'].id, quantity: Math.max(10, model(roleName, userId, P['DEMO-B'], 1).moq) });
    if (!addB.data?.cart) console.log('   add DEMO-B failed', addB.status, JSON.stringify(addB.data).slice(0, 150));
    const sumB = (await http('GET', '/cart/summary?state=Rajasthan', token)).data.summary;
    const unitB = model(roleName, userId, P['DEMO-B'], 10).price;
    const lineB = sumB.lines[0];
    console.log(`  DEMO-B x${addB.data?.cart?.items?.[0]?.quantity}: unit ${unitB}, rule discount lines:`, JSON.stringify(lineB).slice(0, 220));
    check('rules', 'DEMO-B 5% product discount applies', r2(Number(lineB.offerDiscount ?? 0)), r2(unitB * 0.05 * addB.data.cart.items[0].quantity));

    await clear(userId);
    await http('POST', '/cart', token, { productId: P['DEMO-C'].id, quantity: 100 });
    const sumC = (await http('GET', '/cart/summary?state=Rajasthan', token)).data.summary;
    console.log('  DEMO-C x100 summary:', JSON.stringify({ subtotal: sumC.subtotal, qtySavings: sumC.qtySavings, productSavings: sumC.productSavings, tax: sumC.tax, shipping: sumC.shipping, total: sumC.total }));
    check('rules', 'DEMO-C 100 units: 8% quantity discount', r2(sumC.qtySavings), r2(model(roleName, userId, P['DEMO-C'], 100).price * 100 * 0.08));

    await clear(userId);
    const maxAdd = await http('POST', '/cart', token, { productId: P['DEMO-D'].id, quantity: 151 });
    const dMoq = model(roleName, userId, P['DEMO-D'], 1).moq;
    check('rules', 'DEMO-D 151 units rejected by max-qty-150 rule', maxAdd.status >= 400, true);
    if (maxAdd.status < 400) console.log('   max qty rule did not block:', JSON.stringify(maxAdd.data).slice(0, 120));

    // hidden price / visibility as the storefront would see them
    const ev = await http('POST', '/rules/evaluate', token, { cartItems: [{ productId: P['DEMO-F'].id, quantity: 1, unitPrice: 400 }, { productId: P['DEMO-E'].id, quantity: 1, unitPrice: 300 }], subtotal: 700 });
    const res = ev.data.result || {};
    check('rules', 'DEMO-F price hidden only for retailer', (res.hiddenPrices || []).includes(P['DEMO-F'].id), roleName === 'retailer');
    check('rules', 'DEMO-E non-purchasable only for retailer', (res.nonPurchasable || []).some((n) => n.productId === P['DEMO-E'].id), roleName === 'retailer');
    await clear(userId);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nChecks: ${results.length}, passed ${results.length - failed.length}, failed ${failed.length}`);
  const byArea = {};
  for (const r of results) { byArea[r.area] ??= { pass: 0, fail: 0 }; byArea[r.area][r.ok ? 'pass' : 'fail']++; }
  console.log(JSON.stringify(byArea));
})().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
