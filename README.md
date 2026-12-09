# GedFlow

GedFlow is a family-tree editor with GEDCOM and GedFlow JSON import/export, browser-local guest trees, private account trees, revision history and invitation-based collaboration. It uses React, TanStack Router, Express, tRPC, Bun and SQLite, built on [Better-T-Stack](https://github.com/AmanVarshney01/create-better-t-stack).

## Features

- **Family research** - Photograph gallery, mapped family moves, a year timeline and nested notes with citations. Available from each tree's Research tab. See [Family research](docs/research.md).
- **Tree history** - Private web/MCP change history, field-level undo and version restoration with a before/after preview. See [Tree history](docs/tree-history.md).
- **TypeScript** - For type safety and improved developer experience
- **TanStack Router** - File-based routing with full type safety
- **TailwindCSS** - Utility-first CSS for rapid UI development
- **Shared UI package** - shadcn/ui primitives live in `packages/ui`
- **Express** - Fast, unopinionated web framework
- **tRPC** - End-to-end type-safe APIs
- **Bun** - Runtime environment
- **Drizzle** - TypeScript-first ORM
- **SQLite/Turso** - Database engine
- **Authentication** - Better-Auth
- **Account security** - Password changes, authenticator 2FA with recovery codes, and passkey sign-in. See [Account security](docs/account-security.md).
- **Account email** - SMTP (including Plesk mailboxes) or HTTP delivery for verification, password resets and confirmed email changes. See [Account email delivery](docs/email.md).
- **Turborepo** - Optimized monorepo build system
- **PWA** - Progressive Web App support

## Getting Started

Use **Bun 1.3.11**, the version pinned in `package.json`. Run the following commands from the repository root. A separate SQLite server is not required for the default local file database.

1. Install dependencies:

```bash
bun install
```

2. Copy both configuration templates before starting either application:

```powershell
Copy-Item apps/server/.env.example apps/server/.env
Copy-Item apps/web/.env.example apps/web/.env
```

On macOS/Linux, use `cp` instead of `Copy-Item`. Keep existing environment files when upgrading.

3. In `apps/server/.env`, replace `BETTER_AUTH_SECRET` with a unique random secret of at least 32 characters. For example, generate one with:

```bash
bun -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Keep `BETTER_AUTH_URL=http://localhost:3000`, `CORS_ORIGIN=http://localhost:3001` and web `VITE_SERVER_URL=http://localhost:3000` for the default development ports. Never put credentials in `VITE_*` variables; those values are public. Keep environment files, database files and backups out of Git.

4. Start both applications:

```bash
bun run dev
```

Open [http://localhost:3001](http://localhost:3001); the API runs at [http://localhost:3000](http://localhost:3000). Try the demo or import a synthetic tree in the editor. Account actions need the API; email verification and password recovery additionally need [email delivery](docs/email.md).

## Database setup and upgrades

For a local `file:` connection, the backend initializes a missing or empty database with all checked-in migrations before accepting requests. Existing databases and remote connections are not migrated automatically. Relative database paths resolve from the process working directory; use an absolute file URL in deployments so maintenance commands and the API target the same database.

Before upgrading an existing installation, stop API writes, back up the database and run:

```bash
bun run db:migrate
```

Use the configured database consistently. `db:push` only synchronizes schema and does not replace migration data backfills. Do not replay SQL manually on an already migrated database. For installations previously created with `db:push`, check the existing schema and migration journal before adopting migrations; test on a backup first. `db:local` is an optional Turso CLI development server and is unnecessary for `file:` databases.

## Documentation

The application includes guides at `/docs`, with dedicated pages for the file format, editor, history, accounts, sharing and self-hosting.

- [Accounts, security and passkeys](docs/account-security.md)
- [Account archives and permanent deletion](docs/account-data.md)
- [Sharing, permissions and live collaboration](docs/tree-sharing.md)
- [Relationships, path designs and person details](docs/relationships.md)
- [Tree statistics](docs/statistics.md)
- [Email verification and recovery delivery](docs/email.md)
- [Revision history and storage maintenance](docs/tree-history.md)
- [MCP setup and tools](docs/mcp.md)
- [Deployment, backups and troubleshooting](docs/self-hosting.md)
- [Demo data](docs/demo-data.md), [GPU configuration](docs/gpu.md), [layout performance](docs/layout-performance.md) and [roadmap](docs/ROADMAP.md)

## UI Customization

React web apps in this stack share shadcn/ui primitives through `packages/ui`.

- Change design tokens and global styles in `packages/ui/src/styles/globals.css`
- Update shared primitives in `packages/ui/src/components/*`
- Adjust shadcn aliases or style config in `packages/ui/components.json` and `apps/web/components.json`

### Add more shared components

Run this from the project root to add more primitives to the shared UI package:

```bash
npx shadcn@latest add accordion dialog popover sheet table -c packages/ui
```

Import shared components like this:

```tsx
import { Button } from "@gedflow/ui/components/button";
```

### Add app-specific blocks

If you want to add app-specific blocks instead of shared primitives, run the shadcn CLI from `apps/web`.

## Project Structure

```text
GedFlow/
├── apps/
│   ├── web/         # Frontend application (React + TanStack Router)
│   └── server/      # Backend API (Express, TRPC)
├── packages/
│   ├── ui/          # Shared shadcn/ui components and styles
│   ├── api/         # API layer / business logic
│   ├── auth/        # Authentication configuration & logic
│   └── db/          # Database schema & queries
```

## Available Scripts

Private MCP connections and backend layout execution: [setup and tools](./docs/mcp.md).

- `bun run dev`: Start all applications in development mode
- `bun run build`: Build all applications
- `bun run dev:web`: Start only the web application
- `bun run dev:server`: Start only the server
- `bun run check-types`: Check TypeScript types across all apps
- `bun run db:push`: Push schema changes to database
- `bun run db:generate`: Generate SQL migrations from schema changes; review the generated SQL
- `bun run db:migrate`: Run database migrations
- `bun run db:studio`: Open database studio UI
- `bun run db:local`: Start an optional Turso development server (requires the Turso CLI)
- `bun run test:backend`: Run backend test files in separate processes with isolated test databases
- `bun run test:layout`: Run layout tests
- `bun run test:storage`: Run guest storage tests
- `bun test apps/web/domain-tests`: Run frontend domain tests
- `cd apps/web && bun run generate-pwa-assets`: Generate PWA assets

## Verification before deployment

Run `bun run check-types`, `bun run build`, `bun run test:backend`, `bun run test:layout`, `bun run test:storage` and `bun test apps/web/domain-tests`. Backend tests configure their own databases: use the backend runner rather than combining all integration files in one Bun test process. Optional GPU/live tests may skip when their prerequisites are unavailable; skipped tests are not coverage of those features.

After starting the application, also check the editor, import/export, sign-up/sign-in, and the sharing flow with synthetic accounts. Passkeys need a supported browser authenticator and HTTPS or localhost. See [hosting and operational checks](docs/self-hosting.md).

Run `bun audit` before publishing or deploying. As of 2026-12-09, the lockfile audit returns no advisories and exits successfully; see the [current dependency security review](docs/dependency-security-review.md) for updated versions and validation. The advisory feed can change independently of the lockfile. Do not treat a successful build as a clean dependency audit or a guarantee against unknown vulnerabilities.
