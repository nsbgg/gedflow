import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight, ChartNoAxesColumn, X } from 'lucide-react';
import type { Data } from '../types/data';
import { calculateTreeStatistics, type ParentBirthRecord, type PersonAgeAtBirth } from '../utils/tree-statistics';
import { getDisplayName } from '../utils/chart-data';
import { formatGenealogyDate } from '@gedflow/api/domain/date-format';
import { getTreeContributions, type ContributionSummary } from '../auth/statistics-api';
import '../styles/tree-statistics.css';

export function OpenStatisticsLink({ treeId, compact = false }: { treeId: string; compact?: boolean }) {
  return <Link className={`statistics-page-link${compact ? ' statistics-page-link-compact' : ''}`} to="/statistics" search={{ treeId }}>
    <ChartNoAxesColumn className="statistics-link-icon" aria-hidden="true" />
    <span><strong>Explore statistics</strong>{!compact && <small>People, generations and family milestones</small>}</span>
    <ArrowUpRight aria-hidden="true" />
  </Link>;
}

function StatisticsInfo({ label, children, interactive = false }: { label: string; children: ReactNode; interactive?: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const button = useRef<HTMLButtonElement>(null);
  const tooltip = useRef<HTMLSpanElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keepOpen = () => { clearTimeout(closeTimer.current); setOpen(true); };
  const close = () => { button.current?.focus(); setOpen(false); };
  const leave = () => {
    closeTimer.current = setTimeout(() => {
      if (document.activeElement !== button.current && !tooltip.current?.contains(document.activeElement)) setOpen(false);
    }, 100);
  };
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (tooltip.current?.contains(document.activeElement)) button.current?.focus();
      setOpen(false);
    };
    document.addEventListener('keydown', dismiss);
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !button.current?.contains(event.target) && !tooltip.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => { document.removeEventListener('keydown', dismiss); document.removeEventListener('pointerdown', outside); };
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      if (!button.current || !tooltip.current) return;
      const anchor = button.current.getBoundingClientRect();
      const bounds = tooltip.current.getBoundingClientRect();
      const top = anchor.top - bounds.height - 8;
      setPosition({
        top: Math.max(12, Math.min(top >= 12 ? top : anchor.bottom + 8, window.innerHeight - bounds.height - 12)),
        left: Math.max(12, Math.min(anchor.right - bounds.width, window.innerWidth - bounds.width - 12)),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, children]);
  const explanation = <span ref={tooltip} className={`statistics-info-tooltip${interactive ? ' statistics-info-dialog' : ''}`} id={id} role={interactive ? 'dialog' : 'tooltip'} aria-label={interactive ? label : undefined} hidden={!open}
    tabIndex={-1} style={position} onMouseEnter={keepOpen} onMouseLeave={leave}
    onBlur={event => { if (event.relatedTarget !== button.current && !tooltip.current?.contains(event.relatedTarget)) setOpen(false); }}>
    {interactive && <span className="statistics-popup-heading"><strong>Family at this birth</strong><button type="button" className="statistics-popup-close" aria-label="Close birth details" onClick={close}><X size={16} aria-hidden="true" /></button></span>}
    {children}
    {interactive && <span className="statistics-popup-footer">Select a name to show this person in the tree.</span>}
  </span>;
  return <span className="statistics-info" onMouseEnter={keepOpen} onMouseLeave={leave}>
    <button className="statistics-info-button" type="button" aria-label={label} aria-describedby={interactive ? undefined : id}
      aria-haspopup={interactive ? 'dialog' : undefined} aria-expanded={interactive ? open : undefined} aria-controls={interactive ? id : undefined}
      ref={button} onFocus={keepOpen} onBlur={event => { if (!tooltip.current?.contains(event.relatedTarget)) setOpen(false); }} onClick={keepOpen}
      aria-keyshortcuts="ArrowDown" onKeyDown={event => {
        if ((event.key === 'ArrowDown' || (interactive && event.key === 'Tab' && !event.shiftKey)) && open) { event.preventDefault(); event.stopPropagation(); tooltip.current?.focus(); }
      }}><span aria-hidden="true">i</span></button>
    {open ? createPortal(explanation, document.body) : explanation}
  </span>;
}

function ParentAgeValue({ label, age, records, data, treeId, showLaterBirths = false }: { label: string; age: number | null; records: ParentBirthRecord[]; data: Data; treeId?: string; showLaterBirths?: boolean }) {
  const people = new Map(data.map(person => [person.id, person]));
  const name = (id: string) => people.has(id) ? getDisplayName(people.get(id)!) : 'Unknown person';
  const personLink = (id: string) => <Link className="statistics-person-link" to="/editor" search={{ treeId: treeId || 'guest:current', personId: id }} aria-label={`Show ${name(id)} in tree`}>{name(id)}<ArrowUpRight size={13} aria-hidden="true" /></Link>;
  const atBirth = (person: PersonAgeAtBirth) => {
    const age = person.age === null ? null : `${person.estimated ? 'about ' : ''}${person.age.toLocaleString()}`;
    return person.deceasedBeforeBirth ? `Deceased before this birth${age === null ? '' : ` (aged ${age})`}`
      : person.notBornYet ? 'Not yet born' : age === null ? 'Age unknown' : `${age} years`;
  };
  const laterInterval = (child: ParentBirthRecord['laterChildren'][number]) => {
    const parts = [[child.years, 'year'], [child.months, 'month'], [child.days, 'day']] as const;
    return `${child.estimated ? 'About ' : ''}${parts.filter(([value]) => value).map(([value, unit]) => `${value} ${unit}${value === 1 ? '' : 's'}`).join(', ')} later`;
  };
  return <div className="tree-statistics-parent-record">
    <dt><span>{label}</span>{records.length > 0 && <StatisticsInfo interactive label={`${label}: family at this birth`}>
      {records.map(record => <span className="statistics-birth-record" key={JSON.stringify([record.parentId, record.childId])}>
        <span className="statistics-birth-parent">{personLink(record.parentId)}<strong>{record.age.toLocaleString()} years</strong></span>
        <span className="statistics-birth-event">Birth of {personLink(record.childId)}<time dateTime={record.birthDate}>{formatGenealogyDate(record.birthDate)}</time></span>
        <span className="statistics-birth-group">Partner / co-parent of this child</span>
        {record.otherParents.length ? record.otherParents.map(person => <span className="statistics-birth-person" key={person.personId}>{personLink(person.personId)} <span>{atBirth(person)}</span></span>) : <span className="statistics-popup-empty">Not recorded</span>}
        <span className="statistics-birth-group">Recorded children at this birth</span>
        {record.children.filter(person => !showLaterBirths || !record.laterChildren.some(child => child.personId === person.personId)).map(person => <span className={`statistics-birth-person${person.personId === record.childId ? ' statistics-birth-newborn' : ''}`} key={person.personId}><span>{personLink(person.personId)}{person.personId === record.childId && <small>Newborn</small>}</span> <span>{atBirth(person)}</span></span>)}
        {showLaterBirths && <>
          <span className="statistics-birth-group">Later births</span>
          {record.laterChildren.length ? record.laterChildren.map(child => <span className="statistics-birth-person" key={child.personId}>
            <span>{personLink(child.personId)}<small><time dateTime={/^\d{4}-\d{2}-\d{2}$/.test(child.birthDate) ? child.birthDate : undefined}>{formatGenealogyDate(child.birthDate)}</time></small></span>
            <span>{laterInterval(child)}</span>
          </span>) : <span className="statistics-popup-empty">No later births with usable dates recorded.</span>}
        </>}
      </span>)}
    </StatisticsInfo>}</dt>
    <dd>{age === null ? 'Not available' : `${age.toLocaleString()} years`}
      {records.length > 0 && <span className="statistics-record-names">{[...new Set(records.map(record => record.parentId))].map(id => <span key={id}>{personLink(id)}</span>)}</span>}
    </dd>
  </div>;
}

export function TreeStatistics({ data, treeId, canReadHistory = false }: { data: Data; treeId?: string; canReadHistory?: boolean }) {
  const statistics = useMemo(() => calculateTreeStatistics(data), [data]);
  const [contributions, setContributions] = useState<ContributionSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const accountHistory = Boolean(treeId && treeId !== 'guest:current' && canReadHistory);
  useEffect(() => {
    setContributions(null); setError(''); setLoading(false);
    if (!accountHistory || !treeId) return;
    const controller = new AbortController();
    setLoading(true);
    void getTreeContributions(treeId, controller.signal).then(result => {
      if (!controller.signal.aborted) setContributions(result);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Contributions could not be loaded.');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [treeId, accountHistory, data, retry]);
  const average = (value: number | null) => value === null ? 'Not available' : `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} years`;

  const headingId = useId();
  return <section className="tree-statistics" aria-labelledby={headingId}>
    <header><h2 id={headingId}>Tree statistics</h2><p>As of <time dateTime={statistics.asOf}>{formatGenealogyDate(statistics.asOf)}</time></p></header>
    {!statistics.people && <p className="tree-statistics-note">Add a person or import a family tree to start collecting statistics.</p>}
    <div className="tree-statistics-section-heading"><h3>People in this tree</h3>
      <StatisticsInfo label="How life status is counted">A manual Living, Unknown or Deceased choice takes priority. In automatic mode, death records or a birth more than 130 years ago indicate deceased; otherwise a valid birth date or year within 130 years indicates living. Missing, invalid or future birth dates leave the status unknown. Existing explicit living/deceased flags remain supported.</StatisticsInfo>
    </div>
    <dl className="tree-statistics-counts">
      <div className="tree-statistics-total"><dt>Total people</dt><dd>{statistics.people.toLocaleString()}</dd></div>
      <div className="tree-statistics-living"><dt>Living</dt><dd>{statistics.living.toLocaleString()}</dd></div>
      <div className="tree-statistics-deceased"><dt>Deceased</dt><dd>{statistics.deceased.toLocaleString()}</dd></div>
      <div className="tree-statistics-unknown"><dt>Unknown status</dt><dd>{statistics.unknown.toLocaleString()}</dd></div>
    </dl>
    {statistics.people > 0 && <div className="tree-statistics-status-bar" aria-hidden="true">
      {statistics.living > 0 && <span className="tree-statistics-living" style={{ flex: statistics.living }} />}
      {statistics.deceased > 0 && <span className="tree-statistics-deceased" style={{ flex: statistics.deceased }} />}
      {statistics.unknown > 0 && <span className="tree-statistics-unknown" style={{ flex: statistics.unknown }} />}
    </div>}
    <div className="tree-statistics-section-heading"><h3>Years represented</h3>
      <StatisticsInfo label="How ages are calculated">Age statistics use {statistics.ageSampleSize.toLocaleString()} of {statistics.people.toLocaleString()} people; {statistics.excludedAges.toLocaleString()} are excluded. Only complete, exact, valid birth dates and a known life status are used. Living ages run to today; deceased ages require an exact death date. Approximate, year-only, future and inconsistent dates are excluded. Years are completed birthdays, not a life expectancy estimate.</StatisticsInfo>
    </div>
    <dl className="tree-statistics-values">
      <div><dt>Total attained years</dt><dd>{statistics.totalYears.toLocaleString()}</dd></div>
      <div><dt>Average attained age</dt><dd>{average(statistics.averageAge)}</dd></div>
      <div><dt>Average lifespan, deceased people</dt><dd>{average(statistics.averageLifespan)}</dd></div>
    </dl>
    <div className="tree-statistics-section-heading"><h3>Family structure</h3>
      <StatisticsInfo label="How family structure is counted">Generations count the longest known parent-child chain across all families, including the first person. An isolated person is one generation; cycles make the count unavailable. Biological, adoptive, foster, step and custom parent-child relationships are included; guardianships are excluded. Average known siblings counts each person sharing at least one parent once, including half siblings. All people enter the average, including those with no known siblings. Missing family records can lower the result.</StatisticsInfo>
    </div>
    <dl className="tree-statistics-values">
      <div><dt>Generations</dt><dd>{statistics.generations === null ? 'Not available' : statistics.generations.toLocaleString()}</dd></div>
      <div><dt>Average known siblings</dt><dd>{statistics.averageSiblings === null ? 'Not available' : statistics.averageSiblings.toLocaleString(undefined, { maximumFractionDigits: 1 })}</dd></div>
    </dl>
    <div className="tree-statistics-section-heading"><h3>Age at childbirth</h3>
      <StatisticsInfo label="How parent ages are calculated">Based on {statistics.parentAgeSampleSize.toLocaleString()} biological parent-child pairs with complete, exact, valid birth dates. Each parent is counted for each child's birth, once per pair. Ages are completed birthdays at the child's birth. Untyped legacy parent-child links are treated as biological. Adoptive, foster, step, custom and guardianship relationships are excluded, as are future births or children born on or before their parent's birth date. Life status is not required.</StatisticsInfo>
    </div>
    <dl className="tree-statistics-values">
      <div><dt>Average parent age</dt><dd>{average(statistics.averageParentAge)}</dd></div>
      <ParentAgeValue showLaterBirths label="Youngest parent" age={statistics.youngestParentAge} records={statistics.youngestParentBirths} data={data} treeId={treeId} />
      <ParentAgeValue label="Oldest parent" age={statistics.oldestParentAge} records={statistics.oldestParentBirths} data={data} treeId={treeId} />
    </dl>
    <div className="tree-statistics-section-heading"><h3>Contributions</h3>
      {accountHistory && <StatisticsInfo label="How contributions are counted">People are counted when first added or imported in recorded web/MCP history, including people deleted later. Restores do not count as new people. Baselines and imported history are not credited to claimed authors{contributions ? ` (${contributions.excludedImportedRevisions.toLocaleString()} imported revisions excluded)` : ''}. Deleted accounts are grouped as former contributors.</StatisticsInfo>}
    </div>
    {!accountHistory && <p className="tree-statistics-note">{treeId === 'guest:current' || !treeId
      ? 'Guest trees do not identify individual account authors. Account contribution statistics are available to owners and editors of saved account trees.'
      : 'Contribution history is available to the tree owner and editors.'}</p>}
    {accountHistory && <>
      {loading && <p role="status">Loading contributions…</p>}
      {error && <div><p role="alert" className="location-error">{error}</p><button className="control-button" type="button" onClick={() => setRetry(value => value + 1)}>Retry contributions</button></div>}
      {contributions && !contributions.contributors.length && <p className="tree-statistics-note">No attributable changes have been recorded yet. Older work cannot be reconstructed.</p>}
      {!!contributions?.contributors.length && <div className="tree-statistics-table-wrap"><table><caption>Recorded account contributions</caption><thead><tr><th scope="col">Contributor</th><th scope="col">People added</th><th scope="col">Changes</th></tr></thead><tbody>
        {contributions.contributors.map(contributor => <tr key={contributor.userId ?? 'former-contributors'}><th scope="row">{contributor.name}</th><td>{contributor.peopleAdded.toLocaleString()}</td><td>{contributor.revisions.toLocaleString()}</td></tr>)}
      </tbody></table></div>}
    </>}
  </section>;
}
