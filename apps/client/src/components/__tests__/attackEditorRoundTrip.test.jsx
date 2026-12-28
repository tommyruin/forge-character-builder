// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { CharacterService, createEmptyLibrary, replaceLibraryFiles } from '@forge-cb/engine';
import AttackEditorModal, { attackDraft } from '../tabs/manage/AttackEditorModal';
import { buildAttackWriteRequest } from '../tabs/manage/attackEditorCalculations';
import { $, $$, byLabel, buttonByText, choose, click, mount, submit, type } from '../custom/__tests__/harness';

const rules = `<elements>
  <element id="ID_REED" name="Reed" type="Weapon" source="Fen">
    <setters><set name="damage" type="piercing">1d4</set></setters>
  </element>
  <element id="ID_SUN" name="Sun reed" type="Magic Item" source="Fen">
    <setters><set name="type">Weapon</set><set name="weapon">ID_REED</set>
      <set name="attack ability">Wisdom</set><set name="extra damage" type="fire">1d6</set>
    </setters>
  </element>
  <element id="ID_MIST" name="Mist drop" type="Spell" source="Fen">
    <setters><set name="level">0</set><set name="spell roll">ranged attack</set>
      <set name="spell damage" type="cold">1d4</set></setters>
  </element>
  <element id="ID_TIDE" name="Tide stone" type="Magic Item" source="Fen">
    <setters><set name="category">Wondrous Items</set><set name="attunement">true</set></setters>
    <rules><stat name="wisdom" value="2" /></rules>
  </element>
</elements>`;

const text = { name: 'Shard', range: '17 ft', description: 'Gleams at dusk.' };
const display = { ...text, bonus: '+8 vs AC', damage: '3d7+2 cold' };

function editor() {
  const library = createEmptyLibrary();
  replaceLibraryFiles(library, [['fen.xml', rules]]);
  const service = new CharacterService(undefined, library);
  const id = service.createCharacter('Dew').id;
  service.setAbilities(id, { strength: 12, dexterity: 16, constitution: 14, intelligence: 13, wisdom: 18, charisma: 10 });
  const reopen = () => {
    const reader = new CharacterService(undefined, library);
    reader.importCharacterXml(id, service.exportCharacterXml(id));
    return reader.getAttacks(id)[0];
  };
  const open = async (row) => {
    const save = (body) => row ? service.updateAttack(id, row.id, body) : service.createAttack(id, body);
    await mount(<AttackEditorModal open attack={row} attacks={service.getAttacks(id)}
      options={service.getAttackOptions(id)} detail={service.getCharacterDetail(id)} onSave={save} />);
  };
  return { library, service, id, open, reopen };
}

describe('attack editor saves through the character document', () => {
  it.each(['ID_REED', 'ID_SUN'])('keeps all overrides and restores the default ability on %s', async (itemId) => {
    const { service, id, open, reopen } = editor();
    service.addItem(id, { itemId, amount: 1, baseElementId: itemId === 'ID_REED' ? null : 'ID_REED' });
    const [row] = service.getAttacks(id);
    await open(row);
    for (const toggle of $$('[role="switch"]')) await click(toggle);
    for (const [key, value] of Object.entries(display)) await type($('#attack-' + key), value);
    await choose($('form select'), 'Dexterity');
    await submit($('form'));
    const saved = reopen();
    expect(saved).toMatchObject({ ...display, ability: 'Dexterity', abilityMode: 'explicit' });
    const draft = { ...attackDraft(saved), abilityMode: 'default', overrideFields: [] };
    service.updateAttack(id, row.id, buildAttackWriteRequest(draft, saved));
    expect(reopen()).toMatchObject({ ...row.generated, ability: row.defaultAbility, abilityMode: 'default', overriddenFields: [] });
  });

  it('edits a weapon whose definition is missing without losing the other stored values', async () => {
    const { library, service, id, open, reopen } = editor();
    service.addItem(id, { itemId: 'ID_REED', amount: 1, baseElementId: null });
    replaceLibraryFiles(library, []);
    const [row] = service.getAttacks(id);
    expect(row.generated).toBeNull();
    await open(row);
    expect($('form select')).toBeNull();
    await type($('#attack-damage'), display.damage);
    await submit($('form'));
    expect(reopen()).toMatchObject({ name: row.name, bonus: row.bonus, damage: display.damage, overriddenFields: ['damage'] });
  });

  it('keeps a new unarmed strike’s text and custom die, then restores automatic ability and die', async () => {
    const { service, id, open, reopen } = editor();
    await open(null);
    await click(buttonByText('Unarmed strike'));
    for (const [key, value] of Object.entries(text)) await type($('#attack-' + key), value);
    await choose($('#attack-unarmed-dice'), 'custom');
    await type(byLabel('Custom damage die'), '2d7');
    expect($('#attack-damage')).toBeNull();
    await submit($('form'));
    const row = reopen();
    expect(row).toMatchObject({ ...text, unarmed: { dice: '2d7' }, damage: '2d7+1 bludgeoning' });
    const draft = { ...attackDraft(row), abilityMode: 'explicit', abilityName: 'Wisdom' };
    service.updateAttack(id, row.id, buildAttackWriteRequest(draft, row));
    expect(reopen()).toMatchObject({ ...text, damage: '2d7+4 bludgeoning' });
    service.updateAttack(id, row.id, buildAttackWriteRequest({ ...draft, abilityMode: 'default', unarmedDice: '' }, row));
    expect(reopen()).toMatchObject({ ...text, abilityMode: 'default', damage: '1+1 bludgeoning' });
  });

  it.each([true, false])('keeps spell overrides when the linked spell is known (%s)', async (known) => {
    const { service, library, id, open, reopen } = editor();
    service.addGrantedSpell(id, { spellId: 'ID_MIST' });
    const [spell] = service.getAttackOptions(id).spells;
    service.createAttack(id, { mode: 'spell', spellId: spell.spellId, casterIdentifier: spell.casterIdentifier });
    if (!known) replaceLibraryFiles(library, []);
    const [row] = service.getAttacks(id);
    await open(row);
    for (const toggle of $$('[role="switch"]')) await click(toggle);
    for (const [key, value] of Object.entries(display)) await type($('#attack-' + key), value);
    await submit($('form'));
    expect(reopen()).toMatchObject({ ...display, source: { spellId: 'ID_MIST' } });
  });

  it('keeps every manual display field', async () => {
    const { open, reopen } = editor();
    await open(null);
    for (const [key, value] of Object.entries(display)) await type($('#attack-' + key), value);
    await submit($('form'));
    expect(reopen()).toMatchObject(display);
  });

  it('edits calculated inputs and displays only the totals that survive reopening', async () => {
    const { open, reopen } = editor();
    await open(null);
    await click(buttonByText('Calculated'));
    expect($('[role="switch"]')).toBeNull();
    expect($('form').textContent).not.toContain('Spellcasting');
    for (const [key, value] of Object.entries(text)) await type($('#attack-' + key), value);
    await choose(byLabel('Ability'), 'Wisdom');
    const [proficiency, abilityDamage] = $$('form input[type="checkbox"]');
    await click(proficiency);
    await click(abilityDamage);
    const [attack, damage] = $$('form input[type="number"]');
    await type(attack, '-2');
    await type(damage, '3');
    await type($('form input[placeholder="1d10"]'), '2d7');
    await choose($$('form select').at(-1), 'cold');
    expect($$('form output').map((field) => field.textContent)).toEqual(['+2 vs AC', '2d7+3 cold']);
    await submit($('form'));
    expect(reopen()).toMatchObject({ ...text, bonus: '+2 vs AC', damage: '2d7+3 cold', calculation: {
      ability: 'Wisdom', useProficiency: false, attackMiscBonus: -2, addAbilityToDamage: false,
      damageDice: '2d7', damageMiscBonus: 3, damageType: 'cold',
    } });
  });

  it('counts what raises the ability of a calculated attack, in the editor as on the sheet', async () => {
    const { service, id, open, reopen } = editor();
    const [stone] = service.addItem(id, { itemId: 'ID_TIDE', amount: 1, baseElementId: null }).items;
    service.attuneItem(id, stone.identifier, true);
    await open(null);
    await click(buttonByText('Calculated'));
    await type($('#attack-name'), text.name);
    await choose(byLabel('Ability'), 'Wisdom');
    await type($('form input[placeholder="1d10"]'), '2d7');
    await choose($$('form select').at(-1), 'cold');
    // Wisdom 18 and the stone's 2, with proficiency.
    const totals = ['+7 vs AC', '2d7+5 cold'];
    expect($$('form output').map((field) => field.textContent)).toEqual(totals);
    await submit($('form'));
    const { bonus, damage } = reopen();
    expect([bonus, damage]).toEqual(totals);
  });
});
