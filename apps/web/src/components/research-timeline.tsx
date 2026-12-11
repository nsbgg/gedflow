import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ResearchMap, type ResearchViewProps } from './research-map';
import { collectResearchPlaces, filterResearchPlacesByYear, researchYearRange } from '../utils/research-geography';
import { researchTimelineTicks, researchTimelineMinorTicks } from '../utils/research-timeline-ticks';
import { Info, History } from 'lucide-react';
import './research-timeline-design.css';

export function ResearchTimeline(props: ResearchViewProps) {
  const points = useMemo(() => collectResearchPlaces(props.data, props.research), [props.data, props.research]);
  const range = useMemo(() => researchYearRange(points), [points]);
  const [selectedYear, setSelectedYear] = useState<number>();
  const [fullscreenContainer, setFullscreenContainer] = useState<HTMLDivElement | null>(null);
  const year = range ? Math.max(range.min, Math.min(range.max, selectedYear ?? range.max)) : undefined;
  const visible = useMemo(() => year === undefined ? [] : filterResearchPlacesByYear(points, year), [points, year]);
  const undatedCount = points.filter(point => point.year === undefined).length;
  const ticks = range ? researchTimelineTicks(range.min, range.max) : [];
  const minorTicks = range ? researchTimelineMinorTicks(range.min, range.max) : [];
  if (!range) return <section className="research-timeline research-timeline-empty"><History size={36} aria-hidden="true" /><h2>Jede Geschichte beginnt mit einem Datum</h2><p>Ergänze ein Geburtsdatum, einen datierten Wohnort oder das Datum eines Fotos, um die Zeitansicht zu erkunden.</p></section>;
  const controls = <div className="research-timeline-controls">
      <div className="research-timeline-control-heading"><label htmlFor="research-timeline-year"><span>Bis zum Jahr</span><output htmlFor="research-timeline-year">{year}</output></label><span className="research-timeline-entry-count"><strong>{visible.length}</strong><span>{visible.length === 1 ? 'datierter Eintrag' : 'datierte Einträge'}</span></span>
        <details className="research-timeline-help"><summary aria-label="Hinweise zur Zeitansicht"><Info size={17} aria-hidden="true" /></summary><p>Die Ansicht zeigt erfasste Ereignisse bis einschließlich des ausgewählten Jahres. Ungefähre Daten nutzen das angegebene Jahr. Undatierte Einträge{undatedCount ? ` (${undatedCount})` : ''} und Datumsbereiche sind hier ausgeschlossen. Verbindungslinien zeigen gespeicherte Lebensstationen, keine exakten Reiserouten.</p></details>
      </div>
      <div className="research-timeline-ticks" data-density={ticks.length > 24 ? 'dense' : ticks.length > 10 ? 'medium' : 'normal'} aria-hidden="true">{ticks.map(tick => <span key={tick.year} className="research-timeline-tick" data-edge={tick.position === 0 ? 'start' : tick.position === 100 ? 'end' : undefined} style={{ left: `${tick.position}%` }}><span>{tick.year}</span></span>)}</div>
      <div className="research-timeline-minor-ticks" aria-hidden="true">{minorTicks.map(tick => <span key={tick.year} className="research-timeline-minor-tick" data-year={tick.year} style={{ left: `${tick.position}%` }} />)}</div>
      <input id="research-timeline-year" aria-label="Jahr der Zeitansicht" type="range" min={range.min} max={range.max} step="1" value={year} onChange={event => setSelectedYear(Number(event.target.value))} disabled={range.min === range.max} />
      <div className="research-timeline-bounds"><span>{range.min}</span><span>{range.max}</span></div>
    </div>;
  return <section className="research-timeline" aria-label="Zeitansicht der Familie">
    <header className="research-section-heading"><div><h2>Familie im Zeitverlauf</h2><p>Verfolge Lebensstationen und Verbindungen bis zum gewählten Jahr.</p></div><span className="research-timeline-period" aria-label={`Erfasster Zeitraum ${range.min} bis ${range.max}`}>{range.min} – {range.max}</span></header>
    <ResearchMap {...props} points={visible} showPlaceList onFullscreenContainerChange={setFullscreenContainer} />
    {fullscreenContainer ? createPortal(controls, fullscreenContainer) : controls}
  </section>;
}
