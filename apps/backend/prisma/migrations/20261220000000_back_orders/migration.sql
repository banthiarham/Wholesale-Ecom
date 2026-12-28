-- CreateEnum
CREATE TYPE "BackOrderStatus" AS ENUM ('REQUESTED', 'CONVERTED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "BackOrder" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "BackOrderStatus" NOT NULL DEFAULT 'REQUESTED',
    "note" TEXT,
    "adminComment" TEXT,
    "orderId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BackOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BackOrderItem" (
    "id" TEXT NOT NULL,
    "backOrderId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "quantity" INTEGER NOT NULL,
    "requestedUnitPrice" DECIMAL(12,2) NOT NULL,
    "title" TEXT NOT NULL,
    "variantLabel" TEXT,
    "sku" TEXT,

    CONSTRAINT "BackOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BackOrder_number_key" ON "BackOrder"("number");

-- CreateIndex
CREATE UNIQUE INDEX "BackOrder_orderId_key" ON "BackOrder"("orderId");

-- CreateIndex
CREATE INDEX "BackOrder_userId_idx" ON "BackOrder"("userId");

-- CreateIndex
CREATE INDEX "BackOrder_status_idx" ON "BackOrder"("status");

-- CreateIndex
CREATE INDEX "BackOrderItem_backOrderId_idx" ON "BackOrderItem"("backOrderId");

-- CreateIndex
CREATE INDEX "BackOrderItem_productId_idx" ON "BackOrderItem"("productId");

-- AddForeignKey
ALTER TABLE "BackOrder" ADD CONSTRAINT "BackOrder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BackOrder" ADD CONSTRAINT "BackOrder_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BackOrderItem" ADD CONSTRAINT "BackOrderItem_backOrderId_fkey" FOREIGN KEY ("backOrderId") REFERENCES "BackOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BackOrderItem" ADD CONSTRAINT "BackOrderItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BackOrderItem" ADD CONSTRAINT "BackOrderItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

