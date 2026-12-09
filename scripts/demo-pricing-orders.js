// Places real orders as the demo users and compares the order totals with the cart summary the shopper saw;
// also checks that role-targeted rules are enforced when the order is placed (not just in the cart).
const root = 'E:/wholesale/apps/backend';
require(root + '/node_modules/dotenv').config({ path: root + '/.env' });
const { PrismaClient } = require(root + '/node_modules/@prisma/client');
const prisma = new PrismaClient();
const API = 'http://localhost:3000/api/v1';
const r2 = (n) => Math.round(n * 100) / 100;
async function http(method, url, token, body) {
  const res = await fetch(API + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const t = await res.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: res.status, data: d };
}
const address = { fullName: 'Demo Buyer', phone: '9000000000', street: '1 Demo Street', city: 'Jaipur', state: 'Rajasthan', zip: '302001', country: 'India' };

(async () => {
  const prods = await prisma.product.findMany({ where: { sku: { startsWith: 'DEMO-' } } });
  const P = Object.fromEntries(prods.map((p) => [p.sku, p]));
  for (const roleName of ['retailer', 'wholesaler', 'distributor']) {
    console.log(`\n=== ${roleName.toUpperCase()} ===`);
    const login = await http('POST', '/auth/login', '', { email: `demo.${roleName}@demo.test`, password: 'Demo@12345' });
    const token = login.data.accessToken; const userId = login.data.user.id;
    await prisma.cartItem.deleteMany({ where: { cart: { userId } } });

    // (1) normal order: compare summary vs placed order
    const qtyA = { retailer: 20, wholesaler: 60, distributor: 120 }[roleName];
    for (const [sku, q] of [['DEMO-A', qtyA], ['DEMO-C', 40]]) {
      const add = await http('POST', '/cart', token, { productId: P[sku].id, quantity: q });
      if (add.status >= 300) console.log('  add failed', sku, q, JSON.stringify(add.data).slice(0, 120));
    }
    const cartRes = await http('GET', '/cart', token);
    const sum = (await http('GET', '/cart/summary?state=Rajasthan&paymentMethod=BANK_TRANSFER', token)).data.summary;
    const order = await http('POST', '/orders', token, { cartId: cartRes.data.cart.id, shippingAddress: address, paymentMethod: 'BANK_TRANSFER' });
    const o = order.data.order;
    if (!o) { console.log('  order failed', order.status, JSON.stringify(order.data).slice(0, 200)); continue; }
    const same = (a, b) => Math.abs(Number(a) - Number(b)) < 0.01;
    console.log(`  summary: subtotal ${sum.subtotal} discount ${r2(sum.discount)} tax ${r2(sum.tax)} shipping ${sum.shipping} total ${r2(sum.total)}`);
    console.log(`  order  : subtotal ${o.subtotal} discount ${r2(o.discountAmount)} tax ${r2(o.taxAmount)} shipping ${o.shippingAmount} total ${r2(o.totalAmount)}`);
    console.log('  ', ['subtotal', 'tax', 'shipping', 'total'].every((k) => same(k === 'tax' ? sum.tax : sum[k], k === 'tax' ? o.taxAmount : k === 'shipping' ? o.shippingAmount : o[k === 'total' ? 'totalAmount' : k])) ? 'MATCH' : 'MISMATCH (summary vs order; summary does not include payment-method offers)');
    console.log('  items:', o.items.map((i) => `${i.product.title.slice(0, 12)} ${i.quantity} x ${i.unitPrice}`).join(' | '));

    // (2) a retailer must not be able to order DEMO-E even if it is already sitting in the cart
    await prisma.cartItem.deleteMany({ where: { cart: { userId } } });
    const cart = await prisma.cart.findFirst({ where: { userId } });
    await prisma.cartItem.create({ data: { cartId: cart.id, productId: P['DEMO-E'].id, quantity: 5, unitPrice: 300 } });
    const blocked = await http('POST', '/orders', token, { cartId: cart.id, shippingAddress: address, paymentMethod: 'BANK_TRANSFER' });
    const expectBlocked = roleName === 'retailer';
    console.log(`  DEMO-E (non-purchasable for retailers) at order time: HTTP ${blocked.status} ${expectBlocked ? (blocked.status >= 400 ? 'OK blocked' : 'BUG: retailer was allowed to order it') : (blocked.status < 300 ? 'OK allowed' : 'unexpected block ' + JSON.stringify(blocked.data).slice(0, 100))}`);
    await prisma.cartItem.deleteMany({ where: { cart: { userId } } });
  }
})().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
