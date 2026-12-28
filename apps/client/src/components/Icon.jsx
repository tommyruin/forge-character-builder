import { GLYPHS } from '../icons/glyphs';
import { PEN, dot, ink, ring } from '../icons/pen';

/**
 * The app's single icon registry. Every icon is a centre-line path on a 24x24
 * grid, inked by one pen (`icons/pen.js`) in currentColor, so any two icons
 * sit together at the same weight and inherit the surrounding text colour.
 * Size comes from CSS (`.fcb-icon`, plus the `-sm`/`-lg` variants), never
 * per-call attributes.
 *
 * One action, one icon: pick the name that matches the action a control
 * performs rather than adding a near-duplicate glyph. An arrow into a tray
 * always saves a file to the device, one out of a tray reads one from it.
 */
const DRAWINGS = {
  // The six workspace sections, and what they hold.
  build: 'M10 8L14 4L20 10L16 14ZM13 11L4 20.5',
  spell: 'M12 2.5L17.6 19.8L2.9 9.1H21.1L6.4 19.8Z',
  item:
    'M8 8.5C1.5 14 2 20.5 12 20.5C22 20.5 22.5 14 16 8.5ZM7 8.5H17M8.5 8.5L7 3.5L12 5.5L17 3.5L15.5 8.5',
  manage: 'M4 20.5L15 9.5M7 17.5C3 12 9 4 20.5 3.5C20 13 14 19.5 9 16.5M10.5 14H15.5',
  card: 'M5 3H19V21H5ZM8.5 8H15.5M8.5 12.5H15.5M8.5 17H12',

  // The choices on the Build tab.
  characters: GLYPHS.users,
  swords: GLYPHS.swords,
  book: GLYPHS.book,
  speech: 'M3.5 4.5H20.5V16H11L6 20.5V16H3.5Z',
  shield: GLYPHS.shield,
  feat: `${ring(12, 9, 6)}M8.5 14L7 21.5L12 18.5L17 21.5L15.5 14`,
  diamond: GLYPHS.diamond,
  array: 'M4 4H10V10H4ZM14 4H20V10H14ZM4 14H10V20H4ZM14 14H20V20H14Z',
  points: 'M3.5 6H20.5M3.5 12H20.5M3.5 18H20.5M8 3.5V8.5M16 9.5V14.5M11 15.5V20.5',
  randomize: `M5.5 3.5L20.5 5.5L18.5 20.5L3.5 18.5Z${dot(8.5, 8.5, 0.8)}${dot(12, 12, 0.8)}${dot(15.5, 15.5, 0.8)}`,

  // Playing.
  roll: GLYPHS.d20,
  heal: GLYPHS.heart,
  // A campfire, and a tent.
  'short-rest':
    'M12 2.5C13.5 6.5 17 7.5 17 11.5C17 16.5 7 16.5 7 11.5C7 9 9.5 8.5 9.5 6C11.5 7 12.5 5.5 12 2.5ZM4 21L20 17M4 17L20 21',
  'long-rest': 'M12 4.5L2.5 20.5H21.5ZM12 4.5L9.5 2.5M12 4.5L14.5 2.5M12 11L8.5 20.5M12 11L15.5 20.5',
  history: GLYPHS.clock,
  'level-up': 'M5.5 12L12 5.5L18.5 12M5.5 19L12 12.5L18.5 19',

  // Carrying and wearing.
  armor: 'M7.5 3L3.5 6.5L6 11.5V20.5H18V11.5L20.5 6.5L16.5 3C16 8.5 8 8.5 7.5 3ZM12 8V20.5',
  'main-hand': 'M20.5 3.5L19.5 8.5L11 17L7 13L15.5 4.5ZM4.5 12.5L11.5 19.5M7.5 16.5L3.5 20.5',
  'off-hand': 'M3.5 3.5L4.5 8.5L13 17L17 13L8.5 4.5ZM19.5 12.5L12.5 19.5M16.5 16.5L20.5 20.5',
  'two-handed': 'M12 2.5V14M6.5 14H17.5M12 14V21.5M9.5 21.5H14.5M10 17.7H14',
  unequip: GLYPHS['arrow-down'],
  attune: GLYPHS.link,
  unattune:
    'M10 7.5H7.5C1.3 7.5 1.3 16.5 7.5 16.5H10M14 7.5H16.5C22.7 7.5 22.7 16.5 16.5 16.5H14M12 2.5V6.5M12 17.5V21.5',
  extract: 'M3.5 12H20.5V20.5H3.5ZM12 16V3.5M7 8L12 3.5L17 8',

  // Editing.
  add: GLYPHS.plus,
  remove: GLYPHS.minus,
  delete: GLYPHS.trash,
  edit: GLYPHS.pencil,
  clear: GLYPHS.eraser,
  undo: GLYPHS.undo,
  override: GLYPHS.sliders,
  'move-up': GLYPHS['arrow-up'],
  'move-down': GLYPHS['arrow-down'],
  notes: GLYPHS.notes,
  // Lines of text with a text cursor, so it never reads as the pencil of Edit.
  rename: 'M3.5 7H11.5M3.5 12H9M3.5 17H11.5M17.5 4V20M15 4H20M15 20H20',

  // Files and saving.
  import: GLYPHS.upload,
  export: GLYPHS.download,
  save: GLYPHS.save,
  // Circular arrows: the "keeps saving by itself" setting, distinct from the
  // disk that means "save now".
  autosave: GLYPHS.sync,
  refresh: GLYPHS.refresh,
  folder: GLYPHS.folder,
  cloud: 'M6.5 19C1 19 1.5 11.5 6.5 12C6 4 17 4 17 10.5C23 10 23 19 17.5 19Z',

  // Finding, showing and moving around.
  search: GLYPHS.search,
  info: GLYPHS.info,
  learn: GLYPHS.book,
  show: GLYPHS.eye,
  hide: GLYPHS['eye-off'],
  lock: GLYPHS.lock,
  check: GLYPHS['check-circle'],
  // A plain tick, no circle: marks the chosen item in a menu.
  tick: GLYPHS.check,
  close: GLYPHS.close,
  more: GLYPHS.more,
  next: GLYPHS['arrow-right'],
  'chevron-down': GLYPHS['chevron-down'],
  external: 'M7 17L17.5 6.5M8.5 6H18V15.5',
  'split-view': 'M3.5 4.5H10V19.5H3.5ZM14 4.5H20.5V19.5H14Z',
  palette: GLYPHS.palette,
  support: GLYPHS.tankard,
};

export const ICON_NAMES = Object.keys(DRAWINGS);

/** @param {{ name: string, className?: string }} props */
export default function Icon({ name, className }) {
  return (
    <svg
      aria-hidden="true"
      className={className ? `fcb-icon ${className}` : 'fcb-icon'}
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="currentColor"
      strokeLinejoin="round"
      strokeWidth={PEN.line}
    >
      <path d={ink(DRAWINGS[name] ?? GLYPHS.diamond)} />
    </svg>
  );
}
