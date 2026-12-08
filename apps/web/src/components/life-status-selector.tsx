import { useId, type CSSProperties } from 'react';
import type { PersonDraft } from '../utils/person-draft';
import './life-status-selector.css';

type Selection = NonNullable<PersonDraft['lifeStatus']>;
const choices: Array<{ value: Selection; label: string }> = [
  { value: 'automatic', label: 'Automatic' },
  { value: 'living', label: 'Living' },
  { value: 'unknown', label: 'Unknown' },
  { value: 'deceased', label: 'Deceased' },
];

export function LifeStatusSelector({ value, onChange, disabled = false }: {
  value: Selection; onChange: (value: Selection) => void; disabled?: boolean;
}) {
  const id = useId();
  return <div className="life-status-field">
    <span id={`${id}-label`}>Life status</span>
    <div className="life-status-pill" role="radiogroup" aria-labelledby={`${id}-label`} aria-disabled={disabled || undefined}
      data-value={value} style={{ '--life-status-index': choices.findIndex(choice => choice.value === value) } as CSSProperties}>
      <span className="life-status-pill-indicator" aria-hidden="true" />
      {choices.map(choice => <label key={choice.value}>
        <input type="radio" name={id} value={choice.value} checked={value === choice.value} disabled={disabled}
          onChange={() => onChange(choice.value)} />
        <span>{choice.label}</span>
      </label>)}
    </div>
  </div>;
}
