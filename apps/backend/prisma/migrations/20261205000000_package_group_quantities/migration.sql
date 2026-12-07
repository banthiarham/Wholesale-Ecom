-- Package groups: let customers pick several products in a group, each in its own quantity.
ALTER TABLE "PackageGroup" ADD COLUMN "allowQuantity" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PackageGroup" ADD COLUMN "maxQuantity" INTEGER;
