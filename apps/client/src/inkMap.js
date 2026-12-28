// Draws rooms the way DMs ink dungeon maps: thick walls, a squared floor and
// patches of hatching in the rock around them, all with the pen the icons and
// the lettering use. Pure canvas code with no React, so it can be tested with
// a fake context. The drawing is seeded: the same rooms always give the same
// map.
import { PEN, ink } from './icons/pen.js';
import { GLYPHS } from './icons/glyphs.js';

export function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth noise in 0..1, so the edge of the hatching wanders.
function createNoise(seed) {
  const at = (x, y) => createRandom(seed + x * 374761393 + y * 668265263)();
  const ease = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const tx = ease(x - x0);
    const ty = ease(y - y0);
    const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
    const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
    return top * (1 - ty) + bottom * ty;
  };
}

/** Distance from a point to the nearest of the rectangles; 0 or less inside. */
export function distanceToRooms(x, y, rects) {
  let nearest = Infinity;
  for (const rect of rects) {
    const dx = Math.max(rect.x - x, x - rect.x - rect.w);
    const dy = Math.max(rect.y - y, y - rect.y - rect.h);
    const distance =
      dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy);
    if (distance < nearest) nearest = distance;
  }
  return nearest;
}

/**
 * The passage between two rooms: a one-square corridor across the gap, centred
 * on the stretch of wall they share. Null when they don't face each other.
 */
export function passageBetween(a, b, size, at = 0.5) {
  const overlap = (a0, a1, b0, b1) => [Math.max(a0, b0), Math.min(a1, b1)];
  const [y0, y1] = overlap(a.y, a.y + a.h, b.y, b.y + b.h);
  const [x0, x1] = overlap(a.x, a.x + a.w, b.x, b.x + b.w);
  if (y1 - y0 >= size) {
    const [left, right] = a.x < b.x ? [a, b] : [b, a];
    const start = left.x + left.w;
    return {
      x: start,
      y: Math.round(y0 + (y1 - y0 - size) * at),
      w: right.x - start,
      h: size,
      axis: 'x',
    };
  }
  if (x1 - x0 >= size) {
    const [upper, lower] = a.y < b.y ? [a, b] : [b, a];
    const start = upper.y + upper.h;
    return {
      x: Math.round(x0 + (x1 - x0 - size) * at),
      y: start,
      w: size,
      h: lower.y - start,
      axis: 'y',
    };
  }
  return null;
}

const crosses = (a, b) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Passages for a list of doors, each `[room, room, position along the wall]`.
 * A door is dropped when its rooms don't face each other in this layout or
 * when another room stands in between.
 */
export function joinRooms(rooms, doors, size) {
  return doors
    .map(([a, b, at]) => passageBetween(rooms[a], rooms[b], size, at))
    .filter(
      (passage) => passage && !rooms.some((room) => crosses(passage, room)),
    );
}

/** Patches of hatching around the rooms, nearest the walls first. */
export function planHatching(rects, { width, height, band, step, seed }) {
  const random = createRandom(seed);
  const noise = createNoise(seed);
  const patches = [];
  const angles = new Map();
  const columns = Math.ceil(width / step);
  const rows = Math.ceil(height / step);
  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column <= columns; column += 1) {
      const x = (column + 0.5 + (random() - 0.5) * 0.7) * step;
      const y = (row + 0.5 + (random() - 0.5) * 0.7) * step;
      const spin = random();
      const distance = distanceToRooms(x, y, rects);
      const reach = band * (0.78 + 0.6 * noise(x / 46, y / 46));
      if (distance < -2 || distance > reach) continue;
      // Neighbouring patches lean different ways.
      const beside = angles.get(`${column - 1},${row}`);
      const above = angles.get(`${column},${row - 1}`);
      let angle = spin * Math.PI;
      for (let turn = 0; turn < 4; turn += 1) {
        const clash = [beside, above].some(
          (other) => other !== undefined && Math.abs(Math.sin(angle - other)) < 0.45,
        );
        if (!clash) break;
        angle += Math.PI * 0.29;
      }
      angles.set(`${column},${row}`, angle);
      patches.push({
        x,
        y,
        angle,
        length: step * (1.12 + random() * 0.36),
        strokes: distance > reach * 0.72 ? 2 : 3,
        order: distance + random() * band * 0.5,
      });
    }
  }
  return patches.sort((a, b) => a.order - b.order);
}

// The pen edge: 35 degrees, like the icons and the lettering.
const EDGE = { x: 0.82, y: -0.57 };

function penStroke(context, x1, y1, x2, y2, weight) {
  const ex = (EDGE.x * weight) / 2;
  const ey = (EDGE.y * weight) / 2;
  context.moveTo(x1 + ex, y1 + ey);
  context.lineTo(x2 + ex, y2 + ey);
  context.lineTo(x2 - ex, y2 - ey);
  context.lineTo(x1 - ex, y1 - ey);
  context.closePath();
}

function drawPatch(context, patch, colors, step) {
  const cos = Math.cos(patch.angle);
  const sin = Math.sin(patch.angle);
  const gap = step * 0.36;
  const half = patch.length / 2;
  const depth = gap * (patch.strokes / 2 + 0.35);
  const at = (along, across) => [
    patch.x + along * cos - across * sin,
    patch.y + along * sin + across * cos,
  ];
  // Each patch covers what it lands on, so strokes never tangle.
  context.fillStyle = colors.rock;
  context.beginPath();
  [
    [-half, -depth],
    [half, -depth],
    [half, depth],
    [-half, depth],
  ].forEach(([along, across], index) => {
    const [x, y] = at(along, across);
    if (index) context.lineTo(x, y);
    else context.moveTo(x, y);
  });
  context.closePath();
  context.fill();

  context.fillStyle = colors.hatch;
  context.strokeStyle = colors.hatch;
  context.lineWidth = 0.5;
  context.beginPath();
  for (let index = 0; index < patch.strokes; index += 1) {
    const across = (index - (patch.strokes - 1) / 2) * gap;
    const trim = index % 2 ? 0 : half * 0.14;
    const [x1, y1] = at(-half + trim, across);
    const [x2, y2] = at(half - trim, across);
    penStroke(context, x1, y1, x2, y2, 1.5);
  }
  context.fill();
  context.stroke();
}

// A wall line with a slight hand wobble. Corners stay put, so rooms meet.
function wobble(rect, random, grow = 0) {
  const corners = [
    [rect.x - grow, rect.y - grow],
    [rect.x + rect.w + grow, rect.y - grow],
    [rect.x + rect.w + grow, rect.y + rect.h + grow],
    [rect.x - grow, rect.y + rect.h + grow],
  ];
  const points = [];
  corners.forEach(([x1, y1], index) => {
    const [x2, y2] = corners[(index + 1) % 4];
    const length = Math.hypot(x2 - x1, y2 - y1);
    const count = Math.max(1, Math.round(length / 34));
    for (let part = 0; part < count; part += 1) {
      const along = part / count;
      const off = part ? (random() - 0.5) * 1.5 : 0;
      const horizontal = y1 === y2;
      points.push([
        x1 + (x2 - x1) * along + (horizontal ? 0 : off),
        y1 + (y2 - y1) * along + (horizontal ? off : 0),
      ]);
    }
  });
  return points;
}

function trace(context, points) {
  points.forEach(([x, y], index) => {
    if (index) context.lineTo(x, y);
    else context.moveTo(x, y);
  });
  context.closePath();
}

/** How a room divides into whole squares. */
export function squaresOf(room, square) {
  const columns = Math.max(1, Math.round(room.w / square));
  const rows = Math.max(1, Math.round(room.h / square));
  return { columns, rows, width: room.w / columns, height: room.h / rows };
}

// Floor squares, broken where the pen lifted and left out behind lettering.
function drawSquares(context, room, { colors, square, seed }) {
  const { columns, rows, width, height } = squaresOf(room, square);
  const random = createRandom(seed + Math.round(room.x + room.y * 3));
  const line = (x, y, w, h) => {
    if (room.clear?.some((label) => crosses({ x, y, w: w || 1, h: h || 1 }, label)))
      return;
    context.moveTo(x, y);
    context.lineTo(x + w, y + h);
  };
  context.strokeStyle = colors.square;
  context.lineWidth = 1;
  context.beginPath();
  for (let column = 1; column < columns; column += 1) {
    const x = Math.round(room.x + width * column) + 0.5;
    for (let row = 0; row < rows; row += 1) {
      const lift = 0.1 + random() * 0.08;
      line(x, room.y + height * (row + lift), 0, height * (0.98 - lift * 2));
    }
  }
  for (let row = 1; row < rows; row += 1) {
    const y = Math.round(room.y + height * row) + 0.5;
    for (let column = 0; column < columns; column += 1) {
      const lift = 0.1 + random() * 0.08;
      line(room.x + width * (column + lift), y, width * (0.98 - lift * 2), 0);
    }
  }
  context.stroke();
}

function drawGlyph(context, name, x, y, size, color) {
  const shape = new Path2D(ink(GLYPHS[name]));
  context.save();
  context.translate(x - size / 2, y - size / 2);
  context.scale(size / 24, size / 24);
  context.fillStyle = color;
  context.strokeStyle = color;
  context.lineWidth = PEN.line;
  context.lineJoin = 'round';
  context.fill(shape);
  context.stroke(shape);
  context.restore();
}

// The room's own mark, cut into the floor in its far corner.
function drawEngraving(context, room, colors) {
  if (!room.glyph) return;
  const size = Math.min(room.w * 0.62, room.h * 0.62, 260);
  context.save();
  context.beginPath();
  context.rect(room.x, room.y, room.w, room.h);
  context.clip();
  drawGlyph(
    context,
    room.glyph,
    room.x + room.w - size * 0.42,
    room.y + room.h - size * 0.42,
    size,
    colors.floorMark,
  );
  context.restore();
}

// A piece is left off a floor with fewer squares than its scene needs.
function hasRoomFor(piece, room, square) {
  if (!room) return false;
  const { columns, rows } = squaresOf(room, square);
  return columns >= (piece.columns ?? 1) && rows >= (piece.rows ?? 1);
}

/**
 * Pieces on a room's floor. Positions count squares from the room's bottom
 * right corner, so a scene keeps its place when the room changes size.
 */
function drawPieces(context, { rooms, pieces, colors, square, font }) {
  for (const piece of pieces) {
    const room = rooms[piece.room];
    if (!hasRoomFor(piece, room, square)) continue;
    const { columns, rows, width, height } = squaresOf(room, square);
    const at = ([column, row]) => [
      room.x + width * (columns - column + 0.5),
      room.y + height * (rows - row + 0.5),
    ];
    if (piece.move) {
      const [[x1, y1], [x2, y2]] = piece.move.map(at);
      context.strokeStyle = colors.wall;
      context.lineWidth = 2;
      context.setLineDash([7, 6]);
      context.beginPath();
      context.moveTo(x1, y1);
      context.lineTo(x2, y2);
      context.stroke();
      context.setLineDash([]);
      context.beginPath();
      context.arc(x2, y2, 5, 0, Math.PI * 2);
      context.stroke();
      context.font = `700 15px ${font}`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      const wide = context.measureText(piece.label).width + 12;
      const [x, y] = [(x1 + x2) / 2, (y1 + y2) / 2];
      context.fillStyle = colors.floor;
      context.fillRect(x - wide / 2, y - 11, wide, 22);
      context.fillStyle = colors.wall;
      context.fillText(piece.label, x, y + 1);
      continue;
    }
    const [x, y] = at(piece.at);
    const radius = Math.min(width, height) * 0.46;
    const fill = piece.foe ? colors.foe : colors.party;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fillStyle = fill;
    context.strokeStyle = colors.wall;
    context.lineWidth = 2;
    context.fill();
    context.stroke();
    drawGlyph(
      context,
      piece.glyph,
      x,
      y,
      radius * 1.3,
      piece.foe ? colors.onFoe : colors.onParty,
    );
  }
}

function drawFloors(
  context,
  { rooms, passages, pieces, colors, square, wall, seed },
) {
  const outlines = [...rooms, ...passages].map((rect, index) => {
    // Passages run a little into both rooms, which opens the wall there.
    const open =
      index < rooms.length
        ? rect
        : rect.axis === 'x'
          ? { ...rect, x: rect.x - wall, w: rect.w + wall * 2 }
          : { ...rect, y: rect.y - wall, h: rect.h + wall * 2 };
    return { rect, points: wobble(open, createRandom(seed + index * 97)) };
  });

  // Ink every outline, then lay every floor on top: only the outer half of
  // each line is left, so the rooms and passages share one continuous wall.
  context.strokeStyle = colors.wall;
  context.lineWidth = wall * 2;
  context.lineJoin = 'miter';
  for (const { points } of outlines) {
    context.beginPath();
    trace(context, points);
    context.stroke();
  }
  context.fillStyle = colors.floor;
  for (const { points } of outlines) {
    context.beginPath();
    trace(context, points);
    context.fill();
  }

  rooms.forEach((room, index) => {
    const inPlay = pieces.some(
      (piece) => piece.room === index && hasRoomFor(piece, room, square),
    );
    if (!inPlay) drawEngraving(context, room, colors);
    drawSquares(context, room, { colors, square, seed });
  });

  // A door across each passage.
  for (const passage of passages) {
    const along = passage.axis === 'x' ? passage.w : passage.h;
    if (along < wall * 2 + 6) continue;
    const thick = 6;
    const door =
      passage.axis === 'x'
        ? { x: passage.x + passage.w / 2 - thick / 2, y: passage.y + 2, w: thick, h: passage.h - 4 }
        : { x: passage.x + 2, y: passage.y + passage.h / 2 - thick / 2, w: passage.w - 4, h: thick };
    context.fillStyle = colors.door;
    context.strokeStyle = colors.wall;
    context.lineWidth = 1.6;
    context.beginPath();
    context.rect(door.x, door.y, door.w, door.h);
    context.fill();
    context.stroke();
  }
}

/**
 * Prepares a map and returns `draw(progress)`, 0 to 1. Walls and floors are
 * complete from the start; the hatching is inked outwards from the walls. Each
 * call adds to the one before, so call it with rising values.
 */
export function createInkMap(context, options) {
  const settings = {
    square: 40,
    wall: 3,
    band: 30,
    step: 11,
    seed: 7,
    passages: [],
    pieces: [],
    ...options,
  };
  const patches = planHatching([...settings.rooms, ...settings.passages], settings);
  let inked = 0;
  return function draw(progress = 1) {
    const until = Math.round(patches.length * Math.min(1, Math.max(0, progress)));
    for (; inked < until; inked += 1) {
      drawPatch(context, patches[inked], settings.colors, settings.step);
    }
    drawFloors(context, settings);
    drawPieces(context, settings);
  };
}
