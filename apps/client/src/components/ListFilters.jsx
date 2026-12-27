import { useId, useRef, useState } from 'react';
import Icon from './Icon';

// Keep the match total and the escape from a filtered list visible even when
// the extra fields are folded away.
export default function ListFilters({ children = null, summary, count, hasSearch, onClear }) {
  const [expanded, setExpanded] = useState(false);
  const fieldsId = useId();
  const toggle = useRef(null);
  return (
    <div className="fcb-list-filters">
      <div className="fcb-content-summary">
        <span role="status">{summary}</span>
        {children && (
          <button
            ref={toggle}
            className="fcb-button fcb-filter-toggle"
            type="button"
            aria-expanded={expanded}
            aria-controls={fieldsId}
            onClick={() => setExpanded(!expanded)}
          >
            <Icon name="points" /> Filters
            {count > 0 && <strong>{count}</strong>}
            <Icon name="chevron-down" />
          </button>
        )}
        {(count > 0 || hasSearch) && (
          <button
            type="button"
            className="fcb-button fcb-reset"
            aria-label="Clear filters"
            onClick={() => {
              toggle.current?.focus();
              onClear();
            }}
          >
            <Icon name="close" /> Clear
          </button>
        )}
      </div>
      {children && <div id={fieldsId} hidden={!expanded}>{children}</div>}
    </div>
  );
}
