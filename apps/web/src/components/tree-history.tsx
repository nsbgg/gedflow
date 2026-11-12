import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { describeHistoryDifferences } from "../utils/history-summary";
import { applyTreeHistory, getTreeHistory, listTreeHistory, previewTreeHistory,
  type HistoryDifference, type TreeHistoryDetail, type TreeHistoryEntry, type TreeHistoryPreview } from "../auth/tree-api";

const operations: Record<string, string> = { create_tree: "Tree created", update_tree: "Tree edited", create_person: "Person added", update_person: "Person edited", delete_person: "Person deleted",
  create_relationship: "Relationship added", update_relationship: "Relationship edited", restore_revision: "Earlier version restored", undo_change: "Change undone", baseline: "Existing state" };
function Differences({ differences }: { differences: HistoryDifference[] }) {
  const [visible, setVisible] = useState(30);
  useEffect(() => setVisible(30), [differences]);
  if (!differences.length) return <p className="history-empty">No content changes.</p>;
  const summaries = describeHistoryDifferences(differences);
  if (!summaries.length) return <p className="history-empty">No content changes.</p>;
  return <div className="history-differences"><ol className="history-change-list">
    {summaries.slice(0, visible).map((summary, index) => <li key={`${summary}-${index}`} className="history-change-card"><p className="history-change-summary">{summary}</p></li>)}
  </ol>{visible < summaries.length && <button className="history-load-more" type="button" onClick={() => setVisible(count => count + 30)}>Show 30 more of {summaries.length} changes</button>}</div>;
}
export function TreeHistory({ treeId, initialRevision, onClose, onApplied }: { treeId: string; initialRevision?: number; onClose: () => void; onApplied: () => Promise<void> }) {
  const [entries, setEntries] = useState<TreeHistoryEntry[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [detail, setDetail] = useState<TreeHistoryDetail | null>(null);
  const [preview, setPreview] = useState<TreeHistoryPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [applied, setApplied] = useState(false);
  const requestId = useRef("");
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => { if (preview) dialogRef.current?.focus(); }, [preview]);

  useEffect(() => {
    let active = true;
    const previousFocus = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    setBusy(true);
    void listTreeHistory(treeId).then(async result => {
      if (active) { setEntries(result.entries); setCursor(result.nextCursor); }
      if (initialRevision !== undefined) {
        const selected = await getTreeHistory(treeId, initialRevision);
        if (active) setDetail(selected);
      }
    })
      .catch(error => { if (active) setError(error instanceof Error ? error.message : "History could not be loaded."); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; previousFocus?.focus(); };
  }, [treeId, initialRevision]);

  async function select(entry: TreeHistoryEntry) {
    setBusy(true); setError(""); setPreview(null); setApplied(false);
    try { setDetail(await getTreeHistory(treeId, entry.revision)); }
    catch (error) { setError(error instanceof Error ? error.message : "Entry could not be loaded."); }
    finally { setBusy(false); }
  }
  async function review(mode: "undo" | "restore") {
    if (!detail) return;
    setBusy(true); setError("");
    try { setPreview(await previewTreeHistory(treeId, detail.revision, mode)); requestId.current = crypto.randomUUID(); }
    catch (error) { setError(error instanceof Error ? error.message : "This change conflicts with a later edit."); }
    finally { setBusy(false); }
  }
  async function apply() {
    if (!preview) return;
    setBusy(true); setError("");
    let saved = false;
    try {
      await applyTreeHistory(treeId, preview, requestId.current);
      saved = true; setApplied(true);
      await onApplied();
      onClose();
    } catch (error) {
      setError(`${saved ? "The change was saved, but the view could not refresh. Reload the page. " : ""}${error instanceof Error ? error.message : "The operation could not be completed."}`);
    } finally { setBusy(false); }
  }
  function closeOrCancel() {
    if (preview) { setPreview(null); setError(""); dialogRef.current?.focus(); }
    else onClose();
  }
  async function loadMore() {
    if (cursor === null) return;
    setBusy(true); setError("");
    try { const result = await listTreeHistory(treeId, cursor); setEntries(items => [...items, ...result.entries]); setCursor(result.nextCursor); }
    catch (error) { setError(error instanceof Error ? error.message : "History could not be loaded."); }
    finally { setBusy(false); }
  }

  return createPortal(<div className="tree-history-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) closeOrCancel(); }}>
    <section className="tree-history-dialog" role="dialog" aria-modal="true" aria-labelledby="tree-history-title" tabIndex={-1} ref={dialogRef}
      onKeyDown={event => {
        if (event.key === "Escape" && !busy) closeOrCancel();
        if (event.key === "Tab") {
          const controls = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]') || [])];
          const first = controls[0], last = controls.at(-1);
          if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialogRef.current)) { event.preventDefault(); first?.focus(); }
        }
      }}>
      <header className="history-dialog-header"><div><span className="history-eyebrow">{preview ? "Review action" : "Your family tree"}</span><h2 id="tree-history-title">{preview ? preview.mode === "undo" ? "Undo this change?" : `Restore revision ${preview.targetRevision}?` : "Change history"}</h2><p>{preview ? "Review the differences before applying this version." : treeId === "guest:current" ? "Changes saved in this browser." : "Changes from your account and MCP connections."}</p></div><button type="button" className="history-close" onClick={closeOrCancel} disabled={busy} aria-label={preview ? "Back to history" : "Close history"}>×</button></header>
      {error && <p role="alert" className="location-error">{error}</p>}
      {busy && <p role="status" className="history-status">{preview ? "Saving version…" : "Loading history…"}</p>}
      {preview ? <div className="history-confirm-view"><div className="history-confirm-notice"><span aria-hidden="true">↺</span><div><strong>{preview.mode === "undo" ? "Reverse this change" : "Replace the current tree"}</strong><p>{preview.mode === "undo" ? treeId === "guest:current" ? "The latest guest change will be reversed." : "Only this change is reversed. Unrelated later edits are kept." : "The current tree will be replaced with this version. Later revisions remain available in history."}</p></div></div><div className="history-detail-heading"><div><span className="history-eyebrow">Compared with current revision {preview.currentRevision}</span><h3>{preview.differences.length} {preview.differences.length === 1 ? "change" : "changes"}</h3></div></div><Differences differences={preview.differences} /><div className="history-actions"><button type="button" className="control-button" disabled={busy} onClick={closeOrCancel}>Back to history</button><button type="button" className="control-button control-button-lime" disabled={busy || applied || !preview.differences.length} onClick={() => void apply()}>Confirm {preview.mode === "undo" ? "undo" : "restore"}</button></div></div> : <div className="tree-history-content"><nav aria-label="Tree revisions">
        {!entries.length && !busy && <p>History starts with your next saved change. Earlier edits cannot be reconstructed.</p>}
        {entries.map(entry => <button type="button" key={entry.revision} disabled={busy} aria-label={`Revision ${entry.revision}: ${operations[entry.operation] || entry.operation}`} aria-pressed={detail?.revision === entry.revision} onClick={() => void select(entry)}>
          <span className="history-revision-number">#{entry.revision}<span>{entry.source === "import" ? "Archive import" : entry.source === "mcp" ? "MCP" : entry.source === "baseline" ? "Baseline" : "Web"}</span></span>
          <strong>{operations[entry.operation] || entry.operation}</strong>
          <span className="history-revision-meta">{entry.actorName}</span>
          <time dateTime={new Date(entry.createdAt).toISOString()}>{new Date(entry.createdAt).toLocaleString()}</time>
        </button>)}
        {cursor !== null && <button type="button" disabled={busy} onClick={() => void loadMore()}>Load earlier changes</button>}
      </nav><div className="tree-history-detail">
        {!detail && <p className="history-empty">Select a revision to inspect its changes.</p>}
        {detail && <><div className="history-detail-heading"><div><span className="history-eyebrow">Revision {detail.revision}{detail.targetRevision !== null ? ` · Based on #${detail.targetRevision}` : ""}</span><h3>{operations[detail.operation] || detail.operation}</h3></div><span className="history-change-count">{detail.differences.length} {detail.differences.length === 1 ? "change" : "changes"}</span></div><Differences differences={detail.differences} />
          <div className="history-actions"><button type="button" className="control-button" disabled={busy || !detail.canUndo || applied} onClick={() => void review("undo")}>Undo this change</button>
            <button type="button" className="control-button control-button-lime" disabled={busy || applied} onClick={() => void review("restore")}>Restore this version</button></div></>}
      </div></div>}
    </section>
  </div>, document.body);
}
