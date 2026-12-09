import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export type SettingsTab = "file" | "view" | "graph" | "statistics" | "history";
const tabs: Array<{ id: SettingsTab; label: string; path: string }> = [
  { id: "file", label: "Datei", path: "M3 7h7l2-3h9v16H3z M8 12h8 M12 9v6 M8 17h8" },
  { id: "view", label: "Ansicht", path: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0" },
  { id: "history", label: "History", path: "M3 11a9 9 0 1 1 2.5 7 M3 4v7h7 M12 7v6l4 2" },
  { id: "graph", label: "Graph settings", path: "M4 5h16 M4 12h16 M4 19h16 M8 3v4 M16 10v4 M10 17v4" },
  { id: "statistics", label: "Statistics", path: "M5 20V10 M12 20V4 M19 20v-7" },
];

export function SettingsTabs({ active, onChange, onOpenResearch }: { active: SettingsTab; onChange: (tab: SettingsTab) => void; onOpenResearch: () => Promise<void> }) {
  const [openingResearch, setOpeningResearch] = useState(false);
  const opening = useRef(false);
  return <SidebarTabs active={active} onChange={onChange} items={tabs} prefix="settings" label="Settings categories" action={
    <button type="button" className="settings-research-action" aria-label="Forschung" aria-busy={openingResearch} disabled={openingResearch} onClick={() => {
      if (opening.current) return;
      opening.current = true;
      setOpeningResearch(true);
      void onOpenResearch().catch(() => {}).finally(() => { opening.current = false; setOpeningResearch(false); });
    }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 4h7l2 2 2-2h7v16h-7l-2 2-2-2H3z M12 6v16" /></svg>
      <span>{openingResearch ? 'Öffnen…' : 'Forschung'}</span>
    </button>
  } />;
}

export type PersonEditorTab = "details" | "relations";
const personTabs: Array<{ id: PersonEditorTab; label: string; path: string }> = [
  { id: "details", label: "Details", path: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21v-2a8 8 0 0 1 16 0v2" },
  { id: "relations", label: "Relationen", path: "M10 5H4v5h6z M20 15h-6v5h6z M7 10v7h7 M10 7h7v8" },
];
export function PersonEditorTabs({ active, onChange }: { active: PersonEditorTab; onChange: (tab: PersonEditorTab) => void }) {
  return <SidebarTabs active={active} onChange={onChange} items={personTabs} prefix="person-editor" label="Person editor categories" />;
}

function SidebarTabs<T extends string>({ active, onChange, items, prefix, label, action }: {
  active: T; onChange: (tab: T) => void; items: Array<{ id: T; label: string; path: string }>; prefix: string; label: string; action?: ReactNode;
}) {
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = nav.current;
    if (!element) return;
    let frame = 0;
    const update = () => {
      const selected = element.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!selected || !selected.offsetWidth) return;
      element.style.setProperty('--tab-x', `${selected.offsetLeft}px`);
      element.style.setProperty('--tab-y', `${selected.offsetTop}px`);
      element.style.setProperty('--tab-width', `${selected.offsetWidth}px`);
      element.style.setProperty('--tab-height', `${selected.offsetHeight}px`);
      if (!element.dataset.indicatorReady) {
        frame = requestAnimationFrame(() => { element.dataset.indicatorReady = 'true'; });
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    element.querySelectorAll('button').forEach(button => observer.observe(button));
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [active]);
  return <nav ref={nav} className={`settings-tabs settings-tabs-with-labels${prefix === 'settings' ? ' settings-category-tabs' : ''}`} aria-label={label} data-active-index={items.findIndex(tab => tab.id === active)} style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
    <span className="sidebar-tab-indicator" aria-hidden="true" />
    <div role="tablist" aria-label={label} style={{ display: 'contents' }}>
    {items.map((tab, index) => <button type="button" role="tab" id={`${prefix}-tab-${tab.id}`} key={tab.id}
      aria-label={tab.label} aria-controls={`${prefix}-panel-${tab.id}`} aria-selected={active === tab.id} tabIndex={active === tab.id ? 0 : -1}
      onClick={() => onChange(tab.id)} onKeyDown={event => {
        const next = event.key === "ArrowRight" ? (index + 1) % items.length : event.key === "ArrowLeft" ? (index + items.length - 1) % items.length
          : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : -1;
        if (next === -1) return;
        event.preventDefault();
        onChange(items[next]!.id);
        document.getElementById(`${prefix}-tab-${items[next]!.id}`)?.focus();
      }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={tab.path} /></svg>
      <span>{tab.label}</span>
    </button>)}
    </div>
    {action}
  </nav>;
}
