import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '');
const css = withoutComments(readFileSync(new URL('../../index.css', import.meta.url), 'utf8'));
const defaultShellCss = withoutComments(
  readFileSync(new URL('../../shell/default/styles.css', import.meta.url), 'utf8'),
);

// The body of every `@media (prefers-reduced-motion: reduce)` block, found by
// matching braces so nested rules stay inside their block.
function reducedMotionBlocks(source) {
  const blocks = [];
  const opener = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g;
  while (opener.exec(source)) {
    let depth = 1;
    let index = opener.lastIndex;
    while (depth > 0 && index < source.length) {
      if (source[index] === '{') depth += 1;
      if (source[index] === '}') depth -= 1;
      index += 1;
    }
    blocks.push(source.slice(opener.lastIndex, index - 1));
  }
  return blocks;
}

function declarations(block) {
  return [...block.matchAll(/\{([^{}]*)\}/g)]
    .flatMap((rule) => rule[1].split(';'))
    .map((declaration) => declaration.trim())
    .filter(Boolean);
}

const generalDeclarations = [
  /scroll-behavior:\s*auto\s*!important/,
  /animation-duration:\s*0\.01ms\s*!important/,
  /animation-iteration-count:\s*1\s*!important/,
  /transition-duration:\s*0\.01ms\s*!important/,
];

describe('reduced motion', () => {
  it('stops every animation and transition under prefers-reduced-motion', () => {
    const general = reducedMotionBlocks(css)
      .flatMap((block) => [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)])
      .find((rule) => /^\*\s*,\s*::before\s*,\s*::after$/.test(rule[1].trim()));
    expect(general).toBeDefined();
    for (const declaration of generalDeclarations) {
      expect(general[2]).toMatch(declaration);
    }
  });

  it('stops every animation and transition and drops blur under Reduce effects', () => {
    const rule = css.match(
      /:root\[data-effects="reduced"\],\s*:root\[data-effects="reduced"\] \*,\s*:root\[data-effects="reduced"\] ::before,\s*:root\[data-effects="reduced"\] ::after\s*\{([^}]*)\}/,
    );
    expect(rule).not.toBeNull();
    for (const declaration of generalDeclarations) {
      expect(rule[1]).toMatch(declaration);
    }
    expect(rule[1]).toMatch(/-webkit-backdrop-filter:\s*none\s*!important/);
    expect(rule[1]).toMatch(/(^|[\s;])backdrop-filter:\s*none\s*!important/);
  });

  it('leaves no per-element list that only switches animations off', () => {
    for (const block of reducedMotionBlocks(css)) {
      const set = declarations(block);
      expect(set.every((declaration) => /^animation:\s*none$/.test(declaration))).toBe(false);
    }
    const effectsRules = [...css.matchAll(/:root\[data-effects="reduced"\][^{]*\{([^}]*)\}/g)];
    for (const rule of effectsRules) {
      const set = declarations(`{${rule[1]}}`);
      expect(set.every((declaration) => /^animation:\s*none$/.test(declaration))).toBe(false);
    }
  });

  it('leaves reduced motion to the general rule in the default shell stylesheet', () => {
    // The general rule already shortens every transition, so the shell needs no block of its own.
    expect(reducedMotionBlocks(defaultShellCss)).toEqual([]);
    expect(defaultShellCss).not.toMatch(/prefers-reduced-motion/);
  });

  it('keeps the indeterminate progress bars as still, full fills under both settings', () => {
    const media = reducedMotionBlocks(css).join('\n');
    expect(media).toMatch(
      /\.fcb-character-loading-track\.is-indeterminate\s+\.fcb-character-loading-value\s*\{[^}]*width:\s*100%/,
    );
    expect(media).toMatch(/\.fcb-import-progress-track::after\s*\{[^}]*width:\s*100%/);
    expect(css).toMatch(
      /:root\[data-effects="reduced"\]\s+\.fcb-character-loading-track\.is-indeterminate\s+\.fcb-character-loading-value\s*\{[^}]*width:\s*100%/,
    );
    expect(css).toMatch(
      /:root\[data-effects="reduced"\]\s+\.fcb-import-progress-track::after\s*\{[^}]*width:\s*100%/,
    );
  });
});
