/**
 * Centre-line drawings of the shared DM Forge glyphs, on a 24-unit grid. The
 * pen (pen.js) gives them their weight, so a glyph here is only the path the
 * nib follows.
 *
 * Drawing rules: keep parallel strokes at least 5 units apart or they clog at
 * 16 px; stay inside 2.5-21.5; use `dot` for points and `ring` for circles.
 * One action, one glyph: reuse a name before adding a near-duplicate.
 *
 * All drawings are DM Forge originals. The Character Builder keeps a
 * byte-identical copy of this file (see pen.js).
 */
import { dot, ring } from "./pen.js";

export const GLYPHS = Object.freeze({
  /* Marks and arrows */
  plus: "M12 5V19M5 12H19",
  minus: "M5 12H19",
  close: "M6 6L18 18M18 6L6 18",
  check: "M4.5 12.5L10 18L19.5 6",
  "check-circle": `${ring(12, 12, 9)}M7.5 12L11 15.5L16.5 8.5`,
  "chevron-down": "M5.5 9L12 15.5L18.5 9",
  "chevron-up": "M5.5 15L12 8.5L18.5 15",
  "chevron-left": "M15 5.5L8.5 12L15 18.5",
  "chevron-right": "M9 5.5L15.5 12L9 18.5",
  "arrow-right": "M4 12H19.5M13 5.5L19.5 12L13 18.5",
  "arrow-up": "M12 20V4.5M5.5 11L12 4.5L18.5 11",
  "arrow-down": "M12 4V19.5M5.5 13L12 19.5L18.5 13",
  more: `${dot(5, 12)}${dot(12, 12)}${dot(19, 12)}`,
  menu: "M4 6H20M4 12H20M4 18H20",

  /* Editing */
  undo: "M9 4.5L4 9.5L9 14.5M4 9.5H14C22 9.5 22 20 14 20H10",
  redo: "M15 4.5L20 9.5L15 14.5M20 9.5H10C2 9.5 2 20 10 20H14",
  reset: "M4.5 3.5V9H10M5 8.5A8.3 8.3 0 1 1 3.8 13.5",
  refresh: "M19.5 3.5V9H14M19 8.5A8.3 8.3 0 1 0 20.2 13.5",
  sync: "M19.5 3V8H14.5M19 8A8.2 8.2 0 0 0 4 11M4.5 21V16H9.5M5 16A8.2 8.2 0 0 0 20 13",
  copy: "M9 9H20.5V20.5H9ZM6 15H3.5V3.5H15V6",
  trash: "M3.5 7H20.5M9 7V3.5H15V7M6 7L7.5 20.5H16.5L18 7M12 11V16.5",
  pencil: "M4 20L5.5 14.5L16 4L20 8L9.5 18.5ZM13 7L17 11",
  eraser: "M8.5 20.5L3.5 15.5L14.5 4.5L20.5 10.5L10.5 20.5ZM8.5 10.5L14.5 16.5M10.5 20.5H20.5",
  search: `${ring(10.5, 10.5, 6.5)}M15.5 15.5L21 21`,
  sliders: `M3.5 7H10M17 7H20.5M3.5 17H7M14 17H20.5${ring(13.5, 7, 2.7)}${ring(10.5, 17, 2.7)}`,

  /* Files */
  download: "M12 3.5V15M6.5 9.5L12 15L17.5 9.5M4 16.5V20.5H20V16.5",
  upload: "M12 15.5V4M6.5 9.5L12 4L17.5 9.5M4 16.5V20.5H20V16.5",
  save: "M4 4H16L20 8V20H4ZM8 20V14H16V20M8.5 4V8.5H14.5",
  folder: "M3 19.5V5H9.5L12 8H21V19.5Z",
  image: `M3.5 4.5H20.5V19.5H3.5ZM4 17.5L9.5 11L13.5 15.5L16 13L20.5 17.5${dot(15.5, 8.7, 0.8)}`,
  notes: "M5.5 3H14L19 8V21H5.5ZM9 12H15.5M9 16.5H15.5",
  book: "M12 6.5C9 4 5.5 4 2.5 5V18.5C5.5 17.5 9 17.5 12 20C15 17.5 18.5 17.5 21.5 18.5V5C18.5 4 15 4 12 6.5ZM12 6.5V20",

  /* State */
  eye: `M2.5 12C7 4.5 17 4.5 21.5 12C17 19.5 7 19.5 2.5 12Z${dot(12, 12, 1.5)}`,
  "eye-off": "M3 9.5C7 15.5 17 15.5 21 9.5M6 13.5L3.5 16.5M12 15V19M18 13.5L20.5 16.5",
  lock: "M5 11H19V20.5H5ZM8 11V7.5C8 2.5 16 2.5 16 7.5V11M12 14.5V17",
  unlock: "M5 11H19V20.5H5ZM8 11V7C8 2 15.5 2 16 6.5M12 14.5V17",
  info: `${ring(12, 12, 9)}M12 11.5V17${dot(12, 7.7)}`,
  alert: `M12 3.5L21.5 20H2.5ZM12 9.5V13.5${dot(12, 16.7, 0.6)}`,
  clock: `${ring(12, 12, 9)}M12 7V12.5L15.5 15`,
  hourglass: "M5.5 3H18.5M5.5 21H18.5M7.5 3C7.5 10.5 16.5 13.5 16.5 21M16.5 3C16.5 10.5 7.5 13.5 7.5 21",

  /* Play */
  diamond: "M12 3L20.5 12L12 21L3.5 12Z",
  castle: "M4 4H6V10H11V4H13V10H18V4H20V21H4ZM9.2 21V17.5C9.2 14 14.8 14 14.8 17.5V21",
  helm: "M4.5 19V10.5C4.5 1 19.5 1 19.5 10.5V19L12 21.5ZM8 11.5H16M12 11.5V17.5",
  map: "M3 6L9 3.5L15 6L21 3.5V18L15 20.5L9 18L3 20.5ZM9 3.5V18M15 6V20.5",
  stamp: "M9.5 13C11 10 7.5 9 7.5 6.3C7.5 2 16.5 2 16.5 6.3C16.5 9 13 10 14.5 13M4 13H20V17H4ZM5 21H19",
  tankard: "M5 8.5H16V20.5H5ZM16 11H20.5V17.5H16M5 8.5C2.5 4.5 7 2.5 9 4.5C10.5 2 14 2.5 14 4.5C17 4 17.5 7 16 8.5M10.5 12V17",
  d20: "M12 2.5L20.5 7.5V16.5L12 21.5L3.5 16.5V7.5ZM12 7.5L17 15.5H7ZM12 2.5V7.5M17 15.5L20.5 16.5M7 15.5L3.5 16.5",
  swords: "M4 3L17 16M20 3L7 16M14.5 18.5L19.5 13.5M4.5 13.5L9.5 18.5M17.5 16.5L21 20.5M6.5 16.5L3 20.5",
  shield: "M12 3L20 6V12C20 17 16 20 12 21.5C8 20 4 17 4 12V6Z",
  skull: `M7.5 16C2 13.5 2 3 12 3C22 3 22 13.5 16.5 16V20.5H7.5Z${dot(8.7, 10.5, 1.1)}${dot(15.3, 10.5, 1.1)}M12 17V20.5`,
  heart: "M12 20.5C7 16.5 3 13.5 3 9C3 3.5 10 3 12 7.5C14 3 21 3.5 21 9C21 13.5 17 16.5 12 20.5Z",
  flame: "M12 2.5C13 7.5 18.5 9 18.5 14.5C18.5 23 5.5 23 5.5 14.5C5.5 11.5 8 10.5 8 7.5C10 8.5 10.5 9.5 11 11C12.5 8.5 12.8 5.5 12 2.5Z",
  star: "M12 3L14.7 9L21.2 9.7L16.4 14.1L17.7 20.5L12 17.2L6.3 20.5L7.6 14.1L2.8 9.7L9.3 9Z",
  moon: "M20 14.5C11 18 6 11 9.5 4C-1 8 4 24 16 20C18 19 19.5 17 20 14.5Z",
  users: `${ring(9, 8, 3.7)}M2.5 20.5C2.5 12.5 15.5 12.5 15.5 20.5M15.5 4.5C19.5 4.5 19.5 11 15.5 11M18 14C20.5 15.5 21.5 18 21.5 20.5`,
  link: "M10 7.5H7.5C1.3 7.5 1.3 16.5 7.5 16.5H10M14 7.5H16.5C22.7 7.5 22.7 16.5 16.5 16.5H14M8.5 12H15.5",
  layers: "M12 3.5L21.5 9L12 14.5L2.5 9ZM2.5 14.5L12 20L21.5 14.5",
  palette: `M12 3.5C5 3.5 2.5 8.5 2.5 12.5C2.5 17 6 20.5 11 20.5C14.5 20.5 12 17.5 14 15.5C16 13.5 21.5 16 21.5 11C21.5 6 17 3.5 12 3.5Z${dot(7.3, 12)}${dot(10, 7.8)}${dot(15.5, 8.6)}`,
});
