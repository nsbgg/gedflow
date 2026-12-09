# Tree change history

Account trees record changes from the web editor and authenticated MCP connections.
The **History** tab in the tree's left Settings menu shows the five latest changes
with revision, actor, source and timestamp. Select an entry to open its details,
or open the complete history for earlier revisions and action previews. The
other Settings tabs group import/export under **Datei** and graph controls under
**Ansicht**. Guest trees remain
temporary browser data and do not acquire account history.

Guest imports retain their included revisions in compact chunks in browser
storage. Repeated snapshots and media are shared within each chunk. Expanded
records from older installations remain readable. Guest activity and periodic
expiry checks use a separate small metadata record, so clicking or typing does
not clone or rewrite the tree and all of its history. Deletion and inactivity
expiry remove both records; damaged history is reported instead of being silently
replaced by a new baseline.

## Storage and migration

Apply [0003_tree_history.sql](../packages/db/src/migrations/0003_tree_history.sql)
and the additive [0004_history_objects.sql](../packages/db/src/migrations/0004_history_objects.sql)
before deploying the updated API. The latter only adds a table for immutable
history objects; existing history rows are not rewritten by the schema migration.
Tests apply all migrations to a fresh temporary database with foreign keys enabled.

Creation, web saves, MCP person/relationship edits, undo and restoration write
the document, normalized genealogy records and history row in the same database
transaction. MCP/history idempotency receipts are part of that transaction.
A failed history insert rolls everything back, including newly inserted objects.
History rows refer to before/after manifests by SHA-256. Manifests retain the
tree title, document metadata and ordered lists of content-addressed person,
relationship and image records. Only changed entities and manifests are new.
Strings of at least 4096 characters, including inline image data in raw import
fields, are stored separately and shared between records. Tagged encoding avoids
confusing user data with references. JSON object keys are canonicalized while
array order and values are preserved. Restoring an existing state reuses objects.

Objects are scoped to a tree (including identical images in different trees),
loaded in bounded batches and verified against their hashes. A missing/damaged
object aborts recovery rather than returning partial data. Tree deletion also
deletes its objects. No public object lookup endpoint is provided. The current
tree document and normalized live image tables keep their existing format;
deduplication applies to history storage.

### Existing history and rollback

Legacy full snapshots remain readable alongside the new references. From
`apps/server`, run `bun run history:compact` (optionally followed by a tree ID)
to convert old history. Each revision commits independently; rerunning skips
completed entries. Back up the database first. Interrupted or failed conversions
leave the affected revision untouched. The current tree/revision is unchanged.
All API processes must use the compatible reader before new reference writes.

For rollback to an older full-snapshot-only application, stop API writes and run
`bun run history:expand` with this code first. It expands entries atomically and
retains objects, then the older application can read the snapshots again. Leave
the additive table in place. Recompact when upgrading again.

Storage measurements compare UTF-8 history JSON/object payloads. On the synthetic
401-person, 13-revision fixture with a repeated 100 KB inline image, storage drops
from 8,885,053 to 551,978 bytes (93.8%). This excludes database/index overhead and
does not claim immediate shrinking of the SQLite file: freed pages can be reused.

Existing trees receive a baseline at their current revision on their first saved
edit. The system cannot reconstruct revisions from before history was enabled.
Tree deletion cascades to its history. History is accessible only to the tree
owner and invited editors; viewers cannot read full history. MCP read tokens may
inspect authorized history, and applying changes requires write access.
Actor names and MCP connection names are captured without storing token secrets.
Private tree API responses use `Cache-Control: no-store`.

## Undo versus restore

**Undo this change** compares the selected revision's before and after states by
entity ID and individual fields, including nested import data. It reverses those
fields only if they still match the selected change's result. Unrelated later
edits survive. Later edits to the same field or entity, and dangling relationship
or image references, produce a conflict; nothing is saved. Arrays inside an
entity (names, notes, events and relationship participants) are atomic fields.

**Restore this version** replaces the whole current document and title with the
selected revision. Its preview explicitly shows what will change, including
later edits being replaced. Every earlier version remains available.

Both actions create a new revision. Undoing an undo provides redo when there is
no conflicting later change. Apply requires the preview's current revision, so
a concurrent edit invalidates the preview rather than being overwritten. Retry
with the same `requestId` after an uncertain response; reuse with different action
parameters is rejected. The web view fetches the saved document and asks the
backend to calculate its layout after applying the history action.

## Portable export and import

GedFlow JSON exports with **Save version history** use portable history archive
version 2. Shared string and object dictionaries store repeated media and records
once instead of repeating entire snapshots in the download. Every before/after
snapshot and revision metadata is retained. This avoids browser string limits for
large histories and reduces the request size when importing them again.

The importer accepts both the original version 1 archives and version 2. Older
applications need an update to import version 2. No database migration is needed:
this transport format is separate from the stored content-addressed history.
`tree.historyExport` accepts `compact: true`; callers that omit it still receive
version 1. Import validates dictionary references, nesting and expanded resource
budgets before canonical validation and storage. Owner checks apply to both paths.
There is no fixed revision-count ceiling: an imported archive can be exported
again with its destination baseline and subsequent edits. Both legacy and compact
archives use the same logical resource budgets (including nesting, document size
and total expanded work). Large imports write bounded batches inside one
transaction; a failure in any batch rolls back every imported revision.

During local development, restart the API after changing workspace packages if
Bun reports that imported files are outside the project directory and will not be
watched. Reloading the browser alone does not update that running API. A 400 error
rejecting the `compact` key means the server still uses the older export schema.

When research is excluded, snapshot documents are filtered and their dictionaries
rebuilt so omitted research cannot remain in unused dictionary entries.

## API and MCP

Protected tRPC procedures: `tree.history`, `tree.historyDetail`,
`tree.historyPreview`, `tree.historyApply`.

MCP tools: `list_history`, `get_history`, `preview_history`, `apply_history`.
List accepts `treeId`, optional `beforeRevision` and `limit` (maximum 50).
Detail accepts `treeId` and `revision`. Preview additionally accepts
`mode: "undo" | "restore"`. Apply additionally requires `expectedRevision` and
`requestId`. After a conflict, inspect the current tree and obtain a new preview.

## Verification

`bun test apps/server/tests/mcp-integration.test.ts` exercises actual MCP HTTP
requests, web router saves, owner isolation, read-only tokens, overlapping edits,
stale revisions, idempotency, normalized recovery, history retention, cascade
deletion and a database trigger that forces a history-insert failure.

`bun test apps/server/tests/tree-history-diff.test.ts` covers field-level undo,
nested import data, restored/deleted fields and entities, ordering and immutable
snapshots. Firefox MCP additionally verifies the real history dialog, undo of a
name while preserving a later note, and refresh of the displayed person card.
