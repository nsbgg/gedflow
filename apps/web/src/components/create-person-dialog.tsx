import { useEffect, useId, useRef, useState, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import { emptyPersonDraft, personDraftValidationError, type PersonDraft } from "../utils/person-draft";
import type { NewPersonConnection } from "../utils/create-person";
import { SearchableSelect } from "./searchable-select";

export function CreatePersonDialog({ firstPerson, selectedPerson, renderFields, onCreate, onCancel }: {
  firstPerson: boolean;
  selectedPerson: { id: string; name: string } | null;
  renderFields: (draft: PersonDraft, setDraft: Dispatch<SetStateAction<PersonDraft>>, onImageBusyChange: (busy: boolean) => void) => ReactNode;
  onCreate: (draft: PersonDraft, connection?: NewPersonConnection) => Promise<void>;
  onCancel: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState(emptyPersonDraft);
  const [relationship, setRelationship] = useState<"" | "none" | NewPersonConnection["type"]>("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [imagesBusy, setImagesBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hasRelationship = relationship !== "" && relationship !== "none";
  const canCreate = draft.name.trim() && !personDraftValidationError(draft) && !busy && !imagesBusy && (!selectedPerson || relationship);
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLInputElement>('input:not([type="hidden"])')?.focus();
    return () => previousFocus?.focus({ preventScroll: true });
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canCreate) return;
    setBusy(true);
    setError("");
    try {
      await onCreate({ ...draft, name: draft.name.trim() }, selectedPerson && hasRelationship ? {
        personId: selectedPerson.id, type: relationship as NewPersonConnection["type"], startDate, endDate,
      } : undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "This person could not be added. Please try again.");
      setBusy(false);
    }
  }

  return createPortal(<div className="app-dialog-backdrop" onMouseDown={event => {
    if (event.target === event.currentTarget && !busy) onCancel();
  }}>
    <form ref={dialog} className="app-dialog create-person-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId} aria-busy={busy} onSubmit={event => void submit(event)} onKeyDown={event => {
      if (event.key === "Escape" && !busy && !(event.target as HTMLElement).closest('[role="combobox"]')) onCancel();
      if (event.key !== "Tab") return;
      const controls = [...dialog.current!.querySelectorAll<HTMLElement>('button:enabled, input:enabled, textarea:enabled, [tabindex="0"]')]
        .filter(control => control.getClientRects().length && control.getAttribute("aria-hidden") !== "true");
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }}>
      <div className="create-person-heading"><h2 id={titleId}>Add person</h2><button type="button" className="app-dialog-close" onClick={onCancel} disabled={busy} aria-label="Close dialog">×</button></div>
      <p id={descriptionId}>{firstPerson ? "This person will be the root of your new family tree." : "Add their details now. All fields except the name are optional."}</p>
      <div className="create-person-body">
        <fieldset disabled={busy} className="create-person-fields">
          {selectedPerson && <fieldset className="person-details-group create-person-relationship">
            <legend>Relationship to {selectedPerson.name}</legend>
            <label>The new person is
              <SearchableSelect aria-label={`Relationship to ${selectedPerson.name}`} value={relationship} onChange={event => setRelationship(event.target.value as typeof relationship)}>
                <option value="" disabled>Choose relationship</option>
                <option value="spouse">Partner of {selectedPerson.name}</option>
                <option value="parent">Parent of {selectedPerson.name}</option>
                <option value="child">Child of {selectedPerson.name}</option>
                <option value="none">No relationship</option>
              </SearchableSelect>
            </label>
            {hasRelationship && <div className="create-person-relationship-dates">
              <label>Relationship start date<input value={startDate} onChange={event => setStartDate(event.target.value)} placeholder="dd.mm.yyyy (optional)" /></label>
              <label>Relationship end date<input value={endDate} onChange={event => setEndDate(event.target.value)} placeholder="dd.mm.yyyy (optional)" /></label>
            </div>}
          </fieldset>}
          {renderFields(draft, setDraft, setImagesBusy)}
        </fieldset>
      </div>
      {error && <p className="create-person-error" role="alert">{error}</p>}
      <div className="app-dialog-actions"><button type="button" className="app-dialog-cancel" onClick={onCancel} disabled={busy}>Cancel</button><button type="submit" className="create-person-submit" disabled={!canCreate}>{busy ? "Adding person…" : imagesBusy ? "Loading images…" : "Add person"}</button></div>
    </form>
  </div>, document.body);
}
