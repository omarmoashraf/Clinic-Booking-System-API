# ADR 0003 — Refresh token transport, storage and lifetime

- Status: Accepted
- Date: 2026-12-22

## Context

The refresh token (30-day credential) was returned in the JSON body and sent
back in request bodies. A browser frontend therefore had to keep it in
JavaScript-readable storage, where any XSS bug could steal it. The server-side
design was already strong and is kept unchanged:

- tokens stored only as SHA-256 hashes;
- single-use rotation;
- reuse detection that revokes the whole family;
- the role and active state re-read from the database on every request.

Two further gaps: rotation granted a fresh 30 days every time, so a session
never ended; and nothing ever deleted old token rows.

## Decision

- **Transport:** an HttpOnly cookie `refresh_token` with:
  - `Path=/api/v1/auth`, so it is only sent to the auth endpoints;
  - `SameSite=Strict` (configurable: `lax`, or `none` for cross-site
    frontends);
  - `Secure`, mandatory in production (enforced at startup);
  - `Max-Age` equal to the session lifetime.

  Login and refresh set it. Refresh and logout read it. The token never
  appears in a response body, and a token in a request body is ignored.

- **Access token:** unchanged in transport (Authorization: Bearer, kept in
  memory by the client). The JWT is now pinned to HS256 and carries and
  validates `iss` and `aud` (`JWT_ISSUER`, `JWT_AUDIENCE`).
- **CSRF:** refresh only returns an access token in the body, which a
  cross-site attacker cannot read. `SameSite=Strict` stops the cookie being
  sent cross-site at all. CORS allows credentials only for the explicit
  `CORS_ORIGINS` list, and wildcards are rejected at startup.
- **Logout** no longer requires an access token. It revokes the family of the
  presented cookie, clears the cookie and always returns 204, so a session
  whose access token already expired can still be ended. Possession of the
  refresh token was already sufficient to act as the session.
- **Absolute lifetime:** a rotated token inherits the family's `expires_at`,
  so a session ends `JWT_REFRESH_EXPIRES_IN` after login however often it is
  refreshed. No schema change was needed.
- **Cleanup:** the maintenance job deletes tokens past `expires_at`. Because
  all members of a family share one expiry, whole families disappear together.
  Revoked-but-unexpired rows are kept on purpose, because reuse detection
  needs them.

## Alternatives considered

- **Keep body transport and document "store it carefully".** Leaves the XSS
  exposure on every frontend.
- **Accept the token from both cookie and body during a transition period.**
  Rejected: the body path is exactly the exposure being removed, and there is
  no released frontend to stay compatible with.
- **Sliding expiry with an absolute cap (extra column).** More moving parts
  than this application needs.

## Consequences

- Breaking change for clients. They must send credentialed requests
  (`fetch(..., { credentials: 'include' })`), and the frontend origin must be
  in `CORS_ORIGINS`. See docs/API.md → "Frontend integration".
- Two parallel refreshes from one client (e.g. two tabs) still trigger reuse
  detection and end the session. Frontends should serialise refresh calls.
- Users must log in again at least every `JWT_REFRESH_EXPIRES_IN`.
