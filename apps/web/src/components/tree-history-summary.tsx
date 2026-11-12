import { useEffect, useState } from "react";
import { listTreeHistory, type TreeHistoryList } from "../auth/tree-api";

const operations: Record<string, string> = { create_tree: "Stammbaum angelegt", update_tree: "Stammbaum bearbeitet", create_person: "Person hinzugefügt", update_person: "Person bearbeitet", delete_person: "Person gelöscht",
  create_relationship: "Relation hinzugefügt", update_relationship: "Relation bearbeitet", restore_revision: "Stand wiederhergestellt", undo_change: "Änderung zurückgenommen", baseline: "Ausgangsstand" };

export function TreeHistorySummary({ treeId, version, disabled = false, onOpen }: { treeId: string | null; version: number; disabled?: boolean; onOpen: (revision?: number) => void }) {
  const [history, setHistory] = useState<TreeHistoryList | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setHistory(null); setError("");
    if (!treeId) return;
    setLoading(true);
    void listTreeHistory(treeId).then(result => { if (active) setHistory(result); })
      .catch(error => { if (active) setError(error instanceof Error ? error.message : "Die Historie konnte nicht geladen werden."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [treeId, version, retry]);

  if (!treeId) return <div className="settings-empty-state"><h3>Änderungshistorie</h3><p>Melde dich an und speichere den Stammbaum in deinem Konto, um Änderungen dauerhaft nachzuverfolgen.</p></div>;
  return <div className="settings-history-summary">
    <div className="settings-section-heading"><h3>Letzte Änderungen</h3>{history && <span>Revision {history.currentRevision}</span>}</div>
    {loading && <p role="status">Historie wird geladen…</p>}
    {error && <div role="alert"><p>{error}</p><button type="button" className="control-button" onClick={() => setRetry(value => value + 1)}>Erneut laden</button></div>}
    {history && !history.entries.length && <p>Ab der nächsten gespeicherten Änderung erscheint hier die Historie.</p>}
    {history && history.entries.length > 0 && <ol className="settings-history-list">
      {history.entries.slice(0, 5).map(entry => <li key={entry.revision}><button type="button" disabled={disabled} onClick={() => onOpen(entry.revision)}>
        <span className="settings-history-revision">#{entry.revision}<span>{entry.source === "import" ? "Archive import" : entry.source === "mcp" ? "MCP" : entry.source === "baseline" ? "Basis" : "Web"}</span></span>
        <span className="settings-history-description"><strong>{operations[entry.operation] || entry.operation}</strong><span>{entry.actorName}</span>
          <time dateTime={new Date(entry.createdAt).toISOString()}>{new Date(entry.createdAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}</time></span>
        <span aria-hidden="true" className="settings-history-chevron">›</span>
      </button></li>)}
    </ol>}
    {history && history.entries.length > 0 && <button type="button" className="full-width-control control-button" onClick={() => onOpen()} disabled={loading || disabled}>Vollständigen Verlauf öffnen</button>}
  </div>;
}
