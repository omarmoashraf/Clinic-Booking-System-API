# ADR 0004 — Doctor verification by an administrator

- Status: Accepted
- Date: 2026-12-22

## Context

Anyone could register with `role: DOCTOR` and immediately appear in the
public directory, publish availability, and receive bookings (and therefore
patient names). In a real clinic that is impersonation of a clinician.

## Decision

- `Doctor.verified_at` (nullable timestamp). Self-registration creates the
  doctor unverified.
- A doctor is **public** only when their account is active _and_ verified.
  "Public" covers the directory, the detail page, the availability listing
  and booking. The rule is one Prisma filter (`PUBLIC_DOCTOR` in
  `doctor.repository.js`).
- Unverified doctors can log in and edit their profile, but
  `POST /doctors/me/availability` returns 403.
- `POST /admin/doctors/:id/verify` (ADMIN) sets `verified_at`. It is
  idempotent and keeps the first timestamp. `GET /admin/users?role=DOCTOR&isVerified=false`
  lists the queue.
- The migration backfills every doctor that existed before it as verified,
  so deploying it changes nothing for existing accounts.

## Alternatives considered

- **Only admins create doctor accounts.** Simpler on paper, but it removes the
  self-service onboarding the PRD asks for, and needs an admin "create user"
  flow the API does not have.
- **A full approval workflow** (states, rejection reasons, notifications).
  Out of scope. Deactivation already covers rejecting an applicant.

## Consequences

- New doctors must wait for an admin before they are visible.
- There is no un-verify endpoint. Deactivation is the way to remove a doctor
  from public view.
