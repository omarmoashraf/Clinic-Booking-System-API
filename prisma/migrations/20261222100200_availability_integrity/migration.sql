-- Availability data integrity (see docs/adr/0001-availability-history-and-consistency.md).

-- 1. Soft delete. A slot that appointment history points at can never be
--    physically deleted (FK ON DELETE RESTRICT), so "deleting" a slot now sets
--    deleted_at. Live slots are those with deleted_at IS NULL.
ALTER TABLE "Availability" ADD COLUMN "deleted_at" TIMESTAMPTZ(6);

-- 2. Appointment.doctor_id must equal its slot's doctor_id. The column is a
--    deliberate denormalization (it backs "my appointments" for doctors
--    without a join); a composite foreign key makes disagreement impossible.
--    Fails (and rolls back) if any existing row already disagrees.
CREATE UNIQUE INDEX "Availability_id_doctor_id_key" ON "Availability"("id", "doctor_id");

ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_availability_id_fkey";

ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_availability_id_doctor_id_fkey"
  FOREIGN KEY ("availability_id", "doctor_id")
  REFERENCES "Availability"("id", "doctor_id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- 3. No overlapping live slots for the same doctor. Previously only a
--    service-level check-then-insert, which two concurrent requests could
--    both pass. Half-open ranges '[)' keep adjacent slots (10:00-10:30 and
--    10:30-11:00) legal. Soft-deleted slots are excluded so a doctor can
--    recreate a slot in a removed time window. btree_gist provides the uuid
--    equality operator class; it is a trusted extension (PostgreSQL 13+), so
--    the database owner can create it without superuser rights.
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "Availability"
  ADD CONSTRAINT "Availability_no_overlap"
  EXCLUDE USING gist (
    "doctor_id" WITH =,
    tsrange("date" + "start_time", "date" + "end_time", '[)') WITH &&
  )
  WHERE ("deleted_at" IS NULL);
