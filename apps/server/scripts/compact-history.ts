import { db } from "@gedflow/db";
import { compactTreeHistory, expandTreeHistory } from "@gedflow/api/services/tree-history-compaction";

// Uses the server's DATABASE_URL. No history content or credentials are logged.
const expand = process.argv.includes("--expand");
const treeId = process.argv.slice(2).find(argument => argument !== "--expand");
let compacted = 0;
try {
  while (true) {
    const batch = expand ? await expandTreeHistory({ treeId, limit: 20 }) : await compactTreeHistory({ treeId, limit: 20 });
    const changed = "expanded" in batch ? batch.expanded : batch.compacted;
    compacted += changed;
    console.log(JSON.stringify({ operation: expand ? "expand" : "compact", processed: compacted, batch: changed }));
    if (!batch.scanned) break;
  }
} finally { (db as any).$client.close(); }
