import { RULESET_MODES } from '../rulesetPreferences';

export function rulesLabel(mode) {
  return mode === 'all' ? 'All content' : mode;
}

// Radio groups keep arrow-key navigation and announce the selected edition.
// Each surface owns its choice. Browsing never changes a character or default.
export default function RulesVersion({ name, value, disabled = false, onChange, modes = RULESET_MODES }) {
  return (
    <fieldset className="fcb-version" disabled={disabled}>
      <legend className="fcb-field-label">Rules version</legend>
      <div>
        {modes.map((mode) => (
          <label key={mode} title={mode === 'all' ? 'Both editions and shared content' : `${mode} and shared content`}>
            <input
              type="radio"
              name={name}
              value={mode}
              checked={value === mode}
              className="sr-only"
              onChange={() => onChange(mode)}
            />
            <span>{rulesLabel(mode)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
