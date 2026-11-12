import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

export function ImportDestinationDialog({ fileName, onChoose, onCancel }: {
  fileName: string; onChoose: (mode: 'replace' | 'append') => void; onCancel: () => void;
}) {
  const titleId = useId(), descriptionId = useId();
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => previous?.focus({ preventScroll: true });
  }, []);
  return createPortal(<div className="app-dialog-backdrop" onMouseDown={event => {
    if (event.target === event.currentTarget) onCancel();
  }}>
    <section ref={dialog} className="app-dialog import-destination-dialog" role="dialog" aria-modal="true"
      aria-labelledby={titleId} aria-describedby={descriptionId} onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); onCancel(); }
        if (event.key !== 'Tab') return;
        const buttons = [...dialog.current!.querySelectorAll<HTMLButtonElement>('button')];
        if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons.at(-1)?.focus(); }
        if (!event.shiftKey && document.activeElement === buttons.at(-1)) { event.preventDefault(); buttons[0]?.focus(); }
      }}>
      <div className="app-dialog-copy"><h2 id={titleId}>Import family tree</h2>
        <p id={descriptionId}>How would you like to import <strong>{fileName}</strong>?</p></div>
      <div className="import-destination-options">
        <button type="button" onClick={() => onChoose('append')}><strong>Add to current tree</strong>
          <span>Keep everyone and add a separate family group. Connect people afterwards in Relationships.</span>
          <small>The combined tree is arranged again. The current history is kept; history from this file is not added.</small></button>
        <button type="button" onClick={() => onChoose('replace')}><strong>Open as another tree</strong>
          <span>Switch to this file and restore its included layout and history, when available.</span>
          <small>For guests, this replaces the tree saved in this browser.</small></button>
      </div>
      <div className="app-dialog-actions"><button type="button" className="app-dialog-cancel" onClick={onCancel}>Cancel</button></div>
    </section>
  </div>, document.body);
}
