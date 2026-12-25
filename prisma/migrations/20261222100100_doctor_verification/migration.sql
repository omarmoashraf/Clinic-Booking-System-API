-- Doctor verification (see docs/adr/0004-doctor-verification.md).
--
-- Self-registered doctors start unverified (verified_at IS NULL) and stay
-- hidden from the public directory until an admin verifies them.
ALTER TABLE "Doctor" ADD COLUMN "verified_at" TIMESTAMPTZ(6);

-- Doctors that existed before this migration were already public and
-- bookable. Backfill them as verified so the deployment changes nothing for
-- existing accounts; only new registrations go through verification.
UPDATE "Doctor" SET "verified_at" = "created_at" WHERE "verified_at" IS NULL;
