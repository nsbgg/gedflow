import { useId, useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import { relationshipPathPatterns, type RelationshipTypeDefinition } from '@gedflow/api/domain/relationship-types';
import { getRelationshipPathDash } from '../renderers/relationship-path-style';
import './relationship-path-design.css';

type PathStyle = NonNullable<RelationshipTypeDefinition['pathStyle']>;
const defaultStyle: PathStyle = { color: '#696969', width: 2, lineStyle: 'solid' };

export function RelationshipPathDesign({ value, kind, onChange }: {
  value: PathStyle | undefined;
  kind: RelationshipTypeDefinition['type'];
  onChange: (value: PathStyle | undefined) => void;
}) {
  const id = useId();
  const previous = useRef<PathStyle>(defaultStyle);
  const custom = !!value;
  const style = { ...defaultStyle, ...value };
  const pattern = relationshipPathPatterns.find(item => item.value === style.lineStyle)!;
  const color = custom ? style.color : '#696969';
  const dash = custom ? getRelationshipPathDash(style) : kind === 'partner' ? '2 4' : null;
  const update = (patch: Partial<PathStyle>) => onChange({ ...style, ...patch });
  return <fieldset className="relationship-path-design">
    <legend>Relation path</legend>
    <fieldset className="relationship-path-mode">
      <legend>Appearance</legend>
      {(['default', 'custom'] as const).map(mode => <label key={mode}>
        <input type="radio" name={`${id}-mode`} value={mode} checked={custom === (mode === 'custom')} onChange={() => {
          if (mode === 'default') { if (value) previous.current = value; onChange(undefined); }
          else onChange({ ...defaultStyle, ...previous.current });
        }} />
        <span>{mode === 'custom' ? 'Custom design' : 'Default'}</span>
      </label>)}
    </fieldset>
    <div className="relationship-path-stage">
      <svg className="relationship-path-preview" viewBox="0 0 240 104" role="img" aria-label={`Relation path preview: ${custom ? pattern.label : 'Default'}`}>
        <path d="M34 36 V68 H206 V36" fill="none" stroke={color} strokeWidth={custom ? style.width : 1} strokeDasharray={dash || undefined} strokeLinecap="round" strokeLinejoin="round" />
        {[6, 178].map((x, index) => <g key={x}><rect x={x} y="12" width="56" height="24" rx="5" /><text x={x + 28} y="28" textAnchor="middle">Person {index + 1}</text></g>)}
      </svg>
      <p className="relationship-path-stage-caption">{custom ? `${pattern.label} · ${style.width} px` : 'Follows the graph’s default style'}</p>
    </div>
    {custom && <div className="relationship-path-controls">
      <fieldset className="relationship-path-patterns"><legend>Line pattern</legend>
        <div>{relationshipPathPatterns.map(item => <label key={item.value}>
          <input type="radio" name={`${id}-pattern`} value={item.value} checked={style.lineStyle === item.value} onChange={() => update({ lineStyle: item.value })} />
          <span><svg viewBox="0 0 76 16" aria-hidden="true"><path d="M4 8 H72" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={getRelationshipPathDash({ lineStyle: item.value }) || undefined} /></svg><span>{item.label}</span></span>
        </label>)}</div>
      </fieldset>
      <div className="relationship-path-color-row"><div className="relationship-path-field-heading"><label htmlFor={`${id}-color`}>Line color</label><button type="button" className="relationship-path-reset" aria-label="Reset line color to default" title="Reset color to #696969" disabled={style.color!.toLowerCase() === defaultStyle.color} onClick={() => update({ color: defaultStyle.color })}><RotateCcw aria-hidden="true" /></button></div><div className="relationship-path-color-value"><span aria-hidden="true">{style.color!.toUpperCase()}</span><input id={`${id}-color`} name="pathColor" type="color" value={style.color} onInput={event => update({ color: event.currentTarget.value })} /></div></div>
      <div className="relationship-path-width-row"><div><label htmlFor={`${id}-width`}>Line width</label><div className="relationship-path-field-actions"><output htmlFor={`${id}-width`}>{style.width} px</output><button type="button" className="relationship-path-reset" aria-label="Reset line width to default" title="Reset width to 2 px" disabled={style.width === defaultStyle.width} onClick={() => update({ width: defaultStyle.width })}><RotateCcw aria-hidden="true" /></button></div></div><input id={`${id}-width`} name="pathWidth" type="range" aria-label="Relation line width" aria-valuetext={`${style.width} pixels`} min="1" max="6" step="0.5" value={style.width} onChange={event => update({ width: Number(event.target.value) })} /><div className="relationship-path-width-scale" aria-hidden="true"><span>Fine</span><span>Bold</span></div></div>
    </div>}
  </fieldset>;
}
