// Small controlled form pieces the custom-content blocks share. They are plain labelled
// elements, so every control has a name a screen reader announces and a tab stop.

import Icon from '../Icon';
import { plainIssueMessage } from './issueWords';

export function Field({ label, children, className = '' }) {
  return (
    <label className={`fcb-field-label ${className}`.trim()}>
      {label}
      {children}
    </label>
  );
}

// A whole number the author types; an empty box reads as "not set" (undefined).
/**
 * @param {{ value: number | undefined, onChange: (value: number | undefined) => void, min?: number, max?: number, label?: string, className?: string } & Omit<import('react').InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>} props
 */
export function NumberInput({ value, onChange, min, max, label, className = '', ...rest }) {
  return (
    <input
      type="number"
      className={`fcb-input ${className}`.trim()}
      aria-label={label}
      min={min}
      max={max}
      value={value ?? ''}
      onChange={(event) => {
        const text = event.target.value;
        onChange(text === '' ? undefined : Math.trunc(Number(text)));
      }}
      {...rest}
    />
  );
}

// A menu that always lists the value it holds. A <select> whose value is missing from its options
// silently shows the first option, which reads as a different choice than the one stored.
export function withCurrent(options, value, label = value) {
  return value === undefined || value === '' || options.some((option) => option.id === value) ? options : [...options, { id: value, label }];
}

/**
 * @param {{ value: string | undefined, onChange: (value: string) => void, options?: readonly { id: string, label: string }[], label?: string, className?: string, placeholder?: string, children?: import('react').ReactNode } & Omit<import('react').SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'>} props
 */
export function SelectInput({ value, onChange, options, label, className = '', placeholder, children, ...rest }) {
  return (
    <select
      className={`fcb-select ${className}`.trim()}
      aria-label={label}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
      {...rest}
    >
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {children ??
        options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
    </select>
  );
}

// One choice out of a few, as a row of buttons: the role is a radio group so the state is
// announced, and each option is a real button the keyboard reaches.
export function Segmented({ value, onChange, options, label, className = '' }) {
  return (
    <div role="radiogroup" aria-label={label} className={`flex flex-wrap gap-2 ${className}`.trim()}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={value === option.id}
          className={`fcb-mode-button${value === option.id ? ' is-active' : ''}`}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function RemoveButton({ onClick, label }) {
  return (
    <button type="button" className="fcb-icon-button" aria-label={label} title={label} onClick={onClick}>
      <Icon name="close" />
    </button>
  );
}

export function Issues({ issues }) {
  if (!issues || issues.length === 0) return null;
  return (
    <ul role="alert" className="fcb-custom-issues">
      {issues.map((issue) => (
        <li key={`${issue.path}:${issue.message}`}>{plainIssueMessage(issue)}</li>
      ))}
    </ul>
  );
}

// What a dialog's held-back Add (or Save changes) button is waiting for: the first thing missing, in
// the author's words, and how many more. The button names this note as its description.
export function HeldBackNote({ id, issues, editing = false, draft = null }) {
  if (issues.length === 0) return null;
  const first = plainIssueMessage(issues[0], draft).replace(/\.$/, '');
  return (
    <p id={id} className="fcb-custom-needs mr-auto" data-testid="add-needs">
      {editing ? 'To save: ' : 'To add it: '}
      {first.charAt(0).toLowerCase() + first.slice(1)}
      {issues.length > 1 ? ` (and ${issues.length - 1} more)` : '.'}
    </p>
  );
}
