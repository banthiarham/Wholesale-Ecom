-- Loyalty per role: rupees per point and the default tier ladder for the role's users
ALTER TABLE "Role" ADD COLUMN     "loyaltyTiers" JSONB,
ADD COLUMN     "rupeesPerPoint" DECIMAL(12,2);
