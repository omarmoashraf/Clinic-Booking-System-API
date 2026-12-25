# ADR 0001 — Availability: soft delete, history and data consistency

- Status: Accepted
- Date: 2026-12-22

## Context

Cancelled appointments are kept as history, and a cancelled slot can be booked
again. The previous implementation hard-deleted availability slots. As soon as
a slot had any appointment history, the delete hit the
`Appointment.availability_id` foreign key (`ON DELETE RESTRICT`) and the
doctor got a confusing `409 "cannot be deleted because it is still
referenced"`. That broke the requirement "a doctor can delete their own
unbooked slots".

The same review found three facts stored in two places:

| Fact                                   | Copy 1                         | Copy 2                               |
| -------------------------------------- | ------------------------------ | ------------------------------------ |
| Which doctor an appointment belongs to | `Appointment.doctor_id`        | `Availability.doctor_id` of its slot |
| Whether a slot is taken                | `Availability.status = BOOKED` | a non-cancelled appointment exists   |
| No two live slots of a doctor overlap  | service-level check            | — (nothing in the database)          |

## Decision

1. **Slots are soft-deleted.** `Availability.deleted_at` is set instead of
   deleting the row. Every read goes through "live" filters
   (`deleted_at IS NULL`). A deleted slot is 404 to the API, cannot be booked,
   and does not count for overlap. History rows keep pointing at it.
   Deleting a `BOOKED` slot is still a 409. The delete is a conditional
   update (`status = 'AVAILABLE' AND deleted_at IS NULL`), so it loses
   cleanly to a concurrent booking.
2. **`Appointment.doctor_id` stays, guarded by a composite foreign key.**
   `(availability_id, doctor_id) → Availability(id, doctor_id)`, backed by a
   unique index on `Availability(id, doctor_id)`. The copy is useful ("my
   appointments" for a doctor needs no join), and now it can never disagree
   with the slot. Prisma models this natively, so there is no schema drift.
3. **`Availability.status` stays as a cached flag.** It is not derived from
   appointment existence. The hard guarantee against double booking is the
   partial unique index (one non-cancelled appointment per slot). The status
   flag only decides what the public listing shows. Every write that changes
   it is a compare-and-set inside the same transaction as the appointment
   change: claim on booking, guarded release on cancellation or deactivation.
   The worst possible drift is a slot stuck `BOOKED`, which can hide
   availability but can never create a double booking.
4. **Overlap is enforced by the database.** An exclusion constraint
   (`btree_gist`):
   `EXCLUDE USING gist (doctor_id WITH =, tsrange(date + start_time, date + end_time, '[)') WITH &&) WHERE (deleted_at IS NULL)`.
   Half-open ranges keep adjacent slots legal. The service-level probe remains
   for a friendly message in the common case. The constraint closes the race
   where two concurrent requests both pass the probe; that violation
   (SQLSTATE `23P01`) is mapped to the same 409.

## Alternatives considered

- **Hard delete when there is no history, soft delete otherwise.** Two code
  paths and two meanings of "deleted" for no real gain.
- **Drop `Availability.status` and derive it** (`NOT EXISTS` an active
  appointment). Removes the synchronisation entirely. Rejected for now: it is
  a destructive schema change (dropping a column), it makes the hot listing
  query more complex, and with the partial unique index the cached flag cannot
  cause a double booking. It is still a reasonable future simplification.
- **Drop `Appointment.doctor_id`.** Also destructive, and costs a join on
  every doctor listing. The composite FK gives the same integrity.

## Consequences

- Deleted slots accumulate as rows. That is negligible at clinic scale, and
  they are useful for auditing.
- All availability reads must use the live filter. It lives in one place
  (`availability.repository.js`).
- Migrations require the `btree_gist` extension. It is "trusted" since
  PostgreSQL 13, so the database owner can create it without superuser.
- Migrations `20261222100200` and `20261222100300` fail (and roll back) if
  existing data already violates the new constraints (mismatched doctor ids,
  overlapping live slots, specialty names that collide by case). Fix the data,
  then re-run.
