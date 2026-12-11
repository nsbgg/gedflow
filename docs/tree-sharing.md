# Sharing and collaboration

Open **Account → tree details → Sharing**. Only the tree owner manages access.
Choose a role and **Maximum people** (1–1000), then select **Create invitation link**.
Copy the resulting link and send it to the intended people. No recipient email is
required and no email is sent automatically. General account registration stays open.

The recipient signs in or registers, verifies their own email, and chooses
**Request access**. This only creates a pending request: no private tree data,
history or saved layout becomes readable. The owner reviews the person's account
in **Access requests** and explicitly approves or rejects it. Only approval creates
membership. The recipient can check the status and then open the tree from their
account. The link is retained in the current tab's session storage across sign-in
and 2FA redirects; dismissal removes this local reminder.
Opening another invitation in an already mounted account page updates the notice
without reloading. Responses belonging to an older link are discarded when the
link changes or the notice is dismissed.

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

- Links expire after seven days. At most 30 active links may exist per tree.
- The maximum counts approved distinct accounts, including already registered
  users. Pending requests consume no places. Duplicate requests/approval of the
  same request do not consume another place. Removing a member does not restore
  previously used capacity. Creating a new link is an explicit new allowance.
- Only a token hash is stored. The raw link is returned once and uses a URL fragment,
  so it is not sent in the initial HTTP request or ordinary referrer headers.
- Requesting access requires an authenticated verified account, an active link
  and remaining capacity. It is not bound to a pre-entered email. Approval is
  owner-only, bound to the tree/request, and checks expiry/revocation/capacity in
  the transaction that creates membership. Concurrent approvals cannot exceed
  the limit. Forwarding a link can create another request, never automatic access.
- Already authorized members retain their existing role when following another
  link; a link cannot silently upgrade them. Requests are account-specific and
  cannot be inspected by another applicant.
- Owners can revoke links, reject requests, change roles and remove access.
  The owner role cannot be reassigned. Role changes/removal invalidate old pending
  requests for the account so they cannot restore previous access. Existing
  approved membership survives link expiry/revocation; removing membership is a
  separate action.
- Each subsequent tree/history/edit request checks the current membership. Changes
  take effect on the next server request. Previously downloaded or already visible
  data cannot be recalled. Connected editors receive the new redacted view automatically.
- Stored layouts remain attached to the tree. Owners and current editors can reuse
  and replace its geometry; viewers cannot load private layout snapshots. Account
  archives contain layouts for currently owned trees only.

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

Account trees also retain their latest compatible layout per view in the database without
an inactivity timeout or session/device binding. Opening the same tree with the
same data, view settings and layout-engine version uses those saved positions
directly, without an automatic recalculation. Force layout refresh explicitly
calculates and saves a replacement. A changed input or view still requires a
compatible result. Switching roots, modes or generation depths keeps the other
saved view variants intact. Browser-local layouts never bypass current account access.
Deleting the tree cascades to its layout snapshot and positions. Guest layouts
remain local and expire after 30 minutes of inactivity.
To bound persistent storage, each tree accepts up to 64 saved views and 64 MB of
layout data (5 MB per submitted snapshot). Reaching a limit rejects additional
storage with a visible save warning; it never evicts existing positioning.

## Deployment and tests

For limited links and approval requests, apply **0013_limited_invitation_links.sql**
before starting the updated API. It revokes old email-bound invitation links and
clears their obsolete recipient field; existing memberships are preserved.
Owners must issue replacement links where needed. Migration **0012_orphan_dates_cleanup.sql**
also removes existing unreferenced normalized dates, retaining values referenced
by any surviving event, relationship, name or residence.

The new flow does not implement E2EE. Existing server-side access and viewer
privacy rules remain in force. Run `bun run db:migrate` for an existing installation;
do not reset a populated database. These migrations must precede the new API/UI.

Apply additive migration **0009_sleepy_johnny_blaze.sql** before starting the API.
Existing trees remain private; migration does not create invitations or grant access.
Account deletion still removes owned trees and their memberships/invitations through
foreign-key cascades, while trees owned by other people remain intact.

For durable positioning, apply **0011_permanent_tree_layout.sql** before running
the updated API (`bun run db:migrate`). It preserves the newest existing owner
snapshot per surviving account tree, view and engine, including expired session
snapshots still present in the database, and their normalized positions. Orphan
and guest-session rows are not converted into permanent account data.

Live presence and layout sharing currently run in **one API process**. Deploy one
API instance; multiple instances need a shared presence/locking coordinator before
being supported. Worker threads for layout calculations do not count as API instances.
The shared LibSQL client serializes database operations with active transactions,
including ordinary authentication queries, to prevent local SQLite write-lock
collisions. Inside a transaction callback, use its supplied `tx` for queries;
using the global `db` there would wait behind that same transaction. Nested
`tx.transaction` savepoints remain available. This client queue does not coordinate
separate API processes or external database connections.
Forward `/collaboration/*` to the API with streaming enabled (no proxy buffering)
and a long read timeout. It uses the configured `CORS_ORIGIN` and authenticated
HTTP cookies. No new database migration is needed for ephemeral presence.

Run `bun test apps/server/tests/tree-sharing.test.ts --timeout 30000`. Tests use
synthetic accounts and cover owner-only controls, hashed/expired links,
unverified recipients, server-side redaction, viewer write/history denial,
editor attribution, conflicts, role downgrades and immediate revocation.
Stored-layout tests also verify that caches cannot bypass viewer restrictions or
leak through account exports.
Run `bun test apps/server/tests/collaboration-stream.test.ts --timeout 30000`
separately for live sessions, presence privacy, revision events and revocation.
The backend test runner starts each database integration file in a fresh process.
Run `bun test apps/server/tests/invitation-links.test.ts --timeout 30000` for
limited links, pending requests, owner approval, concurrent capacity checks,
duplicate approvals, role preservation and transaction rollback after a failed
membership insert. Migration tests also verify legacy-link invalidation.
