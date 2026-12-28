-- AlterEnum
ALTER TYPE "DynamicRuleType" ADD VALUE 'CART_VALUE_FREE_PRODUCT';

-- AlterTable
ALTER TABLE "LoyaltyAccount" ADD COLUMN     "loyaltyPeriod" TEXT,
ADD COLUMN     "loyaltyPeriodStart" TIMESTAMP(3),
ADD COLUMN     "loyaltyProgram" TEXT;

-- AlterTable
ALTER TABLE "LoyaltyRewardClaim" ADD COLUMN     "periodKey" TEXT,
ADD COLUMN     "tierName" TEXT,
ADD COLUMN     "tierRewardId" TEXT;

-- AlterTable
ALTER TABLE "Role" ADD COLUMN     "loyaltyPeriod" TEXT,
ADD COLUMN     "loyaltyPeriodStart" TIMESTAMP(3),
ADD COLUMN     "loyaltyProgram" TEXT NOT NULL DEFAULT 'PERMANENT';

-- CreateTable
CREATE TABLE "LoyaltyTierReward" (
    "id" TEXT NOT NULL,
    "roleId" TEXT,
    "userId" TEXT,
    "tierName" TEXT NOT NULL,
    "title" TEXT,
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

    CONSTRAINT "LoyaltyTierReward_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LoyaltyTierReward_roleId_idx" ON "LoyaltyTierReward"("roleId");

-- CreateIndex
CREATE INDEX "LoyaltyTierReward_userId_idx" ON "LoyaltyTierReward"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "LoyaltyRewardClaim_tierRewardId_userId_periodKey_key" ON "LoyaltyRewardClaim"("tierRewardId", "userId", "periodKey");

-- AddForeignKey
ALTER TABLE "LoyaltyTierReward" ADD CONSTRAINT "LoyaltyTierReward_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyTierReward" ADD CONSTRAINT "LoyaltyTierReward_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyTierReward" ADD CONSTRAINT "LoyaltyTierReward_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyRewardClaim" ADD CONSTRAINT "LoyaltyRewardClaim_tierRewardId_fkey" FOREIGN KEY ("tierRewardId") REFERENCES "LoyaltyTierReward"("id") ON DELETE SET NULL ON UPDATE CASCADE;

