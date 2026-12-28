/**
 * The DM Forge pen. Icons are authored as plain centre-line paths (see
 * glyphs.js) and inked here with a broad nib held at 35 degrees, as a scribe
 * holds one: strokes along the nib come out thin, strokes across it thick. The
 * result is a filled outline, finished with a thin round-joined stroke in the
 * same colour (PEN.line).
 *
 * The Character Builder keeps a byte-identical copy of this file, because its
 * repository is public and stands alone. `npm run verify:ui-integrity` fails
 * when the two drift apart.
 */

/** The nib as a vector on the 24-unit grid, and the finishing stroke. */
export const PEN = Object.freeze({ x: 1.5, y: -1.05, line: 1.2 });

const TOKEN = /([a-z])|([-+]?(?:\d*\.\d+|\d+))/gi;
const ARITY = { m: 2, l: 2, h: 1, v: 1, c: 6, a: 7, z: 0 };

const round = (value) => Math.round(value * 100) / 100;
const mix = (from, to, t) => from + (to - from) * t;

/** One SVG arc as cubic segments (SVG 1.1, appendix F.6.5). */
function arcToCubics(x1, y1, rx, ry, large, sweep, x2, y2) {
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const reach = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
  if (reach > 1) {
    rx *= Math.sqrt(reach);
    ry *= Math.sqrt(reach);
  }
  const spread = rx * rx * dy * dy + ry * ry * dx * dx;
  const offset =
    (large === sweep ? -1 : 1) *
    Math.sqrt(Math.max(0, (rx * rx * ry * ry - spread) / spread));
  const cx = (offset * rx * dy) / ry;
  const cy = (-offset * ry * dx) / rx;
  const start = Math.atan2((dy - cy) / ry, (dx - cx) / rx);
  let turn = Math.atan2((-dy - cy) / ry, (-dx - cx) / rx) - start;
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  if (sweep && turn < 0) turn += 2 * Math.PI;

  const count = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-6));
  const step = turn / count;
  const handle = (4 / 3) * Math.tan(step / 4);
  const at = (angle, pull) => [
    rx * (Math.cos(angle) - pull * Math.sin(angle)) + cx + (x1 + x2) / 2,
    ry * (Math.sin(angle) + pull * Math.cos(angle)) + cy + (y1 + y2) / 2,
  ];
  return Array.from({ length: count }, (_, index) => {
    const from = start + index * step;
    return [
      ...at(from, handle),
      ...at(from + step, -handle),
      ...at(from + step, 0),
    ];
  });
}

/** Straight ([x0,y0,x1,y1]) and cubic ([x0,y0,…,x3,y3]) pieces of a path. */
function toSegments(path) {
  const tokens = [...path.matchAll(TOKEN)].map(
    (match) => match[1] ?? Number(match[2]),
  );
  const segments = [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  let command = "";
  let index = 0;
  while (index < tokens.length) {
    if (typeof tokens[index] === "string") command = tokens[index++];
    const key = command.toLowerCase();
    if (!(key in ARITY)) throw new Error(`Unsupported path command: ${command}`);
    if (key === "z") {
      if (x !== startX || y !== startY) segments.push([x, y, startX, startY]);
      [x, y] = [startX, startY];
      continue;
    }
    const args = tokens.slice(index, index + ARITY[key]);
    index += ARITY[key];
    const relative = command === key;
    const X = (value) => (relative ? x + value : value);
    const Y = (value) => (relative ? y + value : value);
    const to = (points) => {
      segments.push([x, y, ...points]);
      [x, y] = points.slice(-2);
    };
    if (key === "m") {
      [x, y] = [X(args[0]), Y(args[1])];
      [startX, startY] = [x, y];
      command = relative ? "l" : "L";
    } else if (key === "l") to([X(args[0]), Y(args[1])]);
    else if (key === "h") to([X(args[0]), y]);
    else if (key === "v") to([x, Y(args[0])]);
    else if (key === "c") {
      to(args.map((value, i) => (i % 2 ? Y(value) : X(value))));
    } else {
      const [rx, ry, , large, sweep, ex, ey] = args;
      const arcs = arcToCubics(x, y, rx, ry, !!large, !!sweep, X(ex), Y(ey));
      arcs.forEach(to);
    }
  }
  return segments;
}

function splitCubic([x0, y0, x1, y1, x2, y2, x3, y3], t) {
  const [ax, ay] = [mix(x0, x1, t), mix(y0, y1, t)];
  const [bx, by] = [mix(x1, x2, t), mix(y1, y2, t)];
  const [cx, cy] = [mix(x2, x3, t), mix(y2, y3, t)];
  const [dx, dy] = [mix(ax, bx, t), mix(ay, by, t)];
  const [ex, ey] = [mix(bx, cx, t), mix(by, cy, t)];
  const [fx, fy] = [mix(dx, ex, t), mix(dy, ey, t)];
  return [
    [x0, y0, ax, ay, dx, dy, fx, fy],
    [fx, fy, ex, ey, cx, cy, x3, y3],
  ];
}

/**
 * A cubic cut wherever it runs exactly along the nib. Between those cuts the
 * swept shape has two simple sides, so the outline never folds over itself.
 */
function cutAlongNib(curve, nib) {
  const across = (dx, dy) => dx * nib.y - dy * nib.x;
  const d0 = across(curve[2] - curve[0], curve[3] - curve[1]);
  const d1 = across(curve[4] - curve[2], curve[5] - curve[3]);
  const d2 = across(curve[6] - curve[4], curve[7] - curve[5]);
  const a = d0 - 2 * d1 + d2;
  const b = 2 * (d1 - d0);
  let roots = [];
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-9) roots = [-d0 / b];
  } else {
    const inside = b * b - 4 * a * d0;
    if (inside > 0) {
      const root = Math.sqrt(inside);
      roots = [(-b - root) / (2 * a), (-b + root) / (2 * a)];
    }
  }
  const pieces = [];
  let rest = curve;
  let used = 0;
  for (const t of roots
    .filter((value) => value > 0.002 && value < 0.998)
    .sort((left, right) => left - right)) {
    const [head, tail] = splitCubic(rest, (t - used) / (1 - used));
    pieces.push(head);
    rest = tail;
    used = t;
  }
  return [...pieces, rest];
}

/** The inked outline of a centre-line path, ready for a `d` attribute. */
export function inkPath(path, nib = PEN) {
  const halfX = nib.x / 2;
  const halfY = nib.y / 2;
  const point = (x, y, side) =>
    `${round(x + side * halfX)} ${round(y + side * halfY)}`;
  const parts = [];
  for (const segment of toSegments(path)) {
    const pieces = segment.length === 4 ? [segment] : cutAlongNib(segment, nib);
    for (const p of pieces) {
      const end = p.length;
      const turn =
        (p[end - 2] - p[0]) * nib.y - (p[end - 1] - p[1]) * nib.x;
      // Every piece winds the same way, so overlaps never knock out holes.
      const side = turn > 0 ? -1 : 1;
      parts.push(
        end === 4
          ? `M${point(p[0], p[1], side)}L${point(p[2], p[3], side)}` +
              `L${point(p[2], p[3], -side)}L${point(p[0], p[1], -side)}Z`
          : `M${point(p[0], p[1], side)}C${point(p[2], p[3], side)} ` +
              `${point(p[4], p[5], side)} ${point(p[6], p[7], side)}` +
              `L${point(p[6], p[7], -side)}C${point(p[4], p[5], -side)} ` +
              `${point(p[2], p[3], -side)} ${point(p[0], p[1], -side)}Z`,
      );
    }
  }
  return parts.join("");
}

const inked = new Map();

/** `inkPath`, remembered: each glyph is inked once, when it is first drawn. */
export function ink(path) {
  let outline = inked.get(path);
  if (outline === undefined) {
    outline = inkPath(path);
    inked.set(path, outline);
  }
  return outline;
}

/** A pen dot: the lozenge a broad nib leaves when it is pressed and pulled. */
export const dot = (x, y, reach = 0.7) =>
  `M${x - reach} ${y - reach}L${x + reach} ${y + reach}`;

/** A full circle as two arcs. */
export const ring = (x, y, r) =>
  `M${x - r} ${y}A${r} ${r} 0 0 1 ${x + r} ${y}A${r} ${r} 0 0 1 ${x - r} ${y}`;
