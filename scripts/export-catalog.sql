-- Read-only: dumps products, tier prices, role prices, roles and categories as one JSON document.
SELECT json_build_object(
 'products', (SELECT coalesce(json_agg(row_to_json(p)),'[]'::json) FROM (
    SELECT pr."id", pr."title", pr."handle", pr."sku", pr."description", pr."moq", pr."unitPrice", pr."compareAtPrice",
           pr."status", pr."inventoryQuantity", pr."allowBackorder", pr."manageInventory", pr."vendorName",
           pr."companyName", pr."sizeGb", pr."tags", pr."hasVariants", pr."categoryId",
           (SELECT json_agg(c."name" ORDER BY (c."id" = pr."categoryId") DESC, c."name")
              FROM "_ProductCategories" pc JOIN "Category" c ON c."id" = pc."A" WHERE pc."B" = pr."id") AS "categoryNames"
    FROM "Product" pr ORDER BY pr."title") p),
 'tierPrices', (SELECT coalesce(json_agg(row_to_json(t)),'[]'::json) FROM (
    SELECT "productId","minQty","maxQty","price" FROM "TierPrice" ORDER BY "productId","minQty") t),
 'rolePrices', (SELECT coalesce(json_agg(row_to_json(r)),'[]'::json) FROM (
    SELECT rp."productId", ro."name" AS "roleName", ro."label" AS "roleLabel", rp."minQty", rp."price", rp."isActive"
    FROM "RolePrice" rp JOIN "Role" ro ON ro."id" = rp."roleId" ORDER BY rp."productId", ro."name", rp."minQty") r),
 'roles', (SELECT coalesce(json_agg(row_to_json(x)),'[]'::json) FROM (SELECT "name","label","isSystem" FROM "Role" ORDER BY "name") x),
 'categories', (SELECT coalesce(json_agg(row_to_json(c)),'[]'::json) FROM (SELECT "name","handle","isActive" FROM "Category" ORDER BY "name") c)
);
