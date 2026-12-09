-- One-off: change both items of a single order from qty 5 to qty 10.
-- Order 8acdbac3-534a-42af-ba2a-36753e1bcdcd (shown as #fe9edeaa-0e99-4a74-a341-3fbad747b6c2)
--
-- What it does, in ONE transaction:
--   1. OrderItem: quantity 5 -> 10, totalPrice = unitPrice * 10
--   2. Order: subtotal / cgst / sgst / igst / taxAmount scaled by new/old subtotal,
--      roundOffAmount + totalAmount recalculated (rounded to whole rupee, like the site does)
--   3. Payment.amount (COD, still PENDING) set to the new total
--   4. Product.reservedQuantity +5 each (the site reserves stock at order time and only
--      deducts inventoryQuantity when the order is shipped) + an InventoryLog row each
--   The invoice reads these stored order values, so it needs no separate change.
--
-- It ABORTS (nothing changed) if the order is not exactly as expected, or if there is not
-- enough free stock for the extra 5 units of either product.
--
-- It ends with ROLLBACK so a first run is a dry run: read the before/after output, then
-- change the last line to COMMIT; and run it again.
--
-- Run on the server (or through your SSH tunnel):
--   psql "postgresql://wholesalex:<PASSWORD>@127.0.0.1:15432/wholesalex" -f change-order-qty.sql
-- Take a backup first (see docs/deploy-vps.md, "Backups").

\set ON_ERROR_STOP on
\set oid '8acdbac3-534a-42af-ba2a-36753e1bcdcd'

BEGIN;

\echo === BEFORE ===
SELECT o."status", o."subtotal", o."cgstAmount", o."sgstAmount", o."igstAmount", o."taxAmount",
       o."shippingAmount", o."discountAmount", o."roundOffAmount", o."totalAmount"
FROM "Order" o WHERE o.id = :'oid';
SELECT oi.id, p.sku, oi."quantity", oi."unitPrice", oi."totalPrice", oi."variantId",
       p."inventoryQuantity", p."reservedQuantity"
FROM "OrderItem" oi JOIN "Product" p ON p.id = oi."productId"
WHERE oi."orderId" = :'oid' ORDER BY p.sku;

-- Safety checks
DO $$
DECLARE
  oid text := '8acdbac3-534a-42af-ba2a-36753e1bcdcd';
  r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Order" WHERE id = oid AND "status" IN ('PROCESSING','PENDING','CONFIRMED')) THEN
    RAISE EXCEPTION 'Order not found or not in an editable status';
  END IF;
  IF (SELECT count(*) FROM "OrderItem" WHERE "orderId" = oid) <> 2 THEN
    RAISE EXCEPTION 'Expected exactly 2 order items';
  END IF;
  IF EXISTS (SELECT 1 FROM "OrderItem" WHERE "orderId" = oid AND ("quantity" <> 5 OR "variantId" IS NOT NULL)) THEN
    RAISE EXCEPTION 'An item is not qty 5, or is a variant item - script not written for that';
  END IF;
  IF (SELECT "subtotal" FROM "Order" WHERE id = oid) <> (SELECT sum("totalPrice") FROM "OrderItem" WHERE "orderId" = oid) THEN
    RAISE EXCEPTION 'Order subtotal does not equal the sum of its items (discount/other adjustments?) - stop and check';
  END IF;
  FOR r IN SELECT p.sku, p."inventoryQuantity" - p."reservedQuantity" AS free
           FROM "OrderItem" oi JOIN "Product" p ON p.id = oi."productId" WHERE oi."orderId" = oid LOOP
    IF r.free < 5 THEN
      RAISE EXCEPTION 'Not enough free stock for % (free: %, need 5 more)', r.sku, r.free;
    END IF;
  END LOOP;
END $$;

-- 1. Items -> qty 10
UPDATE "OrderItem" SET "quantity" = 10, "totalPrice" = "unitPrice" * 10 WHERE "orderId" = :'oid';

-- 2. Order amounts
WITH o AS (
  SELECT id, "subtotal" AS old_sub,
         (SELECT sum("totalPrice") FROM "OrderItem" WHERE "orderId" = :'oid') AS new_sub
  FROM "Order" WHERE id = :'oid'
), calc AS (
  SELECT o.id, o.new_sub,
         round(coalesce(x."cgstAmount",0) * o.new_sub / o.old_sub, 2) AS cgst,
         round(coalesce(x."sgstAmount",0) * o.new_sub / o.old_sub, 2) AS sgst,
         round(coalesce(x."igstAmount",0) * o.new_sub / o.old_sub, 2) AS igst,
         coalesce(x."shippingAmount",0) AS ship,
         coalesce(x."discountAmount",0) AS disc
  FROM o JOIN "Order" x ON x.id = o.id
), calc2 AS (
  SELECT *, cgst + sgst + igst AS tax,
         greatest(0, new_sub - disc) + cgst + sgst + igst + ship AS raw_total
  FROM calc
)
UPDATE "Order" t SET
  "subtotal" = c.new_sub,
  "cgstAmount" = c.cgst, "sgstAmount" = c.sgst, "igstAmount" = c.igst,
  "taxAmount" = c.tax,
  "totalAmount" = round(c.raw_total),
  "roundOffAmount" = round(c.raw_total) - c.raw_total,
  "updatedAt" = now()
FROM calc2 c WHERE t.id = c.id;

-- 3. Payment amount follows the new total
UPDATE "Payment" SET "amount" = (SELECT "totalAmount" FROM "Order" WHERE id = :'oid'), "updatedAt" = now()
WHERE "orderId" = :'oid';

-- 4. Stock: reserve 5 more of each product, with an audit row
INSERT INTO "InventoryLog" (id, "productId", "type", "quantity", "previousQty", "newQty", "reason", "referenceId", "referenceType")
SELECT gen_random_uuid(), p.id, 'RESERVED', 5, p."inventoryQuantity", p."inventoryQuantity",
       'Order quantity changed 5 -> 10 (manual)', :'oid', 'ORDER'
FROM "OrderItem" oi JOIN "Product" p ON p.id = oi."productId" WHERE oi."orderId" = :'oid';

UPDATE "Product" p SET "reservedQuantity" = p."reservedQuantity" + 5, "updatedAt" = now()
WHERE p.id IN (SELECT "productId" FROM "OrderItem" WHERE "orderId" = :'oid');

\echo === AFTER (expect subtotal 5890, tax ~1060.20, total 6950) ===
SELECT o."subtotal", o."cgstAmount", o."sgstAmount", o."igstAmount", o."taxAmount",
       o."shippingAmount", o."discountAmount", o."roundOffAmount", o."totalAmount",
       (SELECT "amount" FROM "Payment" WHERE "orderId" = o.id) AS payment_amount
FROM "Order" o WHERE o.id = :'oid';
SELECT p.sku, oi."quantity", oi."unitPrice", oi."totalPrice", p."inventoryQuantity", p."reservedQuantity"
FROM "OrderItem" oi JOIN "Product" p ON p.id = oi."productId"
WHERE oi."orderId" = :'oid' ORDER BY p.sku;

-- Dry run by default. After checking the AFTER output, change ROLLBACK to COMMIT and re-run.
ROLLBACK;
