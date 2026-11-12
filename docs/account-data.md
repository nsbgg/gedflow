# Account export and deletion

Account → **Your data** provides an account archive and permanent deletion.
Both operations require an authenticated session and the current password.
Five password-confirmed requests per account per minute are allowed, including
failed attempts. An expired/sensitive session can require signing in again;
accounts with 2FA complete the normal second-factor sign-in first.

## Export

Choose **Export account**, confirm the current password and download the JSON.
The archive uses `format: "gedflow-account"`, `version: 1` and contains:

- Profile details and account creation/update timestamps.
- Owned family-tree documents, inline images and available version history.
- MCP connection metadata, passkey labels and creation timestamps.
- Session metadata, configured sign-in providers, import metadata and saved
  account layout snapshots.
- Membership roles and invitations created by the account, without invitation tokens.

It excludes passwords/hashes, session tokens, MCP bearer tokens/hashes, passkey
credential material, authenticator secrets and recovery codes. Public MCP token
prefixes remain connection metadata. Other owners' tree documents are excluded.
Browser guest data is stored separately and is not part of the account archive.
Shared trees owned by somebody else are not included. Exported layouts belong to
currently owned trees only; previous shared-tree caches remain stored but are not
returned by the account archive.

Keep the download private: it contains personal family information. This account
archive is not a GedFlow tree import file. To produce an importable single-tree
file, use **Export GedFlow** in the editor. Archive restoration is not implemented.

## Deletion

Choose **Delete account**, read the existing confirmation dialog, enter the
current password and type `DELETE`. Cancellation has no effect.

Deletion runs in a database transaction. The user and owned trees are removed;
foreign-key cascades delete normalized people, images, history, credentials,
sessions, passkeys and MCP tokens. Account import metadata is removed explicitly.
Outstanding reset/second-factor tokens and pending passkey ceremonies linked to
the account are removed as well.
Unreferenced normalized dates belonging to the deleted trees are removed;
dates still referenced by other data are retained. History attribution in another
owner's tree becomes **Deleted account**. Other owners' trees and browser guest
data are retained. The browser returns to the signed-out account page.

The operation has no undo. Previously downloaded archives and offline database
backups are separate copies and are not modified by this operation. Manage backup
retention separately. The database connection enables SQLite foreign keys at
startup; deletion fails closed if cascading constraints are not enabled.

No additional schema migration is needed beyond migrations 0006–0008 used by
account security. Current local installations with those fields already applied
must not replay their SQL.

## Validation

`bun test apps/server/tests/account-data.test.ts --timeout 30000`

Tests use a temporary synthetic database. They check password confirmation,
owner isolation, omission of credentials, rejection of caller-supplied owner IDs,
transaction rollback, cascading removal, session/MCP revocation and attempt limits.
