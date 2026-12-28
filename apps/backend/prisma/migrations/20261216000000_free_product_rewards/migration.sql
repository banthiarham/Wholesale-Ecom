-- Free-product loyalty rewards go into the cart at Rs 0 and are used up by the first order placed with them.
ALTER TABLE "LoyaltyRewardClaim" ADD COLUMN     "orderId" TEXT,
ADD COLUMN     "productId" TEXT,
ADD COLUMN     "quantity" INTEGER,
ADD COLUMN     "usedAt" TIMESTAMP(3),
ADD COLUMN     "variantId" TEXT;

-- "Product at a special discount" rewards are no longer offered (a coupon does that job).
-- A 100%-off one is a free product; any other one is paused. Rewards already claimed keep their coupon.
UPDATE "LoyaltyMilestone" SET "rewardType" = 'FREE_PRODUCT', "value" = NULL, "valueType" = NULL
  WHERE "rewardType" = 'DISCOUNTED_PRODUCT' AND "valueType" = 'PERCENT' AND "value" >= 100;
UPDATE "LoyaltyMilestone" SET "isActive" = false WHERE "rewardType" = 'DISCOUNTED_PRODUCT';
