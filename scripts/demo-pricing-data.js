// Creates (or resets) demo data for checking role-based pricing: 3 demo buyers (Retailer / Wholesaler /
// Distributor), 7 DEMO products with role prices, role MOQs, tiers, a contract price and dynamic rules.
// Safe to re-run: everything it makes is tagged "DEMO" and is rebuilt each time.
//   node scripts/demo-pricing-data.js            -> create / reset
//   node scripts/demo-pricing-data.js --remove   -> delete it all
const root = 'E:/wholesale/apps/backend';
require(root + '/node_modules/dotenv').config({ path: root + '/.env' });
const bcrypt = require(root + '/node_modules/bcrypt');
const { PrismaClient } = require(root + '/node_modules/@prisma/client');
const prisma = new PrismaClient();

const PASSWORD = 'Demo@12345';
const USERS = [
  { key: 'retailer', email: 'demo.retailer@demo.test', first: 'Demo', last: 'Retailer', enumRole: 'BUYER' },
  { key: 'wholesaler', email: 'demo.wholesaler@demo.test', first: 'Demo', last: 'Wholesaler', enumRole: 'BUYER' },
  { key: 'distributor', email: 'demo.distributor@demo.test', first: 'Demo', last: 'Distributor', enumRole: 'DISTRIBUTOR' },
];

// role price rows: [minQty, price]. The first row is the role's base price + minimum order quantity.
const PRODUCTS = [
  { sku: 'DEMO-A', title: 'DEMO A Earbuds (all roles, tiers)', price: 1000, moq: 2, tiers: [[10, null, 950], [50, null, 900]],
    role: { retailer: [[5, 960]], wholesaler: [[20, 880], [50, 850], [100, 820]], distributor: [[100, 800], [300, 770], [500, 740]] } },
  { sku: 'DEMO-B', title: 'DEMO B Power Bank (distributor only)', price: 2000, moq: 1, tiers: [],
    role: { distributor: [[10, 1700]] } },
  { sku: 'DEMO-C', title: 'DEMO C Cable (product tiers + quantity rule, no role price)', price: 100, moq: 10, tiers: [[20, null, 90]], role: {} },
  { sku: 'DEMO-D', title: 'DEMO D Charger (wholesaler price + max qty rule)', price: 500, moq: 1, tiers: [],
    role: { wholesaler: [[10, 450]] } },
  { sku: 'DEMO-E', title: 'DEMO E Gadget (not purchasable by retailers)', price: 300, moq: 1, tiers: [], role: { wholesaler: [[5, 270]] } },
  { sku: 'DEMO-F', title: 'DEMO F Gizmo (price hidden from retailers)', price: 400, moq: 1, tiers: [], role: {} },
  { sku: 'DEMO-G', title: 'DEMO G Phone (variants + role price)', price: 20000, moq: 1, tiers: [], variants: [['64GB', 20000], ['128GB', 25000]],
    role: { wholesaler: [[2, 18000]], distributor: [[5, 17000]] } },
];

async function remove() {
  const prods = await prisma.product.findMany({ where: { sku: { startsWith: 'DEMO-' } }, select: { id: true } });
  const ids = prods.map((p) => p.id);
  await prisma.cartItem.deleteMany({ where: { productId: { in: ids } } });
  await prisma.dynamicRule.deleteMany({ where: { name: { startsWith: 'DEMO ' } } });
  await prisma.product.deleteMany({ where: { id: { in: ids } } });
  const users = await prisma.user.findMany({ where: { email: { endsWith: '@demo.test' } }, select: { id: true } });
  for (const u of users) {
    const orders = await prisma.order.findMany({ where: { userId: u.id }, select: { id: true } });
    await prisma.orderItem.deleteMany({ where: { orderId: { in: orders.map((o) => o.id) } } });
    await prisma.order.deleteMany({ where: { userId: u.id } });
    await prisma.cart.deleteMany({ where: { userId: u.id } });
    await prisma.user.delete({ where: { id: u.id } }).catch((e) => console.log('kept user (has orders):', u.id, e.code));
  }
}

(async () => {
  await remove();
  if (process.argv.includes('--remove')) { console.log('Demo data removed'); return; }

  const roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.name, r]));
  const category = await prisma.category.findFirst({ where: { name: 'Audio' } });
  const hash = await bcrypt.hash(PASSWORD, 10);

  const users = {};
  for (const u of USERS) {
    users[u.key] = await prisma.user.create({
      data: {
        email: u.email, password: hash, firstName: u.first, lastName: u.last, phone: '9000000000',
        role: u.enumRole, roleId: roles[u.key].id, status: 'ACTIVE', emailVerified: true, phoneVerified: true,
        companyName: `Demo ${u.key} Co`, gstin: '08AAAAA0000A1Z5', state: 'Rajasthan', city: 'Jaipur', pincode: '302001',
      },
    });
  }

  const created = {};
  for (const p of PRODUCTS) {
    const prod = await prisma.product.create({
      data: {
        title: p.title, handle: p.sku.toLowerCase() + '-' + Date.now().toString(36), sku: p.sku, description: p.title,
        unitPrice: p.price, moq: p.moq, inventoryQuantity: 100000, status: 'PUBLISHED', categoryId: category?.id,
        hasVariants: !!p.variants,
        variantOptions: p.variants ? [{ name: 'Storage', values: p.variants.map((v) => v[0]) }] : undefined,
        tierPrices: { create: p.tiers.map(([minQty, maxQty, price]) => ({ minQty, maxQty, price })) },
      },
    });
    created[p.sku] = prod;
    if (p.variants) {
      for (const [i, [name, price]] of p.variants.entries()) {
        await prisma.productVariant.create({
          data: { productId: prod.id, sku: `${p.sku}-${name}`, options: { Storage: name }, optionsKey: name.toLowerCase(), price, inventoryQuantity: 100000, position: i },
        });
      }
    }
    for (const [roleName, rows] of Object.entries(p.role)) {
      for (const [minQty, price] of rows) {
        await prisma.rolePrice.create({ data: { productId: prod.id, roleId: roles[roleName].id, price, minQty, isActive: true } });
      }
    }
  }

  // Contract price: the distributor's negotiated price for DEMO-A from 200 units.
  await prisma.contractPrice.create({ data: { productId: created['DEMO-A'].id, userId: users.distributor.id, price: 700, minQty: 200, isActive: true } });

  const rule = (name, type, conditions, actions, priority) =>
    prisma.dynamicRule.create({ data: { name: `DEMO ${name}`, type, conditions, actions, priority, isActive: true } });
  await rule('5% off DEMO-B from 10 units', 'PRODUCT_DISCOUNT', { productIds: [created['DEMO-B'].id], minQty: 10 }, { discountType: 'PERCENTAGE', discountValue: 5 }, 20);
  await rule('Cable bulk discount', 'QUANTITY_BASED_DISCOUNT', { productIds: [created['DEMO-C'].id] }, { tiers: [{ minQty: 50, discountType: 'PERCENTAGE', discountValue: 4 }, { minQty: 100, discountType: 'PERCENTAGE', discountValue: 8 }] }, 21);
  await rule('Charger max 150', 'MAXIMUM_ORDER_QUANTITY', { productIds: [created['DEMO-D'].id] }, { maxQty: 150 }, 22);
  await rule('Gadget not for retailers', 'NON_PURCHASABLE', { productIds: [created['DEMO-E'].id], roleIds: ['retailer'] }, { message: 'Not available for retailers' }, 23);
  await rule('Gizmo price hidden from retailers', 'HIDDEN_PRICE', { productIds: [created['DEMO-F'].id], roleIds: ['retailer'] }, {}, 24);

  console.log('Demo data ready. Password for all demo users:', PASSWORD);
  console.log(USERS.map((u) => u.email).join('\n'));
  console.log(JSON.stringify(Object.fromEntries(Object.entries(created).map(([k, v]) => [k, v.id]))));
})().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
