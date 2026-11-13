# Self-hosting and operations

Follow the root [README](../README.md) for Bun installation, environment templates and local startup. The application also exposes these guides at `/docs/self-hosting`, `/docs/accounts` and `/docs/sharing`.

## Configuration

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | API database connection. Prefer an absolute `file:` URL for a local deployment; keep the containing directory writable and private. |
| `BETTER_AUTH_SECRET` | Random server secret, at least 32 characters. Keep it stable and back it up securely; changing it can break existing 2FA credentials. |
| `BETTER_AUTH_URL` | Public API origin, including scheme and port when applicable. |
| `CORS_ORIGIN` | Exact public web origin; also used for passkeys. |
| `VITE_SERVER_URL` | Public API origin baked into the web build. Rebuild after changing it. Never store secrets in `VITE_*`. |
| `PORT` | API listening port, default `3000`. |
| `NODE_ENV` | Set to `production` for deployment. |
| `GEDFLOW_TRUSTED_PROXIES` | Optional exact proxy IPs/CIDRs; unset ignores forwarding headers. See [security](account-security.md). |

Configure server environment variables through your process manager or its private environment file. Commands that read `.env` depend on their working directory. The database tooling loads `apps/server/.env`; make sure migrations and the running API use the same database URL.

## Build and serve

1. Install dependencies with `bun install --frozen-lockfile` and configure the environment before building.
2. Stop API writes, take a backup and run `bun run db:migrate` for an existing database. A fresh empty local file database initializes on API startup; remote databases require explicit provisioning and migrations.
3. Run `bun run check-types` and `bun run build` from the repository root.
4. Run `bun run start` with working directory `apps/server` under a process manager. Retain the workspace dependencies and build output, including migration assets; this is not a standalone single-file deployment.
5. Serve `apps/web/dist` with a static web server. Configure SPA fallback to `index.html` for paths such as `/editor`, `/account` and `/docs/sharing`. Vite preview is for local build checks, not a production process manager.

Use HTTPS for public web/API origins. Proxy `/mcp` and `/collaboration/*` to the API when exposing those paths through your proxy. Collaboration requires streaming with buffering disabled and a long read timeout. Deploy **one API process**: live presence and person reservations are held in memory. Layout worker threads are supported, but multiple API instances require a shared coordinator first.

Configure and test [SMTP or HTTP email delivery](email.md) before requiring verified sign-in. Invitations require a verified recipient, and their links must be copied and sent by the owner; GedFlow does not email invitations automatically. See [sharing](tree-sharing.md).

## Backup and restore

Stop the API before making a filesystem copy of a local SQLite database. Wait for the process to exit and preserve the database and any accompanying `-wal`/`-shm` files together; do not copy only the main file during writes. An alternative is a consistent backup through SQLite tooling. For hosted databases, use the provider's snapshot/restore procedure.

Store encrypted backups outside the repository and web root, together with a securely managed copy of the stable authentication secret and deployment settings. Backups contain personal records and credentials. Define retention and periodically test restoration in an isolated environment with outbound email disabled.

To restore, stop the API, preserve the current database, restore a consistent backup and its matching secret, then start a compatible application version. Run migrations only when upgrading that restored schema. Check sign-in, tree contents and history before allowing writes. An account export is not a database backup and has no implemented archive-import flow.

## Troubleshooting and release checks

- **API fails at startup:** check required environment variables, a writable database directory and migration assets. Initialization failure prevents the API from accepting requests; do not delete the database as a repair step.
- **Sign-up or sign-in fails:** verify API reachability, exact web/API origins, HTTPS/cookie configuration and the configured email-verification requirement. Inspect server errors without publishing credentials or request bodies.
- **Email actions unavailable:** configure one delivery method, test it and restart the API. See [email](email.md).
- **Passkeys fail:** use HTTPS or localhost and the hostname on which the passkey was registered. See [security](account-security.md).
- **Deep links return 404:** add the static server's SPA fallback. **Old UI after deployment:** reload and check service-worker updates and cache settings.
- **Collaboration disconnects:** check streaming proxy settings, session validity and that only one API process is serving the instance.

Run the README verification commands, then smoke-test a synthetic account and tree: sign-up/sign-in, import/export, edits, history, invitation acceptance, Viewer redaction, role changes and revocation. Exercise actual email delivery and browser passkeys separately. Do not use private family records for deployment tests.

### Optional live layout tests

With an otherwise idle test API already running, enable the WebSocket tests separately. These send synthetic graphs, not account data. In PowerShell, for the default local ports:

```powershell
$env:GEDFLOW_TEST_LIVE_LAYOUT = '1'
$env:GEDFLOW_TEST_LAYOUT_URL = 'ws://localhost:3000/layout'
$env:GEDFLOW_TEST_WEB_ORIGIN = 'http://localhost:3001'
bun test apps/server/tests/relationship-matrix-websocket.test.ts apps/server/tests/incremental-layout-websocket.test.ts --timeout 90000
```

Set the origin to the exact web origin accepted by your API. The helper supplies that Origin header and paces connection upgrades to respect the API limit; the suite can take several minutes. Use a dedicated test instance so other browser activity does not consume its connection allowance. These tests are skipped during the normal backend run. Actual GPU tests are opt-in separately; see [GPU configuration](gpu.md).
