-- Discounts now come off before GST; wallet money becomes a payment of its own.
ALTER TABLE "Order" ADD COLUMN     "taxableAmount" DECIMAL(12,2),
ADD COLUMN     "walletAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;

ALTER TABLE "OrderItem" ADD COLUMN     "discountPercent" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- Wallet money used to be added into discountAmount; move it to walletAmount (the amount is in the order notes).
UPDATE "Order"
SET "walletAmount" = CAST(substring("notes" from 'Paid ₹([0-9]+(?:\.[0-9]+)?) from wallet money') AS DECIMAL(12,2)),
    "discountAmount" = GREATEST(0, COALESCE("discountAmount", 0) - CAST(substring("notes" from 'Paid ₹([0-9]+(?:\.[0-9]+)?) from wallet money') AS DECIMAL(12,2)))
WHERE "notes" ~ 'Paid ₹[0-9]+(\.[0-9]+)? from wallet money';
