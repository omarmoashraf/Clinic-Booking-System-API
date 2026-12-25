-- 1. Specialty names are unique case-insensitively ("Cardiology" and
--    "cardiology" are the same specialty). Replaces the case-sensitive unique
--    index. Prisma cannot express expression indexes, so this one lives here
--    as raw SQL. Fails (and rolls back) if existing names collide by case.
CREATE UNIQUE INDEX "Specialty_name_lower_key" ON "Specialty" (lower("name"));

DROP INDEX "Specialty_name_key";

-- 2. Backs the maintenance job that purges refresh tokens past expires_at.
CREATE INDEX "RefreshToken_expires_at_idx" ON "RefreshToken"("expires_at");
