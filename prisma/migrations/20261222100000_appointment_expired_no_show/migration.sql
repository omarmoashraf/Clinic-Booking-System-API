-- Appointment lifecycle completion (see docs/adr/0002-appointment-lifecycle.md).
--
-- EXPIRED: a PENDING appointment whose slot started without the doctor
--          confirming it. Set only by the idempotent maintenance job.
-- NO_SHOW: a CONFIRMED appointment the patient did not attend. Set by the
--          owning doctor once the slot has started.
--
-- Purely additive. The new values are not used elsewhere in this migration
-- (PostgreSQL forbids using a value added in the same transaction).
ALTER TYPE "AppointmentStatus" ADD VALUE 'EXPIRED';
ALTER TYPE "AppointmentStatus" ADD VALUE 'NO_SHOW';
