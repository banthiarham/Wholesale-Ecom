-- One-off: set the current loyalty "Points" balance for 4 users (Admin > Loyalty > Points column).
-- Only LoyaltyAccount.points changes. lifetimePoints, tier and walletBalance are left alone.
-- An ADJUST row is added to LoyaltyTransaction for each user so the change is traceable.
--
-- Ends with ROLLBACK (dry run). Check the AFTER output, change the last line to COMMIT; and re-run.
-- Run on the server (or through your SSH tunnel), after a backup (docs/deploy-vps.md, "Backups"):
--   psql "postgresql://wholesalex:<PASSWORD>@127.0.0.1:15432/wholesalex" -f set-loyalty-points.sql

\set ON_ERROR_STOP on

BEGIN;

CREATE TEMP TABLE new_points (email text, pts int);
INSERT INTO new_points VALUES
  ('mayacomputers001@gmail.com', 305),
  ('newcomputerlife1@gmail.com',  70),
  ('mainpalsoni.123@gmail.com',   45),
  ('mananarora652@gmail.com',     28);

\echo === BEFORE ===
SELECT u.email, la.points, la."lifetimePoints", la.tier
FROM new_points n JOIN "User" u ON lower(u.email) = lower(n.email)
LEFT JOIN "LoyaltyAccount" la ON la."userId" = u.id ORDER BY u.email;

-- Safety: every email must exist and have a loyalty account
DO $$
BEGIN
  IF (SELECT count(*) FROM new_points n JOIN "User" u ON lower(u.email) = lower(n.email)
        JOIN "LoyaltyAccount" la ON la."userId" = u.id) <> 4 THEN
    RAISE EXCEPTION 'Expected 4 users with loyalty accounts - stop and check';
  END IF;
END $$;

-- Audit rows (delta = new - old), then the update
INSERT INTO "LoyaltyTransaction" (id, "accountId", "type", points, description)
SELECT gen_random_uuid(), la.id, 'ADJUST', n.pts - la.points, 'Manual points correction by admin'
FROM new_points n JOIN "User" u ON lower(u.email) = lower(n.email)
JOIN "LoyaltyAccount" la ON la."userId" = u.id;

UPDATE "LoyaltyAccount" la SET points = n.pts, "updatedAt" = now()
FROM new_points n JOIN "User" u ON lower(u.email) = lower(n.email)
WHERE la."userId" = u.id;

\echo === AFTER ===
SELECT u.email, la.points, la."lifetimePoints", la.tier
FROM new_points n JOIN "User" u ON lower(u.email) = lower(n.email)
JOIN "LoyaltyAccount" la ON la."userId" = u.id ORDER BY u.email;

-- Dry run by default. Change to COMMIT; once the AFTER output looks right.
ROLLBACK;
