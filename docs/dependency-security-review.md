# Dependency security review

## Current review — 2026-12-09

`bun audit --json` returns `{}` with exit code 0 for the complete lockfile. No
advisory exclusions or allowlists were added. This is a point-in-time dependency
audit, not a penetration test or a guarantee against unknown vulnerabilities.

The security update keeps compatible major versions:

- Runtime and SQLite-client WebSocket dependencies resolve `ws` 8.23.1. The
  Chrome tooling dependency retains major 7 and resolves `ws` 7.5.14.
- Workspace overrides require `cross-spawn` 7.1.1, `terser` 5.51.3, `glob` 14.0.6
  and `minimatch` 11.0.10. The latter also fixes the additional cache-poisoning
  advisory affecting 11.0.6–11.0.9.
- Registry integrity values, physical dependency resolution and
  `bun install --ignore-scripts --frozen-lockfile` were checked. Updating only a
  workspace's direct `ws` declaration can leave older transitive copies behind;
  verify the complete dependency graph and installed resolution too.

The application review also adds caller-scoped admission limits to public
geocoding; see [the research documentation](./research.md). Synthetic security
tests and independent reviews cover authorization, upload handling, export
privacy, spoofed client headers and geocoding contention. Deployed proxy trust,
TLS and hosting controls require separate deployment verification.
