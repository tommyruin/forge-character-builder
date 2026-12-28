// @vitest-environment happy-dom
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import AbilityEditor from '../AbilityEditor.jsx';
import { $, byLabel, buttonByText, choose, click, mount, type } from '../custom/__tests__/harness';

async function editor() {
  const onSave = vi.fn(async () => {});
  const abilities = ['Strength', 'Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma']
    .map((name) => ({ name, baseScore: 10, additionalScore: 0 }));
  await mount(createElement(AbilityEditor, { abilities, generationOption: 2, onSave }));
  return onSave;
}

describe('ability assignment', () => {
  it('swaps two scores, keeps the total and writes the standard array to the existing file option', async () => {
    const save = await editor();
    await click(buttonByText('Standard array'));
    await choose(byLabel('Strength array score'), '8');
    expect(byLabel('Charisma array score').value).toBe('15');
    expect($('.fcb-ability-summary strong').textContent).toBe('72');
    await click(buttonByText('Apply scores'));
    expect(save).toHaveBeenCalledWith({
      strength: 8, dexterity: 14, constitution: 13, intelligence: 12, wisdom: 10, charisma: 15, generationOption: 2,
    });
  });

  it.each([[3, 0, 6], [4, 1, 9]])('rolls %id6, keeping the highest three', async (count, option, sum) => {
    const save = await editor();
    await click(buttonByText('Roll dice'));
    if (count === 3) await choose(byLabel('Dice method'), '3');
    let i = 0;
    const random = vi.spyOn(Math, 'random').mockImplementation(() => (i++ % count) / 6);
    try {
      await click(buttonByText('Generate scores'));
    } finally {
      random.mockRestore();
    }
    await choose(byLabel('Dice method'), count === 3 ? '4' : '3');
    expect(buttonByText('Apply scores').disabled).toBe(true);
    await click(buttonByText('Generate scores'));
    await choose(byLabel('Dice method'), String(count));
    expect($('.fcb-ability-summary strong').textContent).toBe(String(6 * sum));
    await click(buttonByText('Apply scores'));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ strength: sum, charisma: sum, generationOption: option }));
  });

  it('keeps separate drafts when comparing methods and limits steps to the remaining budget', async () => {
    const save = await editor();
    await type(byLabel('Strength base score'), '18');
    await click(buttonByText('Standard array'));
    await choose(byLabel('Strength array score'), '8');
    await click(buttonByText('Point buy'));
    expect(byLabel('Decrease Strength').disabled).toBe(true);
    for (const ability of ['Strength', 'Constitution', 'Charisma']) {
      await type(byLabel(`${ability} base score`), '15');
    }
    expect(byLabel('Increase Strength').disabled).toBe(true);
    expect(byLabel('Increase Wisdom').disabled).toBe(true);
    await click(byLabel('Decrease Strength'));
    expect($('progress').value).toBe(2);
    await click(byLabel('Increase Wisdom'));
    expect(byLabel('Increase Strength').disabled).toBe(true);
    expect(byLabel('Increase Wisdom').disabled).toBe(false);
    await click(buttonByText('Custom'));
    expect(byLabel('Strength base score').value).toBe('18');
    await click(buttonByText('Standard array'));
    expect(byLabel('Strength array score').value).toBe('8');
    await click(buttonByText('Point buy'));
    expect(byLabel('Strength base score').value).toBe('14');
    expect(byLabel('Wisdom base score').value).toBe('9');
    expect(save).not.toHaveBeenCalled();
  });

  it('blocks incomplete or fractional scores and retains the draft on a failed save', async () => {
    const save = await editor();
    const strength = byLabel('Strength base score');
    for (const invalid of ['', '12.5']) {
      await type(strength, invalid);
      expect(buttonByText('Apply scores').disabled).toBe(true);
    }
    await type(strength, '19');
    save.mockRejectedValueOnce(new Error('Storage full'));
    await click(buttonByText('Apply scores'));
    expect(strength.value).toBe('19');
    await click(buttonByText('Point buy'));
    expect(byLabel('Strength base score').readOnly).toBe(false);
    expect($('progress').value).toBe(27);
    await type(byLabel('Strength base score'), '15');
    expect($('progress').value).toBe(18);
  });
});
