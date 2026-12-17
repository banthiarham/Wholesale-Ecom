-- DropForeignKey
ALTER TABLE "LoyaltyRewardClaim" DROP CONSTRAINT "LoyaltyRewardClaim_milestoneId_fkey";

-- AlterTable
ALTER TABLE "LoyaltyRewardClaim" ALTER COLUMN "milestoneId" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "LoyaltyRewardClaim" ADD CONSTRAINT "LoyaltyRewardClaim_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "LoyaltyMilestone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

