// @vitest-environment happy-dom
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import QuickRoll from '../play/QuickRoll';
import { createPlayStore } from '../../../play/playStore';
import { $, buttonByText, byLabel, click, mount, press, submit, type } from '../../custom/__tests__/harness';

describe('Quick dice', () => {
  it('rolls a single die, validates expressions, and repeats a recent roll without duplicating the shortcut', async () => {
    const store = createPlayStore('test', { put: vi.fn(async () => {}) });
    await mount(createElement(QuickRoll, { store }));
    const open = byLabel('Roll dice');
    await click(open);
    await click(buttonByText('d20'));
    expect(store.getSnapshot().log[0].expr).toBe('1d20');
    expect(document.activeElement).toBe(open);
    await click(open);
    await type($('#fcb-custom-dice'), '201d6');
    expect(buttonByText('Roll').disabled).toBe(true);
    expect($('[role="alert"]').textContent).toMatch(/out of range/);
    await submit($('form'));
    expect(store.getSnapshot().log).toHaveLength(1);
    await type($('#fcb-custom-dice'), '2d6 + 3');
    await submit($('form'));
    await click(open);
    await click(buttonByText('2d6+3'));
    expect(store.getSnapshot().log.map(({ expr }) => expr)).toEqual(['1d20', '2d6+3', '2d6+3']);
    await click(open);
    expect(document.querySelectorAll('button[title="2d6+3"]')).toHaveLength(1);
    await press($('#fcb-custom-dice'), 'Escape');
    expect($('[role="dialog"]')).toBeNull();
    await store.flush();
  });
});
