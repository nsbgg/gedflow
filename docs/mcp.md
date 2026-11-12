# Private MCP connections

GedFlow exposes a stateless Streamable HTTP MCP endpoint at `/mcp` on the API
server (locally `http://localhost:3000/mcp`). It uses personal bearer tokens,
not browser cookies or OAuth. Each token belongs to one signed-in account and
can access only that account's saved trees. Guest trees must first be saved.

## Connect with Executor MCP

1. Open **Account → MCP connections** in GedFlow.
2. Enter a connection name, choose **Read only** or **Read and edit**, and set
   an expiration date or select **No expiration date**.
3. Create the token and copy it before dismissing the one-time display.
4. In Executor's overlay (`http://localhost:4789/`), add a Streamable HTTP
   server with the endpoint displayed in GedFlow and this request header:

   ```text
   Authorization: Bearer <your-token>
   ```

Create an independent token for every client connection. There is no one-token
restriction. Account → MCP connections lists token names, access, expiration
and last use. **Revoke** removes a token immediately; its next request is denied.
Other tokens remain valid. Secrets cannot be retrieved later; create a replacement
if one is lost. Only SHA-256 token hashes are stored in the database.

Use HTTPS for remote clients. Keep bearer tokens in the client's secret storage;
do not put them into URLs, repository files or conversation messages. The API
rejects unrecognized browser origins and limits MCP traffic per IP and account.

## Tools

| Tool | Purpose | Write access |
| --- | --- | --- |
| `list_trees` | Owned tree IDs, titles and revisions | No |
| `get_tree` | Tree revision and person/relationship counts | No |
| `search_people` | Find people by ID or name; up to 100 results | No |
| `get_person` | Person details and their relationships | No |
| `create_person` | Add a person, optionally with birth date/place | Yes |
| `update_person` | Update name, gender, living status or notes | Yes |
| `create_relationship` | Add a partnership, parent-child, guardian or other relation | Yes |
| `update_relationship` | Update participants, type and dates | Yes |

Every edit takes `treeId`, the current `expectedRevision`, and a unique
`requestId`. The response contains the new revision. Retry an identical edit
with the same request ID to avoid creating duplicates. Reusing that ID for
different data fails. If a revision conflict occurs, read the tree again and
use a new request ID for the revised operation. Concurrent browser saves obey
the same revision checks, so a stale tab cannot overwrite MCP changes.

For example, after reading revision 0:

```json
{
  "name": "create_person",
  "arguments": {
    "treeId": "<owned-tree-id>",
    "expectedRevision": 0,
    "requestId": "<unique-operation-id>",
    "name": "Example Person",
    "gender": "U",
    "birthDate": "1900"
  }
}
```

A partnership has exactly two `personIds` and no `childIds`. A `parent_child`
relation has one or two parent IDs in `personIds` and one or more `childIds`.
Participants must already exist in the same tree. Self-relations, duplicate
participants and ancestry cycles are rejected. Cousin partnerships are allowed.
Relationship updates supply the complete participant/type/date fields; omitted
optional dates are cleared. Person updates preserve fields not supplied.

Changes are saved transactionally. Reload an already open tree to see edits
made by another client. This foundation does not yet push live changes into
open browser tabs or provide delete-person/delete-relationship tools.

## Backend execution and deployment

Layout requests run in a bounded pool of persistent CPU workers. Identical
in-flight requests share work; completed results are not cached by that pool,
so **Force layout refresh** starts a fresh calculation. Closing the last
consumer cancels abandoned work cooperatively. Set `GEDFLOW_LAYOUT_WORKERS`
to 1–8 (default 2). Independent layouts can run concurrently; each individual
layout retains the deterministic search sequence and exact geometry.

Rank-indexed crossing comparisons, precomputed family membership and child
anchors reduce repeated work without changing score calculations, random seeds
or search budgets. Available OpenCL GPUs can now calculate abstract crossing
scores in binary64. This is enabled automatically, with exact CPU fallback and
an adaptive CPU path for cheap incremental scores. See [GPU setup and verification](./gpu.md).

Database synchronization updates changed people and relationships rather than
replacing every normalized row. The canonical document snapshot remains stored
for compatibility. Revision and idempotency records prevent lost updates and
duplicate retries; this is not a complete audit-history or undo interface.

Apply the additive database migration
[`0002_mcp_tokens_and_tree_revision.sql`](../packages/db/src/migrations/0002_mcp_tokens_and_tree_revision.sql)
through the project's migration workflow before starting an existing deployment.
It adds the revision column, token table and operation receipts. Back up the
database first. The local development database was backed up and migrated
during implementation; do not apply the SQL to it a second time.

Validation commands from the repository root:

```sh
bun run test:backend
bun run test:layout
bun test apps/web/layout-tests/layout-cancellation.test.ts
```

The backend tests use isolated temporary databases and a real MCP SDK HTTP
client. They cover account isolation, read/write scopes, expiry, revocation,
person/relation creation and updates, idempotency, conflicts and ancestry checks.
