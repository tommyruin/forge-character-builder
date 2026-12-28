'use client';

import { useEffect, useRef } from 'react';
import { createInkMap, joinRooms } from './inkMap.js';

const REVEAL_MS = 850;
const NONE = [];

// Each colour's token, then the ordinary one that stands in where a host
// theme has no ink colours of its own.
const COLORS = {
  rock: ['--dmf-ink-rock', '--dmf-background'],
  floor: ['--dmf-ink-floor', '--dmf-surface'],
  floorMark: ['--dmf-ink-mark', '--dmf-surface-strong'],
  wall: ['--dmf-ink-wall', '--dmf-text'],
  hatch: ['--dmf-ink-hatch', '--dmf-border'],
  square: ['--dmf-ink-square', '--dmf-border-soft'],
  door: ['--dmf-ink-door', '--dmf-text'],
  party: ['--dmf-primary'],
  onParty: ['--dmf-on-primary'],
  foe: ['--dmf-danger'],
  onFoe: ['--dmf-on-danger', '--dmf-on-primary'],
};

// The shared "Reduce effects" switch, or the system's own setting.
function motionReduced() {
  return (
    document.documentElement.dataset.effects === 'reduced' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function measure(root) {
  const origin = root.getBoundingClientRect();
  const rectOf = (element) => {
    const box = element.getBoundingClientRect();
    return {
      x: Math.round(box.left - origin.left),
      y: Math.round(box.top - origin.top),
      w: Math.round(box.width),
      h: Math.round(box.height),
    };
  };
  const rooms = [...root.querySelectorAll('[data-ink-room]')].map((element) => ({
    ...rectOf(element),
    glyph: element.dataset.inkRoom,
    clear: [...element.querySelectorAll('[data-ink-clear]')].map(rectOf),
  }));
  return { width: origin.width, height: origin.height, rooms };
}

/**
 * An inked dungeon map behind ordinary page content. Every `data-ink-room`
 * element inside it becomes a room (its value names the glyph cut into the
 * floor, or is empty), and `data-ink-clear` elements keep the squares off
 * their text. Layout stays with CSS: the canvas only measures and draws.
 * Squares are `square` px, growing with the map on large screens.
 *
 * `doors` joins rooms by index, `[room, room, position along the wall]`.
 * `pieces` stands tokens on a room's floor. `reveal` inks the hatching
 * outwards once, on arrival, unless the page has motion turned down.
 */
export default function InkMap({
  children,
  className = '',
  doors = NONE,
  pieces = NONE,
  square = 40,
  passage = 34,
  reveal = false,
}) {
  const rootRef = useRef(null);
  const canvasRef = useRef(null);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!context) return undefined;

    let frame = 0;
    let revealing = reveal && !motionReduced();
    // Set once and kept, so a map that is measured again midway (a font
    // arriving, say) carries on from where its hatching had reached.
    let revealStart = null;

    const prepare = () => {
      const { width, height, rooms } = measure(root);
      if (!width || !height) return null;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const styles = getComputedStyle(root);
      const colors = Object.fromEntries(
        Object.entries(COLORS).map(([key, tokens]) => [
          key,
          tokens
            .map((token) => styles.getPropertyValue(token).trim())
            .find(Boolean),
        ])
      );
      return createInkMap(context, {
        width,
        height,
        rooms,
        passages: joinRooms(rooms, doors, passage),
        pieces,
        square: Math.max(square, Math.min(square * 1.4, width / 34)),
        colors,
        font: styles.getPropertyValue('--dmf-font-body').trim(),
      });
    };

    const redraw = () => {
      frame = 0;
      const draw = prepare();
      if (!draw) return;
      root.dataset.inked = '';
      if (!revealing) {
        draw(1);
        return;
      }
      const step = (now) => {
        revealStart ??= now;
        const time = Math.min(1, (now - revealStart) / REVEAL_MS);
        draw(1 - (1 - time) ** 2);
        if (time < 1) frame = requestAnimationFrame(step);
        else {
          frame = 0;
          revealing = false;
        }
      };
      step(performance.now());
    };
    // One redraw a frame at most, whatever asked for it.
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(redraw);
    };

    const sizes = new ResizeObserver(schedule);
    sizes.observe(root);
    root
      .querySelectorAll('[data-ink-room], [data-ink-clear]')
      .forEach((element) => sizes.observe(element));
    const theme = new MutationObserver(() => {
      revealing = false;
      schedule();
    });
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      theme.disconnect();
    };
  }, [doors, passage, pieces, reveal, square]);

  return (
    <div className={`dmf-ink-map ${className}`.trim()} ref={rootRef}>
      <canvas aria-hidden="true" className="dmf-ink-map__canvas" ref={canvasRef} />
      {children}
    </div>
  );
}
