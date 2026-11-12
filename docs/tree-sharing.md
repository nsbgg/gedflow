# Sharing and collaboration

Open **Account → tree details → Sharing**. Only the tree owner manages access.
Enter the recipient's email address, choose a role and select **Create invitation**.
Copy the resulting link and send it to that person. No email is sent automatically.

The recipient signs in with the invited account, verifies its email address, opens
the link and explicitly accepts. For 2FA sign-in, reopen the invitation link after
completing sign-in. New membership then appears in Account and opens in the editor.

## Roles and privacy

| Role | Access |
| --- | --- |
| Owner | All records, editing, history, invitations, role changes, access removal and tree deletion. |
| Editor | All records including living people, editing and revision history. Cannot manage sharing or delete the whole tree. |
| Viewer | Read-only graph of deceased people. Living people and unknown life status are omitted. No photos, notes, custom metadata or full history. |

The same shared life-status logic used by the cards recognizes explicit death,
death/burial events and birth dates more than 130 years ago. Unknown status stays
private. Viewer responses are built as new documents to exclude embedded history,
layouts, images and passthrough metadata that could otherwise reveal private names.
Relationships involving hidden people are also omitted. This privacy reduction
happens on the server, including downloads of the returned tree document.
Selecting a visible person as a viewer opens the same person sidebar used by
editors, including its Details and Relationships tabs. Text fields are read-only
and selectable; gender and deceased controls are disabled. Upload, location
editing, relationship mutation and deletion actions are unavailable. Hidden
records and private fields remain excluded by the API.

Editors are trusted collaborators: they can see living people and history and can
download their own copies. Choose Viewer unless full access is intended.

## Invitations and revocation

- Invitations expire after seven days and work once. A new invitation to the same
  address replaces the old pending link. At most 30 invitations are pending per tree.
- Only a token hash is stored. The raw link is returned once and uses a URL fragment,
  so it is not sent in the initial HTTP request or ordinary referrer headers.
- Acceptance checks the verified account email, current invitation and expiry in
  a transaction. Knowing a link alone does not grant access.
- The owner can change Editor/Viewer roles, revoke pending invitations and remove
  accepted access. The owner's role cannot be reassigned through these controls.
  Role changes and access removal also invalidate pending invitations for that
  account, so an older link cannot restore its previous access.
- Each subsequent tree/history/edit request checks the current membership. Changes
  take effect on the next server request. Previously downloaded or already visible
  data cannot be recalled. Connected editors receive the new redacted view automatically.
- Stored layout caches remain intact. Account layout-cache access remains restricted
  to the tree owner. Account archives contain layouts for currently owned trees only.

## Changes and conflicts

Editors' changes are attributed to their own account in the existing history.
Cookie-authenticated server-sent events deliver revision and presence updates to
connected editors. Mutations trigger a check immediately; a one-second fallback
also catches external/MCP changes, expired sessions and permission changes.
The browser loads each revision through the normal authorized tree API, so viewer
filtering also applies to live changes. Guest trees remain local to the browser.

Selecting a person reserves that person for editing. Other collaborators can
inspect the fields but cannot edit them. Checks also cover relationship endpoints,
images, deletion, full-document saves and history restoration on the server.
Selection waits for queued saves before releasing the previous person. Client
heartbeats renew a 30-second lease; disconnects release immediately and missing
heartbeats expire the selection. While offline, editing is disabled. Revision
checks remain in place, including for the same account in multiple tabs.

Parallel edits to different people are retried only when the changed person's
record still exactly matches the original baseline. Overlapping edits and
relationship conflicts are rejected; the local draft is retained with an error.

Other editors' account avatars appear on reserved cards; hover shows their name.
The tree owner can click an avatar to see name, email and role, change access or
remove access after confirmation. These actions use the same owner-only sharing
API. Viewer presence never reveals selections on hidden people.

Account layout requests use normalized input and share both in-flight work and
completed results (positions and connection paths). A completed calculation is
replayed to later consumers with the same input/settings, rather than rerun in
each tab. The bounded server cache holds up to ten results / 32 MiB for five minutes.
Only structural data and layout labels enter shared jobs; notes, images and private
event metadata are excluded. Each browser combines the geometry with its own
current authorized records instead of accepting cached record contents.
Different filters, roots, layout settings and privacy-reduced viewer graphs require
separate results. The first calculation can retain the previous family layout for
incremental positioning. Subsequent consumers use its shared result even if their
previous local layout differs. Guest edits retain their existing behavior.

## Deployment and tests

Apply additive migration **0009_sleepy_johnny_blaze.sql** before starting the API.
Existing trees remain private; migration does not create invitations or grant access.
Account deletion still removes owned trees and their memberships/invitations through
foreign-key cascades, while trees owned by other people remain intact.

Live presence and layout sharing currently run in **one API process**. Deploy one
API instance; multiple instances need a shared presence/locking coordinator before
being supported. Worker threads for layout calculations do not count as API instances.
Forward `/collaboration/*` to the API with streaming enabled (no proxy buffering)
and a long read timeout. It uses the configured `CORS_ORIGIN` and authenticated
HTTP cookies. No new database migration is needed for ephemeral presence.

Run `bun test apps/server/tests/tree-sharing.test.ts --timeout 30000`. Tests use
synthetic accounts and cover owner-only controls, hashed/single-use/expired links,
wrong or unverified recipients, server-side redaction, viewer write/history denial,
editor attribution, conflicts, role downgrades and immediate revocation.
Stored-layout tests also verify that caches cannot bypass viewer restrictions or
leak through account exports.
Run `bun test apps/server/tests/collaboration-stream.test.ts --timeout 30000`
separately for live sessions, presence privacy, revision events and revocation.
The backend test runner starts each database integration file in a fresh process.
