/**
 * The app's single icon registry. Every icon is drawn on a 24x24 grid with a
 * 1.8 stroke in currentColor, so any two icons sit together at the same weight
 * and inherit the surrounding text colour. Size comes from CSS
 * (`.fcb-icon`, plus the `-sm`/`-lg` variants), never per-call attributes.
 *
 * One action, one icon: pick the name that matches the action a control
 * performs rather than adding a near-duplicate glyph.
 */
const PATHS = {
  shield: <path d="m12 2 8 3v6q0 7-8 11-8-4-8-11V5z" />,
  book: <path d="M12 5Q7 2 2 4v15q5-2 10 1 5-3 10-1V4q-5-2-10 1v15" />,
  swords: <path d="M3 3l5 1 11 12-3 3L4 8zM14 20l6-6m-2 4 3 3M15 10l5-3 1-4-5 1-4 4M9 15l-4 4m-2 2 2-2m-2-5 7 7" />,
  speech: <path d="M3 4h18v12H9l-6 5zM8 9h8m-8 3h5" />,
  diamond: <path d="M12 3 20 12 12 21 4 12Z" />,
  characters: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M16 5a3.5 3.5 0 0 1 0 6.5M18 14a5 5 0 0 1 4 5v1" />
    </>
  ),
  search: (
    <>
      <circle cx="10" cy="10" r="6.75" />
      <path d="m15 15 6 6" />
    </>
  ),
  folder: <path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6ZM3 10h18" />,
  spell: <path d="m10 3 2.2 6.8L19 12l-6.8 2.2L10 21l-2.2-6.8L1 12l6.8-2.2L10 3ZM19 2v5m-2.5-2.5h5M19 17v4m-2-2h4" />,
  item: <path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm0 20V12l9-5M3 7l9 5m-4.5-7.5 9 5" />,
  feat: (
    <>
      <circle cx="12" cy="9" r="6" />
      <path d="M8 14 6 22l6-3 6 3-2-8M10 9l1.5 1.5L14.5 7" />
    </>
  ),
  array: <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />,
  points: <path d="M4 5h16M4 12h16M4 19h16M9 3v4m6 3v4m-8 3v4" />,
  add: <path d="M12 5v14M5 12h14" />,
  remove: <path d="M5 12h14" />,
  delete: <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />,
  edit: (
    <>
      <path d="m4 20 4.2-1 10.7-10.7-3.2-3.2L5 15.8 4 20Z" />
      <path d="m14.8 6 3.2 3.2" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  // A twenty-sided die: rolling a d20 (an attack, a check, a save).
  roll: (
    <>
      <path d="M12 2.5 20.5 7.25v9.5L12 21.5l-8.5-4.75v-9.5L12 2.5Z" />
      <path d="M12 2.5 7.5 11h9L12 2.5Zm-4.5 8.5 4.5 8 4.5-8M3.5 7.25l4 3.75m13-3.75-4 3.75m-9 0-4 5.75m13-5.75 4 5.75M12 19v2.5" />
    </>
  ),
  heal: <path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20Z" />,
  'short-rest': <path d="M3 6h14v6a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6V6ZM17 7h1a3.5 3.5 0 0 1 0 7h-1M3 21h16" />,
  'long-rest': <path d="M20.8 14.2A9 9 0 0 1 9.8 3.2a9 9 0 1 0 11 11ZM17 3v6m-3-3h6" />,
  history: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 7.75v.5" />
    </>
  ),
  export: (
    <>
      <path d="M12 15V3m0 0L8 7m4-4 4 4" />
      <path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
    </>
  ),
  import: (
    <>
      <path d="M12 3v12m0 0 4-4m-4 4-4-4" />
      <path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 12a8 8 0 1 1-2.6-5.9" />
      <path d="M20 4v4h-4" />
    </>
  ),
  randomize: (
    <>
      <g transform="rotate(-16 12 12)">
        <rect x="3.5" y="3.5" width="17" height="17" rx="3.5" />
        <g fill="currentColor" stroke="none">
          <circle cx="8" cy="8" r="1.4" />
          <circle cx="16" cy="8" r="1.4" />
          <circle cx="12" cy="12" r="1.4" />
          <circle cx="8" cy="16" r="1.4" />
          <circle cx="16" cy="16" r="1.4" />
        </g>
      </g>
    </>
  ),
  learn: (
    <>
      <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H10a2 2 0 0 1 2 2v13a2 2 0 0 0-2-1.5H5.5A1.5 1.5 0 0 1 4 16V5.5Z" />
      <path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H14a2 2 0 0 0-2 2v13a2 2 0 0 1 2-1.5h4.5A1.5 1.5 0 0 0 20 16V5.5Z" />
    </>
  ),
  clear: (
    <>
      <path d="M4 7h16" />
      <path d="M10 11v5m4-5v5" />
      <path d="M6 7h12l-1 12H7L6 7Z" />
    </>
  ),
  save: (
    <>
      <path d="M5 5a1 1 0 0 1 1-1h10l3 3v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5Z" />
      <path d="M8 4v5h7V4" />
      <path d="M8 19v-5h8v5" />
    </>
  ),
  undo: (
    <>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </>
  ),
  // Circular arrows: the "keeps saving by itself" setting, distinct from the
  // disk that means "save now".
  autosave: (
    <>
      <path d="M20 12a8 8 0 0 0-13.7-5.7L4 8.5" />
      <path d="M4 4v4.5h4.5" />
      <path d="M4 12a8 8 0 0 0 13.7 5.7L20 15.5" />
      <path d="M20 20v-4.5h-4.5" />
    </>
  ),
  next: <path d="M4 12h16m-6-6 6 6-6 6" />,
  'chevron-down': <path d="m6 9 6 6 6-6" />,
  'move-up': (
    <>
      <path d="M12 19V5" />
      <path d="m6 11 6-6 6 6" />
    </>
  ),
  'move-down': (
    <>
      <path d="M12 5v14" />
      <path d="m6 13 6 6 6-6" />
    </>
  ),
  show: (
    <>
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  hide: (
    <>
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="m4 4 16 16" />
    </>
  ),
  check: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 2.5 2.5L16 9" />
    </>
  ),
  // A plain tick, no circle: marks the chosen item in a menu.
  tick: <path d="M20 6 9 17l-5-5" />,
  armor: (
    <>
      <path d="M12 3 19 6v5c0 4.5-2.8 8.1-7 10-4.2-1.9-7-5.5-7-10V6l7-3Z" />
      <path d="m8.5 12 2.2 2.2 4.8-4.8" />
    </>
  ),
  unequip: <path d="M12 5v14m0 0-5-5m5 5 5-5" />,
  attune: <path d="M9 7H7a4 4 0 0 0 0 8h2m6-8h2a4 4 0 0 1 0 8h-2M8 12h8" />,
  unattune: (
    <>
      <path d="M9 7H7a4 4 0 0 0 0 8h2m6-8h2a4 4 0 0 1 0 8h-2M8 12h8" />
      <path d="m5 5 14 14" />
    </>
  ),
  card: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1.2" />
      <circle cx="12" cy="12" r="1.2" />
      <circle cx="19" cy="12" r="1.2" />
    </>
  ),
  notes: (
    <>
      <path d="M6 3h9l3 3v15H6V3Z" />
      <path d="M14 3v4h4M9 11h6M9 15h6" />
    </>
  ),
  // Rename / notes: lines of text with a text cursor, so it never reads as the pencil of Edit.
  rename: (
    <>
      <path d="M4 7h9M4 12h6M4 17h9" />
      <path d="M18 5v14M16 5h4M16 19h4" />
    </>
  ),
  extract: (
    <>
      <path d="m4 9 3-5h10l3 5-3 3H7L4 9Z" />
      <path d="M12 20v-8m0 0-3 3m3-3 3 3" />
    </>
  ),
  'main-hand': (
    <>
      <path d="M6 18 18 6" />
      <path d="M14 4h6v6" />
      <path d="m4 20 3-1 1-3" />
    </>
  ),
  'off-hand': (
    <>
      <path d="M18 18 6 6" />
      <path d="M10 4H4v6" />
      <path d="m20 20-3-1-1-3" />
    </>
  ),
  'two-handed': <path d="M4 8h16M4 16h16M7 5v3m10-3v3M7 16v3m10-3v3" />,
  override: (
    <>
      <path d="M4 7h8m4 0h4M4 17h4m4 0h8" />
      <circle cx="14" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </>
  ),
};

export const ICON_NAMES = Object.keys(PATHS);

/** @param {{ name: string, className?: string }} props */
export default function Icon({ name, className }) {
  return (
    <svg
      aria-hidden="true"
      className={className ? `fcb-icon ${className}` : 'fcb-icon'}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.8}
    >
      {PATHS[name] ?? <circle cx="12" cy="12" r="8" />}
    </svg>
  );
}
