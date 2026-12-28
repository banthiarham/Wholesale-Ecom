-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "priceManual" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ProductVariant" ADD COLUMN     "priceManual" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "RolePrice" ADD COLUMN     "priceManual" BOOLEAN NOT NULL DEFAULT false;

