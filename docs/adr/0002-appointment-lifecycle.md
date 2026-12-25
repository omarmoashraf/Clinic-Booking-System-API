# ADR 0002 — Appointment lifecycle: timing rules, EXPIRED and NO_SHOW

- Status: Accepted
- Date: 2026-12-22

## Context

The original state machine (`PENDING → CONFIRMED → COMPLETED`, cancel from
the first two) had three gaps:

1. A `PENDING` appointment whose time passed could never leave `PENDING`, so
   its slot stayed `BOOKED` forever.
2. A `CONFIRMED` appointment the patient missed could only be left
   `CONFIRMED` or falsely marked `COMPLETED`.
3. "Past" meant _slot end_, so an appointment could be cancelled while in
   progress, and `COMPLETED` could be set before the appointment happened. The
   README and the code disagreed on which rule applied.

## Decision

One table in `src/services/appointments.service.js` (`TRANSITIONS`) defines
every legal transition, who may request it, and when relative to the slot's
**start** in clinic time (Africa/Cairo):

| From      | To        | Who               | When         |
| --------- | --------- | ----------------- | ------------ |
| PENDING   | CONFIRMED | doctor            | before start |
| PENDING   | CANCELLED | patient or doctor | before start |
| CONFIRMED | CANCELLED | patient or doctor | before start |
| CONFIRMED | COMPLETED | doctor            | after start  |
| CONFIRMED | NO_SHOW   | doctor            | after start  |
| PENDING   | EXPIRED   | maintenance job   | after start  |

`CANCELLED`, `COMPLETED`, `NO_SHOW` and `EXPIRED` are terminal. Cancelling
releases the slot in the same transaction. Every write is a compare-and-set on
the current status, so concurrent transitions cannot overwrite each other.

**Expiry** is done by `npm run maintenance` (`src/scripts/maintenance.js`), a
single conditional `UPDATE`. It is idempotent and safe to run repeatedly or
concurrently. It does not need to run at the exact second a slot starts: until
it runs, the timing rules already refuse to confirm or cancel a started
`PENDING` appointment, so the job only makes the stored status match reality.
Expired and no-show appointments keep their slot `BOOKED`. The slot is in the
past and can no longer be booked anyway.

**Account deactivation** cancels the account's _upcoming_ active appointments
and releases their slots in the same transaction as the deactivation. Past
appointments are history and never rewritten. Without this, patients would be
left booked with an unreachable doctor, and slots held by an unusable patient
account.

## Alternatives considered

- **A job framework (BullMQ, pg-boss, an in-process scheduler).** Rejected.
  One idempotent statement per run needs no queue, no extra infrastructure,
  and no leader election across replicas. An external scheduler (host cron or
  `docker compose run --rm maintenance`) is enough.
- **Computing "expired" on read.** It would keep the database permanently
  out of date, and every query would have to repeat the rule.
- **Releasing the slot of an expired appointment.** Pointless: the slot has
  started and cannot be booked.

## Consequences

- Breaking API change: `COMPLETED`/`NO_SHOW` are rejected (409) before the
  slot starts, and cancellation is rejected (409) once it has started.
- Clients must handle the two new statuses in lists and filters.
- Operators must schedule the maintenance job (see README). The suggested
  interval is every 15 minutes.
