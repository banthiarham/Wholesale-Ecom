-- AlterTable
ALTER TABLE "Coupon" ADD COLUMN     "productId" TEXT,
ADD COLUMN     "productQty" INTEGER,
ADD COLUMN     "userId" TEXT,
ADD COLUMN     "variantId" TEXT;

-- AlterTable
ALTER TABLE "LoyaltyAccount" ADD COLUMN     "tierThresholds" JSONB;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "costPrice" DECIMAL(12,2);

-- AlterTable
ALTER TABLE "ProductVariant" ADD COLUMN     "costPrice" DECIMAL(12,2);

-- CreateTable
CREATE TABLE "CategoryMargin" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "roleId" TEXT,
    "marginPercent" DECIMAL(7,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CategoryMargin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoyaltyMilestone" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT,
    "points" INTEGER NOT NULL,
    "repeat" BOOLEAN NOT NULL DEFAULT false,
    "rewardType" TEXT NOT NULL,
    "valueType" TEXT,
    "value" DECIMAL(12,2),
    "minOrderValue" DECIMAL(12,2),
    "productId" TEXT,
    "variantId" TEXT,
    "productQty" INTEGER NOT NULL DEFAULT 1,
    "validDays" INTEGER NOT NULL DEFAULT 90,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoyaltyMilestone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoyaltyRewardClaim" (
    "id" TEXT NOT NULL,
    "milestoneId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "occurrence" INTEGER NOT NULL,
    "couponId" TEXT,
    "walletAmount" DECIMAL(12,2),
    "summary" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoyaltyRewardClaim_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CategoryMargin_categoryId_idx" ON "CategoryMargin"("categoryId");

-- CreateIndex
CREATE INDEX "CategoryMargin_roleId_idx" ON "CategoryMargin"("roleId");

-- CreateIndex
CREATE INDEX "LoyaltyMilestone_userId_idx" ON "LoyaltyMilestone"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "LoyaltyRewardClaim_couponId_key" ON "LoyaltyRewardClaim"("couponId");

-- CreateIndex
CREATE INDEX "LoyaltyRewardClaim_userId_idx" ON "LoyaltyRewardClaim"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "LoyaltyRewardClaim_milestoneId_occurrence_key" ON "LoyaltyRewardClaim"("milestoneId", "occurrence");

-- CreateIndex
CREATE INDEX "Category_parentId_idx" ON "Category"("parentId");

-- CreateIndex
CREATE INDEX "Coupon_userId_idx" ON "Coupon"("userId");

-- AddForeignKey
ALTER TABLE "CategoryMargin" ADD CONSTRAINT "CategoryMargin_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CategoryMargin" ADD CONSTRAINT "CategoryMargin_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyMilestone" ADD CONSTRAINT "LoyaltyMilestone_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyMilestone" ADD CONSTRAINT "LoyaltyMilestone_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyRewardClaim" ADD CONSTRAINT "LoyaltyRewardClaim_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "LoyaltyMilestone"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyRewardClaim" ADD CONSTRAINT "LoyaltyRewardClaim_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "Coupon"("id") ON DELETE SET NULL ON UPDATE CASCADE;

