ALTER TABLE "Order" ADD COLUMN "couponId" TEXT;

-- Open orders placed before this column existed: take the coupon from the note written at checkout.
UPDATE "Order" o SET "couponId" = c."id" FROM "Coupon" c
WHERE o."status" NOT IN ('CANCELLED', 'REFUNDED') AND position('Coupon ' || c."code" || ' applied (-' in o."notes") > 0;
