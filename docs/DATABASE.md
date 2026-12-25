# Clinic Booking API — Database Design

PostgreSQL 16, accessed through Prisma 7 (`prisma/schema.prisma`) with the `pg`
driver adapter. The schema is changed only by migrations in
`prisma/migrations/`. Invariants that Prisma's schema language cannot express
live as raw SQL inside those migrations, and are listed under
[Constraints](#constraints).

## Entity relationships

```mermaid
erDiagram
    USER ||--o| DOCTOR : "has profile"
    USER ||--o| PATIENT : "has profile"
    USER ||--o{ REFRESHTOKEN : "sessions"
    SPECIALTY ||--o{ DOCTOR : classifies
    DOCTOR ||--o{ AVAILABILITY : publishes
    DOCTOR ||--o{ APPOINTMENT : "denormalized owner"
    PATIENT ||--o{ APPOINTMENT : books
    AVAILABILITY ||--o{ APPOINTMENT : "history; ≤1 non-cancelled"

    USER {
        uuid id PK
        varchar email UK
        varchar password_hash
        varchar full_name
        varchar phone
        enum role "ADMIN|DOCTOR|PATIENT"
        boolean is_active
        int failed_login_count
        timestamptz locked_until
        timestamptz created_at
        timestamptz updated_at
    }
    REFRESHTOKEN {
        uuid id PK
        uuid user_id FK
        uuid family_id
        varchar token_hash UK "SHA-256 hex"
        timestamptz expires_at "family-wide, absolute"
        timestamptz revoked_at
        varchar replaced_by
    }
    SPECIALTY {
        uuid id PK
        varchar name "unique on lower(name)"
    }
    DOCTOR {
        uuid id PK
        uuid user_id FK,UK
        uuid specialty_id FK
        text bio
        timestamptz verified_at "NULL = awaiting admin"
    }
    PATIENT {
        uuid id PK
        uuid user_id FK,UK
        date date_of_birth
    }
    AVAILABILITY {
        uuid id PK
        uuid doctor_id FK
        date date "clinic-local"
        time start_time "clinic-local"
        time end_time "clinic-local"
        enum status "AVAILABLE|BOOKED"
        timestamptz deleted_at "soft delete"
    }
    APPOINTMENT {
        uuid id PK
        uuid availability_id FK
        uuid doctor_id FK
        uuid patient_id FK
        enum status "PENDING|CONFIRMED|CANCELLED|COMPLETED|EXPIRED|NO_SHOW"
        text notes
    }
```

- `User` holds the account and authentication state for every role. `Doctor`
  and `Patient` are one-to-one extension tables, so auth logic is not
  duplicated per role. Admins have neither profile.
- Every table has `created_at`. All except `Specialty` and `RefreshToken`
  also have `updated_at`, maintained by Prisma (`@updatedAt`) on every update
  made through the client. Raw SQL updates must set it themselves.
- Clinic dates and times are stored as wall-clock values (`DATE`, `TIME`
  without zone) and interpreted in the single clinic timezone Africa/Cairo by
  `src/utils/clinic-time.js`.

## Constraints

| Constraint                                                                                                   | Where                       | Guarantees                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------ | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `User_email_key` UNIQUE                                                                                      | Prisma                      | one account per email (emails are lower-cased by the validator)                                                                       |
| `RefreshToken_token_hash_key` UNIQUE                                                                         | Prisma                      | a token hash maps to exactly one session row                                                                                          |
| `Doctor_user_id_key`, `Patient_user_id_key` UNIQUE                                                           | Prisma                      | at most one profile per account                                                                                                       |
| `Specialty_name_lower_key` UNIQUE on `lower(name)`                                                           | raw SQL `20261222100300`    | "Cardiology" and "cardiology" cannot coexist                                                                                          |
| `Availability_end_time_check` CHECK `end_time > start_time`                                                  | raw SQL `20260824235847`    | no zero/negative-length slots                                                                                                         |
| `Availability_no_overlap` EXCLUDE (gist)                                                                     | raw SQL `20261222100200`    | no two **live** slots of a doctor overlap (`tsrange(date+start, date+end, '[)')`, `WHERE deleted_at IS NULL`; adjacent slots allowed) |
| `Appointment_active_availability_key` partial UNIQUE `(availability_id) WHERE status <> 'CANCELLED'`         | raw SQL `20260825094959`    | at most one non-cancelled appointment per slot: the double-booking guarantee                                                          |
| `Appointment_availability_id_doctor_id_fkey` FK `(availability_id, doctor_id) → Availability(id, doctor_id)` | Prisma (composite relation) | an appointment's `doctor_id` always equals its slot's doctor                                                                          |
| all other FKs                                                                                                | Prisma                      | referential integrity                                                                                                                 |

All foreign keys are `ON DELETE RESTRICT`. Nothing cascades, so history can
never be removed as a side effect of deleting something else.

Prisma does not model CHECK, exclusion, expression or partial indexes, but it
also does not try to drop them: `prisma migrate diff` against a migrated
database reports no difference. CI runs exactly that check
(`--exit-code`), so a schema edit without a migration fails the build.

## Indexes

| Index                                               | Backs                                                         |
| --------------------------------------------------- | ------------------------------------------------------------- |
| `User(email)` (unique)                              | login                                                         |
| `RefreshToken(user_id)`                             | revoke-all on deactivation                                    |
| `RefreshToken(family_id)`                           | family revocation (reuse, logout)                             |
| `RefreshToken(expires_at)`                          | maintenance purge                                             |
| `Availability(doctor_id, date)`                     | a doctor's slots by date range; overlap probe                 |
| `Availability(id, doctor_id)` (unique)              | target of the composite FK                                    |
| `Availability_no_overlap` (gist)                    | overlap exclusion                                             |
| `Appointment(patient_id)`, `Appointment(doctor_id)` | "my appointments"                                             |
| partial unique `Appointment(availability_id)`       | double-booking guard; also serves slot → appointments lookups |
| `Specialty(lower(name))` (unique)                   | case-insensitive uniqueness                                   |

Every list endpoint is paginated (offset; `limit ≤ 100`) except a single
doctor's public availability, which is bounded to that doctor's upcoming
slots.

## Deletion and history policy

| Entity           | Policy                                                                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User             | never deleted; **deactivated** (`is_active=false`). Deactivation revokes sessions and cancels upcoming appointments (releasing their slots). Past appointments are untouched.                     |
| Doctor / Patient | never deleted (one-to-one with User)                                                                                                                                                              |
| Availability     | **soft-deleted** (`deleted_at`), only while `AVAILABLE`. Rows stay because cancelled appointment history may reference them. Deleted slots are invisible to the API and do not count for overlap. |
| Appointment      | never deleted; terminal statuses are history                                                                                                                                                      |
| Specialty        | hard-deleted, only while no doctor uses it (service check plus FK RESTRICT)                                                                                                                       |
| RefreshToken     | deleted by the maintenance job once past `expires_at`. Revoked but unexpired rows are kept for reuse detection.                                                                                   |

## Denormalization decisions

| Duplicated fact                                                            | Why kept                                                       | How it stays correct                                                                                                                                                                            |
| -------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Appointment.doctor_id` (also `Availability.doctor_id`)                    | "my appointments" for doctors and admin filters without a join | composite FK, so a disagreement is impossible                                                                                                                                                   |
| `Availability.status = BOOKED` (also "a non-cancelled appointment exists") | the public listing is a simple indexed filter                  | written only by compare-and-set statements in the same transaction as the appointment change. The partial unique index is the actual guarantee; drift can hide a slot but never double-book it. |

The full reasoning is in
[ADR 0001](adr/0001-availability-history-and-consistency.md).

## Migrations

| Migration                                                   | Change                                                        |
| ----------------------------------------------------------- | ------------------------------------------------------------- |
| `20260814125914_init`                                       | tables, enums, FKs, base indexes                              |
| `20260819120649_add_refresh_tokens_and_lockout`             | `RefreshToken`, lockout columns                               |
| `20260824235847_add_availability_end_time_check`            | CHECK `end_time > start_time`                                 |
| `20260825094959_appointment_partial_unique_index`           | one non-cancelled appointment per slot                        |
| `20261222100000_appointment_expired_no_show`                | `EXPIRED`, `NO_SHOW` statuses                                 |
| `20261222100100_doctor_verification`                        | `Doctor.verified_at`; existing doctors backfilled as verified |
| `20261222100200_availability_integrity`                     | soft delete, composite FK, `btree_gist` + overlap exclusion   |
| `20261222100300_specialty_ci_unique_and_token_expiry_index` | `lower(name)` unique, `RefreshToken(expires_at)`              |

Rules:

- **Never edit an applied migration.** Add a new one (`npm run db:migrate:dev`
  locally; `npm run db:migrate`, i.e. `prisma migrate deploy`, everywhere else).
- **Expand/contract.** A migration must keep the previous release working,
  because deployment rollback restarts the old image without reverting the
  database ([ADR 0007](adr/0007-ci-cd.md)). Destructive steps (dropping
  columns or tables) ship one release after the code stops using them.
- New constraints validate existing rows. If data violates one, the
  migration fails and rolls back. Fix the data and re-run.
- `btree_gist` must be creatable by the migrating role. It is a trusted
  extension on PostgreSQL 13+, so the database owner suffices.
