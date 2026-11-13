# Account security

For account archives and permanent deletion, see [Account data](account-data.md).

Account → Security manages passwords, authenticator-based two-factor authentication
and passkeys. These features use Better Auth 1.7.18 and its matching passkey plugin.

## Password changes

Choose **Change password**, enter the current password and confirm a new password
of 8–128 characters. A successful change revokes other sessions while retaining
the current session. Forgot password remains a separate email-based recovery flow.

## Authenticator apps

1. Choose **Set up 2FA** and confirm your current password.
2. Scan the QR code with an authenticator app, or enter the displayed setup key.
3. Enter the app's six-digit code. Two-factor authentication is enabled only after
   successful verification.
4. Download or securely save the recovery codes. Each code works once.

Email and username password sign-in redirect to `/two-factor` before granting an
authenticated session. The page accepts an authenticator code or a recovery code.
It returns to Account or the editor after successful verification; other redirect
destinations are not accepted. No trusted-device exemption is enabled by the UI.

Disabling 2FA or replacing recovery codes requires the current password. Generating
new recovery codes invalidates the previous set. Authenticator secrets and recovery
codes are encrypted by Better Auth using the server secret. Keep
`BETTER_AUTH_SECRET` stable and backed up securely; changing it can prevent users
from completing 2FA. Setup data is kept only in page state and is not persisted in
browser storage or sent to an external QR-code service.

## Passkeys

Select **Add passkey**, choose a name, then select **Register passkey**. The browser prompts for a supported
device, biometric method, PIN or security key. Enrollment requires a recent
authenticated session; sign in again if the session is too old. Account lists
registered passkeys and allows removing a key after confirmation.

**Sign in with a passkey** is available on both Account and the editor account
popup. It replaces password sign-in, so the additional authenticator-code step is
not used. The private credential remains with the user's authenticator; the
server stores the public credential and counter.
Registration and sign-in require user verification (device PIN or biometrics),
including server-side validation of the authenticator's signed UV flag.

Passkeys require HTTPS, with localhost allowed for development. The relying-party
ID is derived from the hostname of `CORS_ORIGIN`, and the allowed WebAuthn origin
is that exact origin. Configure `CORS_ORIGIN` as the public web origin and
`BETTER_AUTH_URL` as the public API origin, then restart the API. Passkeys enrolled
on localhost do not work on a different production hostname; enroll new ones on
the deployed site.

## Database and deployment

Apply the additive migrations before starting the new API:

- `0006_peaceful_betty_brant.sql`: adds `user.two_factor_enabled`, `two_factor`
  and `passkey`. Existing accounts default to 2FA off.
- `0007_blue_chronomancer.sql`: adds persistent authentication rate-limit storage.
- `0008_broken_the_hand.sql`: adds verified-enrollment and failed-attempt tracking.
  It preserves existing activated 2FA credentials and leaves pending enrollments unverified.

Use `bun run db:migrate` with the deployment's database configuration. A missing or
empty local file database is initialized on API startup; existing databases need
explicit migrations. Do not replay already applied SQL. For a database previously
created with `db:push`, reconcile its schema and migration journal on a backup first.
Back up the database before schema updates and keep backups out of Git.
For an existing installation, apply migration `0008_broken_the_hand.sql` before
starting 1.7.18. Its data backfill is required to preserve verified enrollments;
a schema-only `db:push` does not perform that backfill.

Two-factor endpoints allow five requests per minute per client IP; password
sign-in and passkey verification allow ten. The API overwrites the internal
`x-gedflow-client-ip` header using the TCP peer. Client forwarding headers are
ignored by default. Behind a proxy, set `GEDFLOW_TRUSTED_PROXIES` to its exact
IPs/CIDRs (comma-separated, e.g. `127.0.0.1/32,::1/128` for a local Plesk proxy).
Express walks the forwarded chain from the socket and stops at the first untrusted
hop. The proxy must replace or append the actual peer to `X-Forwarded-For`.
Do not trust all addresses or ranges containing clients. Without proxy settings,
clients behind one proxy safely share that proxy's limits. Missing forwarding
headers never disable the limiter.
The public API must not expose database files, recovery codes, secrets or logs
containing authentication requests.

## Verification

```sh
bun test apps/server/tests/auth-email-flows.test.ts apps/server/tests/auth-email.test.ts --timeout 30000
```

Tests use an isolated synthetic database and simulated email delivery. They cover
current-password checks, session revocation, TOTP enrollment and sign-in,
single-use recovery codes, account isolation for passkeys and persistent rate
limits. Browser verification of passkey registration/sign-in additionally requires
a real or virtual WebAuthn authenticator.

Run the complete backend suite with `bun run test:backend`. The runner starts each
test file in a separate process because the database integration tests configure
their own environment and module-level database connection.
