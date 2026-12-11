import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { ArrowLeft, Pencil, Share2 } from "lucide-react";
import { authClient } from "../auth/client";
import { getAccountTree, updateAccountTree, type AccountTreeDocument } from "../auth/tree-api";
import { GedFlowToast } from "../components/gedflow-toast";
import { createGedflowJson, parseGedflowJson } from "../utils/gedflow-json";
import { readRelationshipTypeDefinitions } from '../utils/relationship-type-definitions';
import { RelationshipTypeSettings } from '../components/relationship-type-settings';
import { OpenStatisticsLink, TreeStatistics } from '../components/tree-statistics';
import { OpenResearchLink } from '../components/open-research-link';
import { readResearchData } from '@gedflow/api/domain/research';
import '../styles/research.css';
import { TreeSharing } from '../components/tree-sharing';

export default function AccountTreeDetailsPage() {
  const navigate = useNavigate();
  const { treeId = "" } = useParams({ strict: false });
  const session = authClient.useSession();
  const [tree, setTree] = useState<AccountTreeDocument | null>(null);
  const [title, setTitle] = useState("");
  const [editingTitle, setEditingTitle] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (session.isPending || !treeId) return;
    if (!session.data?.user) {
      setLoading(false);
      setError("Sign in to manage your family trees.");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void getAccountTree(treeId).then((result) => {
      if (cancelled) return;
      if (!result) {
        setError("This family tree could not be found.");
        return;
      }
      setTree(result);
      setTitle(result.title);
    }).catch((loadError: unknown) => {
      console.error("Family tree details could not be loaded", loadError);
      if (!cancelled) setError("Family tree details could not be loaded.");
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [treeId, session.data?.user?.id, session.isPending]);

  async function saveTitle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextTitle = title.trim();
    if (!tree || !nextTitle || nextTitle.length > 80) {
      setMessage("Enter a name between 1 and 80 characters.");
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const result = await updateAccountTree(tree.id, parseGedflowJson(tree.data), nextTitle);
      if (!result.updated) throw new Error("The family tree was not updated.");
      setTree({ ...tree, title: nextTitle, revision: result.revision });
      setEditingTitle(false);
      setMessage("Family tree name saved.");
    } catch (saveError: unknown) {
      console.error("Family tree name could not be saved", saveError);
      setMessage("The family tree name could not be saved. Reload the page and try again.");
    } finally {
      setSaving(false);
    }
  }

  function openTree() {
    window.localStorage.setItem("gedflow-active-tree-id", treeId);
    void navigate({ to: "/editor" });
  }

  function discardTitleEdit() {
    setTitle(tree?.title || "");
    setEditingTitle(false);
    setMessage(null);
  }

  return <main className="account-page account-tree-details-page">
    <header className="account-page-header">
      <button type="button" className="account-back-button" onClick={() => void navigate({ to: "/account" })} aria-label="Back to account" title="Back to account"><ArrowLeft aria-hidden="true" /></button>
      <div>
        <span className="account-page-eyebrow">Workspace</span>
        <h1>{tree?.title || "Family tree details"}</h1>
      </div>
      {tree && <button type="button" className="account-tree-open" onClick={openTree}>Open tree</button>}
    </header>

    {loading && <p className="account-page-muted">Loading family tree…</p>}
    {error && <p className="account-page-error" role="alert">{error}</p>}
    {!loading && tree && <div className="account-tree-details-grid">
      <div className="account-tree-details-column">
        <section className="account-page-card account-tree-details-card">
          <div className="account-card-heading">
            <div><span className="account-page-eyebrow">Details</span><h2>Family tree name</h2></div>
          </div>
          <form className="account-tree-name-form" onSubmit={(event) => void saveTitle(event)}>
            <div className="account-tree-name-row">
              {editingTitle
                ? <input className="account-profile-input" aria-label="Family tree name" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} required autoFocus />
                : <span className="account-profile-value">{tree.title}</span>}
              <div className="account-profile-row-actions">
                {editingTitle ? <>
                  <button type="button" className="account-profile-cancel" onClick={discardTitleEdit} disabled={saving} aria-label="Discard family tree name changes" title="Discard changes">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                  </button>
                  <button type="submit" className="account-profile-save" disabled={saving || title.trim() === tree.title} aria-label="Save family tree name" title={saving ? "Saving" : "Save changes"}>
                    {saving ? <span className="account-profile-saving" aria-hidden="true" /> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4.5 4.5L19 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                  </button>
                </> : <button type="button" className="account-profile-edit" disabled={tree.role === 'viewer'} aria-label="Edit family tree name" title="Edit name" onClick={() => { setTitle(tree.title); setEditingTitle(true); setMessage(null); }}>
                  <Pencil aria-hidden="true" />
                </button>}
              </div>
            </div>
          </form>
          <dl className="account-tree-metadata">
            <div><dt>People</dt><dd>{parseGedflowJson(tree.data).length}</dd></div>
            <div><dt>Format</dt><dd>{tree.sourceFormat || "native"}</dd></div>
            <div><dt>Revision</dt><dd>{tree.revision}</dd></div>
          </dl>
        </section>
        <section className="account-page-card account-tree-details-card">
          <OpenStatisticsLink treeId={tree.id} />
          <TreeStatistics data={parseGedflowJson(tree.data)} treeId={tree.id} canReadHistory={tree.role !== 'viewer'} />
        </section>
        <section className="account-page-card account-tree-details-card"><OpenResearchLink treeId={tree.id} /></section>
      </div>
      <div className="account-tree-details-column">
        <section className="account-page-card account-tree-details-card">
          <h2>Graph settings</h2>
          <RelationshipTypeSettings definitions={readRelationshipTypeDefinitions(tree.data)} data={parseGedflowJson(tree.data)} readOnly={tree.role === 'viewer'} onChange={async definitions => {
            const data = parseGedflowJson(tree.data);
            const result = await updateAccountTree(tree.id, data, undefined, 'update_tree', definitions);
            setTree({ ...tree, data: createGedflowJson(data, { title: tree.title, relationshipTypes: definitions, research: readResearchData(tree.data) }), revision: result.revision });
          }} />
        </section>
        <section className="account-page-card account-tree-details-card">
          <div className="account-card-heading">
            <div><span className="account-page-eyebrow">Access</span><h2>Sharing</h2></div>
            <Share2 aria-hidden="true" />
          </div>
          <TreeSharing key={`${session.data?.user?.id}:${tree.id}:${tree.role}`} treeId={tree.id} role={tree.role || 'owner'} />
        </section>
      </div>
    </div>}
    {message && <GedFlowToast kind={message.includes("could not") || message.includes("Enter") ? "error" : "success"} message={message} />}
  </main>;
}
