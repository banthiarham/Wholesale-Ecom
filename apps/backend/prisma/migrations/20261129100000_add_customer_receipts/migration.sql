-- Payment methods (built-ins seeded; admins can add more)
CREATE TABLE "PaymentMethod" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentMethod_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PaymentMethod_code_key" ON "PaymentMethod"("code");
INSERT INTO "PaymentMethod" ("id", "code", "label", "isSystem", "sortOrder") VALUES
  (gen_random_uuid()::text, 'BANK_TRANSFER', 'Bank Transfer', true, 1),
  (gen_random_uuid()::text, 'UPI', 'UPI', true, 2),
  (gen_random_uuid()::text, 'CASH', 'Cash', true, 3),
  (gen_random_uuid()::text, 'CHEQUE', 'Cheque', true, 4),
  (gen_random_uuid()::text, 'CARD', 'Card', true, 5),
  (gen_random_uuid()::text, 'OTHER', 'Other', true, 6);

-- Receipt numbers: RCT-000001, RCT-000002, ...
CREATE SEQUENCE "CustomerReceipt_number_seq" START 1;

CREATE TABLE "CustomerReceipt" (
    "id" TEXT NOT NULL,
    "receiptNumber" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "proofUrl" TEXT,
    "proofName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "reversedAt" TIMESTAMP(3),
    "reversedBy" TEXT,
    "reverseReason" TEXT,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CustomerReceipt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CustomerReceipt_receiptNumber_key" ON "CustomerReceipt"("receiptNumber");
CREATE INDEX "CustomerReceipt_userId_idx" ON "CustomerReceipt"("userId");
CREATE INDEX "CustomerReceipt_status_idx" ON "CustomerReceipt"("status");
CREATE INDEX "CustomerReceipt_receivedAt_idx" ON "CustomerReceipt"("receivedAt");
ALTER TABLE "CustomerReceipt" ADD CONSTRAINT "CustomerReceipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentReceipt" ADD COLUMN "customerReceiptId" TEXT;
CREATE INDEX "PaymentReceipt_customerReceiptId_idx" ON "PaymentReceipt"("customerReceiptId");
ALTER TABLE "PaymentReceipt" ADD CONSTRAINT "PaymentReceipt_customerReceiptId_fkey" FOREIGN KEY ("customerReceiptId") REFERENCES "CustomerReceipt"("id") ON DELETE SET NULL ON UPDATE CASCADE;
