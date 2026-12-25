# Clinic Booking API — API Specification

Base path for all routes: `/api/v1`

## Breaking changes in this version

- **Refresh token moved to an HttpOnly cookie.** `POST /auth/login` and `POST /auth/refresh` no longer return `refreshToken` in the JSON body, and `POST /auth/refresh` and `POST /auth/logout` no longer accept a body. The cookie is `refresh_token` (`Path=/api/v1/auth`). Clients must send requests with credentials (`fetch(..., { credentials: 'include' })`).
- **`POST /auth/logout` is public** (no access token needed), reads the cookie and always returns `204`.
- **Specialty `created_at` is now `createdAt`.**
- **Error `status` is now a specific code** instead of the generic `"error"`: `validation_error`, `bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `payload_too_large`, `rate_limited`, `internal_error`, `service_unavailable`. Database-constraint errors map to `conflict` / `not_found`, unexpected failures to `internal_error`, and unknown routes to `not_found`. Responses also carry `requestId`.
- **Appointment lifecycle timing.** `COMPLETED` (and the new `NO_SHOW`) can only be set after the slot has started; `CONFIRMED` and cancellation only before it. New statuses `EXPIRED` and `NO_SHOW` exist.
- **Doctors must be verified.** New doctors are hidden from the public directory and cannot publish availability until an admin calls `POST /admin/doctors/{id}/verify`.
- The old `/test-error` route no longer exists.

## Authentication

Authentication uses a short-lived **access token** (JWT) in the `Authorization` header plus a long-lived **refresh token** that lives only in an HttpOnly cookie and is used solely to obtain new tokens.

```text
Authorization: Bearer <access-token>
```

The access token is an HS256 JWT with `iss`, `aud`, `sub` (user id) and `role` claims; it expires after **15 minutes** by default. The authentication middleware verifies the token, then loads the account and attaches `{ id, role }` to `req.user`; the role is read from the database, so deactivation and role changes apply on the very next request. Public endpoints (registration, login, refresh, logout, browsing doctors/availability, viewing specialties, health) require no access token.

An inactive account cannot log in or use a previously issued token.

### Tokens

| Token         | Format                                                 | Lifetime              | Purpose                                               |
| ------------- | ------------------------------------------------------ | --------------------- | ----------------------------------------------------- |
| Access token  | JWT (`{ iss, aud, sub, role }`), returned in JSON body | 15 minutes            | Authorizes protected requests                         |
| Refresh token | Opaque random 96-char string, stored SHA-256-hashed    | 30 days, **absolute** | Obtaining new access tokens; single-use with rotation |

The refresh token is never in a response body. It is set as a cookie by login and refresh:

```text
Set-Cookie: refresh_token=<token>; Path=/api/v1/auth; HttpOnly; SameSite=Strict; Max-Age=2592000
```

`Secure` is added in production (it is required there). `SameSite` defaults to `Strict` (`REFRESH_COOKIE_SAMESITE`); `Max-Age` equals the session lifetime (`JWT_REFRESH_EXPIRES_IN`). Because of `Path=/api/v1/auth`, browsers send the cookie only to the auth routes.

Refresh tokens are single-use. Every `/auth/refresh` call revokes the presented token and issues a new access token and cookie. The session lifetime is **absolute**: it is fixed at login and rotation never extends it. If an already-rotated (revoked) refresh token is presented again, it is treated as possible token theft and the **entire session family** is revoked. A failed refresh clears the cookie. Logout revokes the presented token's family. Refresh tokens are stored only as SHA-256 hashes in the `"RefreshToken"` table.

### Frontend integration

- Send requests to the API with credentials: `fetch(url, { credentials: 'include' })` (Axios: `withCredentials: true`). This is required for `/auth/login`, `/auth/refresh` and `/auth/logout` so the browser stores and sends the cookie.
- The frontend origin must be listed in the server's `CORS_ORIGINS` (comma-separated; wildcards are rejected because credentials are enabled).
- Keep the access token **in memory** (not `localStorage`); the cookie is invisible to page scripts.
- Call `POST /auth/refresh` on app startup to restore a session, and again whenever a request returns `401`; retry the original request once with the new access token. If refresh returns `401`, send the user to the login screen.
- Call `POST /auth/logout` to end the session; it works even with an expired access token.

### Login lockout

After **5 consecutive failed login attempts**, the account is locked for **15 minutes**. While locked, even the correct password is rejected. The lockout state lives on the `"User"` row (`failed_login_count`, `locked_until`) and resets on successful login. All login failures (unknown email, wrong password, deactivated account, locked account) return the identical `401 Invalid email or password` response so the API does not reveal which accounts exist.

## Authorization Matrix

| Endpoint                                             | Public | Patient | Doctor | Admin |
| ---------------------------------------------------- | ------ | ------- | ------ | ----- |
| Register                                             | ✓      |         |        |       |
| Login                                                | ✓      |         |        |       |
| Refresh token                                        | ✓      |         |        |       |
| Logout                                               | ✓      |         |        |       |
| Health / readiness                                   | ✓      |         |        |       |
| View doctors / doctor detail (verified only)         | ✓      | ✓       | ✓      | ✓     |
| View doctor availability                             | ✓      | ✓       | ✓      | ✓     |
| View specialties (list & detail)                     | ✓      | ✓       | ✓      | ✓     |
| Update own doctor profile                            |        |         | ✓      |       |
| Update own patient profile                           |        | ✓       |        |       |
| Create/delete own availability (verified doctors)    |        |         | ✓      |       |
| Book appointment                                     |        | ✓       |        |       |
| View own appointments                                |        | ✓       | ✓      |       |
| Cancel own appointment                               |        | ✓       | ✓      |       |
| Update appointment status (confirm/complete/no-show) |        |         | ✓      |       |
| Manage specialties (create/update/delete)            |        |         |        | ✓     |
| Manage users (admin)                                 |        |         |        | ✓     |
| Verify doctor                                        |        |         |        | ✓     |
| View all appointments                                |        |         |        | ✓     |

## Error Response

Consistent shape across the API. `status` is a stable machine-readable error code (successful responses use `"success"`), and `requestId` matches the `X-Request-Id` response header:

```json
{
  "status": "conflict",
  "message": "Appointment slot is already booked",
  "requestId": "a3f1c2d4-5b6e-4f70-8a91-b2c3d4e5f607"
}
```

Validation errors use status `validation_error` and include an `errors` array of `{ field, message, code }`:

```json
{
  "status": "validation_error",
  "message": "Request validation failed",
  "errors": [{ "field": "email", "message": "Must be a valid email", "code": "invalid_format" }],
  "requestId": "a3f1c2d4-5b6e-4f70-8a91-b2c3d4e5f607"
}
```

| `status`                 | HTTP | Meaning                                                                       |
| ------------------------ | ---- | ----------------------------------------------------------------------------- |
| `validation_error`       | 400  | Request failed schema validation                                              |
| `bad_request`            | 400  | Malformed request, e.g. `Malformed JSON body`                                 |
| `unauthorized`           | 401  | Missing/invalid access token or credentials                                   |
| `forbidden`              | 403  | Authenticated but not allowed (role, ownership, unverified doctor)            |
| `not_found`              | 404  | Resource missing; also unknown routes (`Route GET /x not found`)              |
| `conflict`               | 409  | State, uniqueness or integrity conflict                                       |
| `payload_too_large`      | 413  | Body larger than 100 kB                                                       |
| `unsupported_media_type` | 415  | Unsupported request content encoding                                          |
| `rate_limited`           | 429  | Rate limit exceeded                                                           |
| `internal_error`         | 500  | Unexpected failure; the message is always the generic `Internal server error` |
| `service_unavailable`    | 503  | Database unreachable (`GET /health/ready`)                                    |

A `stack` field is included only when the server runs in development mode. Every response carries an `X-Request-Id` header; a well-formed incoming `X-Request-Id` request header is reused, otherwise one is generated.

### Rate limiting

Authentication endpoints are rate-limited per client IP: `POST /auth/login` (10 requests per 15 minutes), `POST /auth/register` (5 requests per hour), `POST /auth/refresh` (20 requests per 15 minutes). The maximums are configurable (`RATE_LIMIT_*_MAX`), and the client IP is derived according to `TRUST_PROXY`. When a limit is exceeded the API responds `429` with a `Retry-After` header (seconds):

```json
{
  "status": "rate_limited",
  "message": "Too many requests. Please try again later.",
  "requestId": "a3f1c2d4-5b6e-4f70-8a91-b2c3d4e5f607"
}
```

## Pagination and Filtering

List endpoints accept `page` and `limit` query params, plus endpoint-specific filters:

```text
GET /doctors?page=1&limit=10&specialty=cardiology
GET /appointments/me?page=1&limit=10&status=CONFIRMED
```

Defaults: `page=1`, `limit=10`, `limit` capped at 100. Paginated responses are wrapped:

```json
{
  "status": "success",
  "data": [ ... ],
  "meta": { "page": 1, "limit": 10, "total": 42, "totalPages": 5 }
}
```

Non-paginated responses use `{ "status": "success", "data": ... }` without `meta`.

---

## Auth Module

### POST /auth/register

Authentication: Public

Validation (Zod): `email` (valid email, max 255), `password` (min 8 characters and max 72 UTF-8 bytes, the bcrypt limit), `fullName` (non-empty string, max 150), `phone` (optional; digits with optional leading `+`, spaces, dashes, dots and parentheses, 6-30 characters), `role` (enum: `PATIENT` | `DOCTOR`), `specialtyId` (required UUID if role is `DOCTOR`).

Request:

```json
{
  "email": "patient@example.com",
  "password": "SecurePass123",
  "fullName": "Jane Doe",
  "phone": "+201000000000",
  "role": "PATIENT"
}
```

Response `201`:

```json
{
  "status": "success",
  "data": { "id": "uuid", "role": "PATIENT" }
}
```

Errors: `409` `"An account with this email already exists"`, `400` validation failure, `404` the `specialtyId` does not exist, `429` rate limited.

Registration creates the account and its matching profile row (`Doctor` or `Patient`) in a single transaction. It never auto-authenticates: no tokens are returned and the client must call `/auth/login` afterwards. **Doctors start unverified**: they do not appear in the public directory and cannot publish availability until an admin verifies them (see `POST /admin/doctors/{id}/verify`).

`ADMIN` is not an accepted public-registration role. The first admin and any later admin accounts are created only through the local bootstrap script (`npm run create-admin`), not through this API.

### POST /auth/login

Authentication: Public

Validation: `email` (valid email), `password` (non-empty string, max 1024 chars).

Request:

```json
{ "email": "patient@example.com", "password": "SecurePass123" }
```

Response `200` (the refresh token is delivered only as the `refresh_token` cookie):

```http
Set-Cookie: refresh_token=<opaque>; Path=/api/v1/auth; HttpOnly; SameSite=Strict; Max-Age=2592000
```

```json
{
  "status": "success",
  "data": {
    "accessToken": "jwt-token",
    "user": { "id": "uuid", "role": "PATIENT" }
  }
}
```

Errors: `401` invalid credentials, `400` validation failure, `429` rate limited.

Every login failure (unknown email, wrong password, deactivated account, locked account) returns the same `401 Invalid email or password`. After 5 failed attempts the account is locked for 15 minutes.

### POST /auth/refresh

Authentication: Public (requires the `refresh_token` cookie)

Purpose: Rotate the refresh token and receive a new access token. The request takes **no body**; the token is read from the cookie, so send the request with credentials. The presented token is revoked and a new cookie is set. Presenting an already-rotated (revoked) token revokes the entire session family. The session lifetime is absolute (`JWT_REFRESH_EXPIRES_IN` counted from login); rotation never extends it.

Response `200`: same shape as login (`data: { accessToken, user: { id, role } }`) plus a fresh `Set-Cookie`.

Errors: `401` the cookie is missing, unknown, expired, revoked, or belongs to a deactivated account (the cookie is cleared in the response), `429` rate limited.

### POST /auth/logout

Authentication: Public (no access token required)

Purpose: Revoke the session family of the `refresh_token` cookie and clear the cookie. Takes no body. It is idempotent and **always returns `204`**, including when the cookie is missing, unknown, expired or already revoked, so it works after the access token has expired.

Response `204` No Content, with a `Set-Cookie` header that clears `refresh_token`.

---

## Users Module

### GET /users/me

Authentication: Required (any role)

Purpose: Return the authenticated user merged with their role-specific profile. The profile is resolved from the token's user id — never from client input.

Response `200`:

```json
{
  "status": "success",
  "data": {
    "id": "uuid",
    "email": "patient@example.com",
    "fullName": "Jane Doe",
    "phone": "+201000000000",
    "role": "PATIENT",
    "isActive": true,
    "createdAt": "timestamp",
    "updatedAt": "timestamp",
    "patient": { "id": "uuid", "dateOfBirth": "1995-06-15" }
  }
}
```

The account fields (`id`, `email`, `fullName`, `phone`, `role`, `isActive`, `createdAt`, `updatedAt`) are always present. The role-specific profile is keyed exactly like the database relation:

- `PATIENT` → `"patient": { id, dateOfBirth }`
- `DOCTOR` → `"doctor": { id, specialty: { id, name }, bio, isVerified }`
- `ADMIN` has no role profile, so neither key is present.

A `PATIENT` never receives doctor data and vice versa. The response never includes the password hash, lockout state (`failed_login_count`, `locked_until`), or any token material.

`dateOfBirth` is a date-only value serialized as `YYYY-MM-DD`.

Errors: `401` missing/invalid access token or deactivated account, `404` the authenticated user's role profile row is missing (integrity error).

---

## Doctors Module

### GET /doctors

Authentication: Public

Query params: `page`, `limit`, `specialty` (specialty name or id, optional)

Only doctors that are **active and verified** appear in the list and in `meta.total`; deactivated and unverified doctors are excluded.

The `specialty` filter matches a specialty id, or a specialty name case-insensitively; an unknown specialty yields an empty page, not an error.

Response `200`: paginated list of `{ id, fullName, specialty, bio }`.

```json
{
  "status": "success",
  "data": [
    {
      "id": "uuid",
      "fullName": "Jane Doe",
      "specialty": { "id": "uuid", "name": "Cardiology" },
      "bio": "Short professional bio"
    }
  ],
  "meta": { "page": 1, "limit": 10, "total": 42, "totalPages": 5 }
}
```

Errors: `400` invalid query parameters.

### GET /doctors/:id

Authentication: Public

Response `200`: `{ "status": "success", "data": { "id", "fullName", "specialty", "bio" } }`.

Errors: `400` malformed UUID, `404` doctor not found, deactivated, or not yet verified.

### PATCH /doctors/me

Authentication: Required — Role: DOCTOR

Validation: `bio` (optional string, trimmed, 1-1000 chars), `specialtyId` (optional UUID)

The doctor being updated is always resolved from the authenticated user (`req.user` → their own `Doctor` row); there is no client-supplied doctor id on this endpoint.

Response `200`: the updated doctor object (`{ id, fullName, specialty, bio }`). An empty body is a valid no-op returning the current profile.

Errors: `401` unauthenticated, `403` non-DOCTOR or the doctor is not yet verified, `400` validation failure, `404` the `specialtyId` does not exist.

---

## Patients Module

### PATCH /patients/me

Authentication: Required — Role: PATIENT

Validation: `fullName` (optional string, trimmed, non-empty, max 150 chars), `phone` (optional string, same pattern as registration, max 30 chars), `dateOfBirth` (optional date-only string, exactly `YYYY-MM-DD`, a real calendar date between 1900-01-01 and today).

This is a partial update: only supplied fields change; omitted fields keep their current values. Unknown fields are ignored. An empty body is a valid no-op returning the current profile.

`fullName` and `phone` live on the account (`"User"`) row while `dateOfBirth` lives on the `"Patient"` profile row; both are written together atomically. The patient being updated is always resolved from the authenticated user (`req.user` → their own `Patient` row); there is no client-supplied patient id on this endpoint, so a patient cannot modify another patient's profile.

Request:

```json
{
  "fullName": "Jane Doe",
  "phone": "+201000000000",
  "dateOfBirth": "1995-06-15"
}
```

Response `200`: the updated merged profile in the same shape as `GET /users/me` for a PATIENT (account fields plus `"patient": { id, dateOfBirth }`). `dateOfBirth` is returned as `YYYY-MM-DD`.

Errors: `401` unauthenticated, `403` non-PATIENT (DOCTOR/ADMIN), `400` validation failure, `404` the authenticated PATIENT has no Patient profile row (integrity error).

---

## Specialties Module

A small, admin-managed lookup table. Listing and detail views are public; creating, updating, and deleting require ADMIN.

Names are unique **case-insensitively** (`Cardiology` and `cardiology` collide). Duplicate names are guarded at two levels: the service checks first (friendly 409), and a case-insensitive unique index is the race backstop (also 409). Deleting a specialty that is concurrently assigned to a doctor surfaces through the foreign key as 409.

### GET /specialties

Authentication: Public

Query params: `page` (optional, default 1, minimum 1), `limit` (optional, default 10, max 100), `search` (optional)

Search filters by specialty name using case-insensitive contains semantics; the same filter applies to the returned rows and to `meta.total`. Results are ordered by name ascending for deterministic pagination.

Response `200`:

```json
{
  "status": "success",
  "data": [{ "id": "uuid", "name": "Cardiology", "createdAt": "timestamp" }],
  "meta": { "page": 1, "limit": 10, "total": 42, "totalPages": 5 }
}
```

Errors: `400` invalid query parameters.

### GET /specialties/:id

Authentication: Public

Path param: `id` (UUID).

Response `200`: a single specialty object (`{ id, name, createdAt }`).

Errors: `400` malformed UUID, `404` specialty not found.

### POST /specialties

Authentication: Required — Role: ADMIN

Validation: `name` (required string, trimmed, 2–100 characters; letters, spaces, hyphens, and ampersands only).

Request:

```json
{ "name": "Cardiology" }
```

Response `201`: the created specialty object.

Errors: `400` validation failure, `401` unauthenticated, `403` non-admin, `409` name already exists, compared case-insensitively (`"Specialty with this name already exists"`). Two concurrent creates with the same name produce one success and one 409 via the unique-constraint backstop.

### PATCH /specialties/:id

Authentication: Required — Role: ADMIN

Validation: `name` (**required**; same rules as create: trimmed, 2–100 characters, letters, spaces, hyphens, and ampersands only).

Updating a specialty to its own current name succeeds with `200`. A name that belongs to a different specialty returns `409`.

Request:

```json
{ "name": "Neurology" }
```

Response `200`: the updated specialty object.

Errors: `400` validation failure, `401` unauthenticated, `403` non-admin, `404` specialty not found, `409` name belongs to another specialty.

### DELETE /specialties/:id

Authentication: Required — Role: ADMIN

Response `204` No Content (empty body).

Errors: `401` unauthenticated, `403` non-admin, `404` specialty not found, `409` a doctor is still assigned to this specialty (service-level doctor count; the FK `ON DELETE RESTRICT` constraint is the race backstop).

---

## Availability Module

All availability endpoints speak clinic-local wall-clock values: `date` is a date-only `YYYY-MM-DD` string, `startTime`/`endTime` are `HH:mm` 24-hour strings. The clinic timezone is `Africa/Cairo` (fixed by the PRD); slots are stored as a local date plus local start/end times and are never converted through instants, so no multi-timezone support exists and server/browser timezones never affect what is stored or returned.

### GET /doctors/:doctorId/availability

Authentication: Public

Purpose: List a doctor's bookable slots: only `AVAILABLE` slots that **have not started yet** in clinic time (`Africa/Cairo`). `BOOKED`, soft-deleted and past slots are filtered out in the database query and are never exposed, and `from` cannot reveal past slots (it can only narrow the window further).

Path param: `doctorId` (UUID).

Query params: `from` (date, optional), `to` (date, optional) — inclusive bounds on the slot date (`from <= date <= to`). Any combination is valid: neither, `from` only, `to` only, or both; when both are present, `to` must not be earlier than `from`.

Response `200`: array of `{ id, date, startTime, endTime }`, ordered by date then start time.

```json
{
  "status": "success",
  "data": [{ "id": "uuid", "date": "2026-09-01", "startTime": "09:30", "endTime": "11:00" }]
}
```

A doctor with no matching available slots returns `"data": []`, not an error.

Errors: `400` malformed `doctorId` UUID or invalid `from`/`to` dates, `404` the doctor does not exist, is deactivated, or is not yet verified.

### POST /doctors/me/availability

Authentication: Required — Role: DOCTOR

Validation: `date` (exactly `YYYY-MM-DD`, must be a real calendar date), `startTime` (`HH:mm` 24-hour), `endTime` (`HH:mm` 24-hour, must be strictly after `startTime`).

The owning doctor is always resolved from the authenticated user (`req.user` → their own `Doctor` row); there is no client-supplied doctor id on this endpoint. Unknown body fields are ignored.

Request:

```json
{ "date": "2026-09-01", "startTime": "09:30", "endTime": "11:00" }
```

Response `201`: the created slot (`{ id, date, startTime, endTime }`) in the same shape as the listing above.

Errors: `401` unauthenticated, `403` non-DOCTOR, `400` validation failure (including an inverted or zero-length interval, or a slot that has already started in clinic time), `404` the authenticated DOCTOR has no Doctor profile row, `409` overlaps an existing slot.

Scheduling uses the clinic timezone `Africa/Cairo`. Slots are individual local date/time intervals; adjacent slots are allowed. For the same doctor and date, an attempted slot overlaps when `newStart < existingEnd` and `newEnd > existingStart`; the service rejects it with `409`. Identical times on different dates, and identical slots owned by different doctors, are both allowed. The overlap rule is also enforced by a PostgreSQL exclusion constraint, so two concurrent overlapping creates cannot both succeed (the loser also gets `409`); the database additionally enforces `end_time > start_time`.

### DELETE /doctors/me/availability/:id

Authentication: Required — Role: DOCTOR

Purpose: Delete one of the authenticated doctor's own slots. Ownership flows strictly `req.user` → `Doctor` → `Availability`; another doctor's slot returns `403` without being deleted, and a booked slot cannot be deleted. Deletion is a **soft delete** (the row is kept so cancelled-appointment history survives), so a slot that only has cancelled appointments in its history can be deleted.

Response `204` No Content (empty body).

Errors: `401` unauthenticated, `403` non-DOCTOR or the slot belongs to another doctor, `400` malformed slot id, `404` the slot does not exist, `409` the slot is booked.

---

## Appointments Module

An appointment consumes exactly one availability slot. A slot can hold **one non-cancelled appointment**, enforced by a PostgreSQL partial unique index (`availability_id` where `status <> 'CANCELLED'`), so two racing booking requests can never both succeed. Cancelling retains the appointment as history, releases the slot back to `AVAILABLE`, and makes it bookable again.

Statuses: `PENDING`, `CONFIRMED`, `CANCELLED`, `COMPLETED`, `EXPIRED`, `NO_SHOW`. Lifecycle (a strict state machine; "start" is the slot's start in clinic time, `Africa/Cairo`):

```text
PENDING ──confirm (doctor, before start)──────────▶ CONFIRMED
PENDING ──cancel (patient|doctor, before start)───▶ CANCELLED
PENDING ──maintenance job, after start───────────▶ EXPIRED
CONFIRMED ─cancel (patient|doctor, before start)──▶ CANCELLED
CONFIRMED ─complete (doctor, after start)─────────▶ COMPLETED
CONFIRMED ─no-show (doctor, after start)──────────▶ NO_SHOW
```

`CANCELLED`, `COMPLETED`, `NO_SHOW` and `EXPIRED` are terminal. `EXPIRED` is never requested through the API; the maintenance job sets it for `PENDING` appointments whose slot started without being confirmed. Invalid transitions return `409`.

### POST /appointments

Authentication: Required — Role: PATIENT

Validation: `availabilityId` (UUID), `notes` (optional string, trimmed, max 1000 chars)

The patient is always resolved from the authenticated user (`req.user` → their own `Patient` row); client-supplied `patientId`, `doctorId`, or `status` fields do not exist in the contract and are ignored. The doctor comes from the selected availability slot.

Booking is atomic: the slot is conditionally claimed (`AVAILABLE → BOOKED`) and the appointment created inside one transaction. Two concurrent bookings of the same slot produce exactly one `201` and one `409`; the database partial unique index is the final backstop.

Request:

```json
{ "availabilityId": "uuid", "notes": "First visit" }
```

Response `201`: the created appointment.

```json
{
  "status": "success",
  "data": {
    "id": "uuid",
    "status": "PENDING",
    "notes": "First visit",
    "createdAt": "timestamp",
    "updatedAt": "timestamp",
    "patient": { "id": "uuid", "fullName": "Jane Doe" },
    "doctor": {
      "id": "uuid",
      "fullName": "Dr. Who",
      "specialty": { "id": "uuid", "name": "Cardiology" }
    },
    "availability": {
      "id": "uuid",
      "date": "2030-09-01",
      "startTime": "09:30",
      "endTime": "11:00"
    }
  }
}
```

Errors: `401` unauthenticated, `403` non-PATIENT, `400` validation failure, `404` the slot does not exist, or its doctor is deactivated or unverified, `409` the slot is no longer `AVAILABLE` (`"Appointment slot is already booked"`) or has already started in clinic time (`"Cannot book a slot that has already started"`).

### GET /appointments/me

Authentication: Required — Role: PATIENT or DOCTOR

Purpose: List the caller's own appointments — as patient for a PATIENT, as doctor for a DOCTOR. The ownership filter is part of the database query; another user's appointments are never returned.

Query params: `page`, `limit`, `status` (optional enum: `PENDING | CONFIRMED | CANCELLED | COMPLETED | EXPIRED | NO_SHOW`)

Response `200`: paginated appointments in the same shape as the create response above, ordered by slot date then start time.

```json
{
  "status": "success",
  "data": [ ... ],
  "meta": { "page": 1, "limit": 10, "total": 42, "totalPages": 5 }
}
```

Errors: `401` unauthenticated, `403` ADMIN or other roles, `400` invalid query parameters.

### GET /appointments/:id

Authentication: Required — Role: PATIENT, DOCTOR, or ADMIN

ADMIN can view any appointment. A PATIENT sees only their own; a DOCTOR only their own. A non-owner receives `403` without any appointment data in the response.

Path param: `id` (UUID).

Response `200`: `{ "status": "success", "data": { ...appointment } }` in the create-response shape.

Errors: `401` unauthenticated, `403` not the owner (unless ADMIN), `400` malformed UUID, `404` not found.

### PATCH /appointments/:id/status

Authentication: Required — Role: DOCTOR (own appointments) or PATIENT (own appointments, cancel only). ADMIN is read-only for appointments.

Validation: `status` (enum: `CONFIRMED` | `CANCELLED` | `COMPLETED` | `NO_SHOW`; `PENDING` is the initial state and `EXPIRED` is set only by the maintenance job, so neither can be requested)

Rules:

- **Confirm** (`PENDING → CONFIRMED`): the appointment's doctor, only **before** the slot starts.
- **Cancel** (`PENDING` or `CONFIRMED` → `CANCELLED`): the patient or the doctor who owns it, only **before** the slot starts. Cancelling atomically sets the status and releases the slot back to `AVAILABLE`; the cancelled row is kept as history.
- **Complete** (`CONFIRMED → COMPLETED`) and **no-show** (`CONFIRMED → NO_SHOW`): the appointment's doctor, only **after** the slot has started.
- A patient may only request `CANCELLED`. ADMIN is read-only for appointments.

Errors are evaluated in this order: `404` not found → `403` a patient requesting a status other than `CANCELLED` → `403` the caller does not own the appointment → `409` no such transition from the current status for this actor → `409` wrong timing relative to the slot start. The write is a compare-and-set, so two concurrent transitions cannot both win (the loser gets `409`).

Request:

```json
{ "status": "CONFIRMED" }
```

Response `200`: the updated appointment in the standard shape.

Errors: `401` unauthenticated, `403` role/ownership mismatch, `400` validation failure (unknown status values), `404` appointment not found, `409` invalid transition or wrong timing.

---

## Admin Module

All admin endpoints require the ADMIN role (`401` unauthenticated, `403` otherwise).

### GET /admin/users

Authentication: Required — Role: ADMIN

Query params: `page`, `limit`, `role` (optional: `PATIENT` | `DOCTOR` | `ADMIN`), `isActive` (optional: `true` | `false`), `isVerified` (optional: `true` | `false`, filters doctors by verification state)

Response `200`: paginated accounts `{ id, email, fullName, phone, role, isActive, createdAt, updatedAt }`. `DOCTOR` rows additionally include `"doctor": { "id": "uuid", "isVerified": false }`, where `id` is the doctor profile id used by the verify endpoint.

### PATCH /admin/users/:id

Authentication: Required — Role: ADMIN

Validation: `fullName` (optional string), `phone` (optional string), `isActive` (optional boolean)

This endpoint manages existing patient and doctor accounts only. There is no admin-account creation API; inactive users cannot log in or make protected requests. Deactivating an account revokes all of its refresh tokens and cancels its upcoming appointments (releasing their slots).

Errors: `400` validation failure, `401` unauthenticated, `403` non-admin, or an admin trying to deactivate their own account (`"You cannot deactivate your own account"`), `404` user not found.

### POST /admin/doctors/:id/verify

Authentication: Required — Role: ADMIN

Purpose: Verify a doctor so they appear in the public directory, detail, availability and booking, and can publish availability. `:id` is the **doctor profile id** (`doctor.id` from `GET /admin/users`), not the user id. Idempotent: verifying an already verified doctor keeps the original `verifiedAt`.

Response `200`: the public doctor shape plus `isVerified: true` and `verifiedAt`:

```json
{
  "status": "success",
  "data": {
    "id": "uuid",
    "fullName": "Dr. Who",
    "specialty": { "id": "uuid", "name": "Cardiology" },
    "bio": null,
    "isVerified": true,
    "verifiedAt": "timestamp"
  }
}
```

Errors: `400` malformed UUID, `401` unauthenticated, `403` non-admin, `404` doctor not found.

### GET /admin/appointments

Authentication: Required — Role: ADMIN

Purpose: Read-only oversight of all appointments.

Query params: `page`, `limit`, `status` (any of the six statuses), `doctorId`, `patientId` (all optional)

---

## Health

### GET /health

Authentication: Public. Liveness: the process is serving HTTP; never touches the database.

Response `200`: `{ "status": "success", "data": { "status": "ok" } }`

### GET /health/ready

Authentication: Public. Readiness: the database answers a trivial query.

Response `200`: `{ "status": "success", "data": { "status": "ok", "database": "up" } }`

Errors: `503` `{ "status": "service_unavailable", "message": "Database unavailable", "requestId": "..." }`

---

## Swagger

Interactive documentation is served at `/api/docs` and the raw OpenAPI 3.0.3 document at `/api/docs.json`; both can be disabled with `API_DOCS_ENABLED=false`. The same document is committed as `docs/openapi.json` (regenerate it with `npm run export:docs`). The refresh cookie is modelled as the `cookieAuth` security scheme.
