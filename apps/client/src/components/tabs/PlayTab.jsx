import { useEffect, useMemo, useRef, useState } from 'react';
import WorkspaceTabLayout, { WorkspaceBand } from '../WorkspaceTabLayout';
import SectionNav from '../SectionNav';
import Icon from '../Icon';
import DescriptionPanel from '../DescriptionPanel';
import Modal, { DialogFooter } from '../Modal';
import { useWorkspace } from '../WorkspaceContext';
import useMobileDescriptionNavigation from '../../hooks/useMobileDescriptionNavigation';
import usePlay from './play/usePlay';
import QuickRoll from './play/QuickRoll';
import './play/PlayControls.css';
import { adjustPlayState, d20Penalty, previewDice } from '../../play/performAction';
import { diceExpression, rollError } from '../../play/dice';
import {
  concentrationDc,
  currentHp,
  damage,
  deactivate,
  endConcentration,
  freeCastKey,
  freeCastsLeft,
  heal,
  hitDiceLeft,
  setDeathSaves,
  setExhaustion,
  setInspiration,
  setSlotsUsed,
  setSpellPointsUsed,
  setTempHp,
  slotKey,
  slotsLeft,
  spellPointsLeft,
  toggleCondition,
} from '../../play/state';

// PLAY: the character in use at the table. Everything rollable and usable comes from the engine's
// play sheet; this tab rolls it, applies the result to play state (hit points, slots, conditions)
// and keeps the log. A use is one step: roll, effect, cost, log entry, and one Undo.

const SECTIONS = [
  ['attacks', 'Attacks'],
  ['spells', 'Spells'],
  ['items', 'Items'],
  ['features', 'Features'],
  ['checks', 'Checks'],
];

// Each roll mode with its short name for a phone, where Normal is simply neither of the others.
const MODES = [
  ['normal', 'Normal', 'Normal'],
  ['advantage', 'Advantage', 'Adv'],
  ['disadvantage', 'Disadvantage', 'Dis'],
];

const TEMPORARY_HINT = 'Enter an amount to set temporary hit points. Leave it blank to clear them.';

const signed = (value) => (value >= 0 ? `+${value}` : `${value}`);

const bonus = (spec, sheet, state) => signed(spec.toHit.modifier - d20Penalty(sheet, state));

const breakdown = (spec, sheet, state) => {
  const parts = spec.toHit.contributions.map((part) => `${part.label} ${signed(part.value)}`);
  const penalty = d20Penalty(sheet, state);
  if (penalty) parts.push(`Exhaustion −${penalty}`);
  return parts.join(', ');
};

function Empty({ children }) {
  return <p className="fcb-muted-copy fcb-play-empty">{children}</p>;
}

// ---- Vitals -----------------------------------------------------------------

// The band under the workspace navigation: hit points and the roll mode are always in reach;
// conditions, hit dice and the rarer switches open under it.
function Vitals({ sheet, state, store, mode, onMode, onRoll, onAction, onDamaged }) {
  const [amount, setAmount] = useState('');
  const [expanded, setExpanded] = useState(false);
  const popoverRef = useRef(null);
  const moreRef = useRef(null);
  const savesRef = useRef(null);
  // The conditions popover closes on Escape or a press anywhere outside it.
  useEffect(() => {
    if (!expanded) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') {
        setExpanded(false);
        moreRef.current?.focus();
      }
    };
    const onPointer = (event) => {
      if (popoverRef.current?.contains(event.target) || moreRef.current?.contains(event.target) || savesRef.current?.contains(event.target)) return;
      setExpanded(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [expanded]);
  const hp = currentHp(state, sheet);
  const value = Number(amount);
  const usable = /^\d+$/.test(amount) && Number.isSafeInteger(value) && value > 0;
  const canClear = amount === '' && state.tempHp > 0;
  const invalid = amount !== '' && !usable;
  const apply = (change) => {
    if (!usable) return;
    adjustPlayState(store, change === damage ? 'damage' : 'healing', (current) => change(current, sheet, value));
    setAmount('');
  };
  const setTemporary = () => {
    if (!usable && !canClear) return;
    adjustPlayState(store, 'temporary hit points', (current) => setTempHp(current, usable ? value : 0));
    setAmount('');
    setExpanded(false);
  };
  const rests = sheet.actions.filter((action) => action.kind === 'rest');
  const hitDice = sheet.actions.filter((action) => action.kind === 'hit-die');
  const down = hp === 0 && sheet.hp.max > 0;
  const { successes, failures } = state.deathSaves;
  const outcome = failures === 3 ? 'Dead' : successes === 3 ? 'Stable' : null;
  const quiet = !down && !state.concentration && state.active.length === 0 && state.conditions.length === 0 && state.exhaustion === 0 && !state.inspiration;
  const diceLeft = sheet.hitDice.reduce((sum, pool) => sum + hitDiceLeft(state, sheet, pool.die), 0);
  const slots = sheet.slots.reduce((sum, slot) => sum + slotsLeft(state, sheet, slot.pool, slot.level), 0);
  const percent = sheet.hp.max > 0 ? Math.round((hp / sheet.hp.max) * 100) : 0;

  return (
    <div className="fcb-play-vitals" data-testid="play-vitals" role="group" aria-label="Vitals">
      <div className="fcb-play-vitals-row">
        <div className="fcb-play-hp" aria-live="polite">
          <span className="fcb-field-label"><Icon name="heal" /> HP</span>
          <span className="fcb-play-hp-value">
            <strong data-testid="play-hp">{hp}</strong>
            <span className="fcb-muted-copy">/ {sheet.hp.max}</span>
            {state.tempHp > 0 && <span className="fcb-play-temp" data-testid="play-temp-hp" title="Temporary hit points">+{state.tempHp} temp</span>}
          </span>
          <span className={`fcb-play-hp-bar${percent <= 25 ? ' is-low' : ''}`} aria-hidden="true">
            <span style={{ width: `${percent}%` }} />
          </span>
        </div>

        <form
          className="fcb-play-hp-entry"
          onSubmit={(event) => {
            event.preventDefault();
            if (!usable) return;
            apply(damage);
            onDamaged(value);
          }}
        >
          <input
            className="fcb-input"
            inputMode="numeric"
            aria-label="Amount"
            placeholder="Amount"
            data-testid="play-hp-amount"
            value={amount}
            aria-invalid={invalid || undefined}
            onChange={(event) => setAmount(event.target.value)}
          />
          <button type="submit" className="fcb-button fcb-button-danger" disabled={!usable} aria-label="Damage" data-testid="play-damage">
            <Icon name="remove" className="fcb-play-phone" />
            <span className="fcb-play-wide">Damage</span>
          </button>
          <button type="button" className="fcb-button" disabled={!usable || hp >= sheet.hp.max} aria-label="Heal" data-testid="play-heal" onClick={() => apply(heal)}>
            <Icon name="add" className="fcb-play-phone" />
            <span className="fcb-play-wide">Heal</span>
          </button>
          <button type="button" className="fcb-button fcb-play-wide" disabled={!usable && !canClear} title={TEMPORARY_HINT} onClick={setTemporary}>
            {canClear ? 'Clear temporary' : 'Set temporary'}
          </button>
        </form>

        <div className="fcb-play-modes" role="radiogroup" aria-label="Roll with">
          {MODES.map(([key, label, short]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={mode === key}
              aria-label={label}
              className={`fcb-play-mode${mode === key ? ' is-active' : ''}${key === 'normal' ? ' fcb-play-wide' : ''}`}
              data-testid={`play-mode-${key}`}
              // Pressing the mode that is on turns it off again, so a phone needs no Normal button.
              onClick={() => onMode(mode === key ? 'normal' : key)}
            >
              <span className="fcb-play-wide">{label}</span>
              <span className="fcb-play-phone">{short}</span>
            </button>
          ))}
        </div>

        <div className="fcb-play-vitals-actions">
          <button
            type="button"
            className="fcb-button fcb-initiative"
            aria-label={`Roll initiative ${bonus(sheet.initiative, sheet, state)}`}
            data-testid="play-roll-initiative"
            title={sheet.initiative.advantageSources.length > 0 ? `Advantage from ${sheet.initiative.advantageSources.join(', ')}` : undefined}
            onClick={() => onRoll(sheet.initiative)}
          >
            <Icon name="roll" /><span className="fcb-play-wide">Initiative</span><span className="fcb-play-phone">Init</span> {bonus(sheet.initiative, sheet, state)}
          </button>
          {rests.map((action) => (
            <button key={action.id} type="button" className="fcb-button fcb-play-wide" data-testid={`play-action-${action.id}`} onClick={() => onAction(action)}>
              <Icon name={action.id === 'rest:short' ? 'short-rest' : 'long-rest'} />
              {action.label}
            </button>
          ))}
          <button
            type="button"
            className="fcb-button"
            ref={moreRef}
            aria-expanded={expanded}
            aria-haspopup="dialog"
            data-testid="play-vitals-more"
            onClick={() => setExpanded((open) => !open)}
          >
            <span className="fcb-play-wide">Conditions</span>
            <span className="fcb-play-phone">More</span>
            <Icon name="chevron-down" />
          </button>
        </div>
      </div>

      {/* What is in effect right now, on a line that is always there at one height: a status
          starting or ending never moves anything under the band. */}
      <div className="fcb-play-status" data-testid="play-status">
        {invalid && <span role="alert" className="fcb-invalid-amount">Enter a positive whole number</span>}
        {down && (
          <span className="fcb-play-status-chip is-danger" data-testid="play-death-saves">
            {outcome ? <strong role="status">{outcome}</strong> : (
              <button type="button" className="fcb-link-button" onClick={() => onRoll(sheet.deathSave)}>
                Roll death save
              </button>
            )}
            <button type="button" className="fcb-link-button fcb-play-save-counts" ref={savesRef}
              title="Adjust death saves" aria-haspopup="dialog" aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}>
              {successes} {successes === 1 ? 'success' : 'successes'} · {failures} {failures === 1 ? 'failure' : 'failures'}
            </button>
          </span>
        )}
        {state.concentration && (
          <span className="fcb-play-status-chip" data-testid="play-concentration">
            Concentrating on <strong>{state.concentration}</strong>
            <button type="button" className="fcb-play-status-end" aria-label="End concentration" title="End concentration" onClick={() => adjustPlayState(store, 'ending concentration', endConcentration)}>
              ×
            </button>
          </span>
        )}
        {state.active
          .filter((entry) => entry.label !== state.concentration)
          .map((entry) => (
            <span key={entry.id} className="fcb-play-status-chip">
              {entry.label}
              <button type="button" className="fcb-play-status-end" aria-label={`End ${entry.label}`} title={`End ${entry.label}`} onClick={() => adjustPlayState(store, 'ending the effect', (current) => deactivate(current, entry.id))}>
                ×
              </button>
            </span>
          ))}
        {state.conditions.map((name) => (
          <span key={name} className="fcb-play-status-chip">
            {name}
            <button type="button" className="fcb-play-status-end" aria-label={`Remove ${name}`} title={`Remove ${name}`} onClick={() => adjustPlayState(store, 'condition change', (current) => toggleCondition(current, name))}>
              ×
            </button>
          </span>
        ))}
        {state.exhaustion > 0 && (
          <span className="fcb-play-status-chip">
            Exhaustion {state.exhaustion}
            {sheet.rules.exhaustionD20Penalty > 0 ? ` (−${state.exhaustion * sheet.rules.exhaustionD20Penalty} to d20 rolls)` : ''}
          </span>
        )}
        {state.inspiration && <span className="fcb-play-status-chip">Inspiration</span>}
        {quiet && !invalid && (
          <>
            {sheet.hp.max === 0 && <span>Choose a class in Build to set HP.</span>}
            {sheet.hitDice.length > 0 && <span><Icon name="randomize" /> Hit dice <strong>{diceLeft} / {sheet.hitDice.reduce((sum, pool) => sum + pool.max, 0)}</strong></span>}
            {sheet.slots.length > 0 && <span><Icon name="spell" /> Slots <strong>{slots} / {sheet.slots.reduce((sum, slot) => sum + slot.max, 0)}</strong></span>}
          </>
        )}
      </div>

      {/* Opens over the page rather than in it, for the same reason. */}
      {expanded && (
        <div className="fcb-play-popover" ref={popoverRef} role="dialog" aria-label="Conditions">
          <div className="fcb-play-popover-row fcb-play-phone fcb-play-popover-title">
            <span className="fcb-panel-title">Conditions & rests</span>
            <button type="button" className="fcb-icon-button" aria-label="Close conditions" title="Close conditions"
              onClick={() => { setExpanded(false); moreRef.current?.focus(); }}>
              <Icon name="close" />
            </button>
          </div>
          <div className="fcb-play-popover-body">
          {down && (
            <div className="fcb-play-popover-row" role="group" aria-label="Death saves">
              {[['successes', 'Successes'], ['failures', 'Failures']].map(([key, label]) => (
                <span key={key} className="fcb-play-death-track">
                  <span>{label}</span>
                  {[1, 2, 3].map((count) => (
                    <button
                      key={count}
                      type="button"
                      className={`fcb-resource-pip${state.deathSaves[key] >= count ? '' : ' is-spent'}`}
                      aria-label={`${label}: ${count}`}
                      aria-pressed={state.deathSaves[key] >= count}
                      onClick={() =>
                        adjustPlayState(store, 'death saves', (current) => {
                          const next = current.deathSaves[key] === count ? count - 1 : count;
                          return key === 'successes'
                            ? setDeathSaves(current, next, current.deathSaves.failures)
                            : setDeathSaves(current, current.deathSaves.successes, next);
                        })
                      }
                    />
                  ))}
                </span>
              ))}
            </div>
          )}
          <div className="fcb-play-popover-row fcb-play-phone">
            {rests.map((action) => (
              <button
                key={action.id}
                type="button"
                className="fcb-button"
                onClick={() => {
                  onAction(action);
                  setExpanded(false);
                }}
              >
                <Icon name={action.id === 'rest:short' ? 'short-rest' : 'long-rest'} />
                {action.label}
              </button>
            ))}
            <button type="button" className="fcb-button" disabled={!usable && !canClear} title={TEMPORARY_HINT} onClick={setTemporary}>
              {usable ? `Set ${value} temporary` : canClear ? 'Clear temporary' : 'Set temporary'}
            </button>
          </div>
          <div className="fcb-play-chips" role="group" aria-label="Conditions">
            {sheet.rules.conditions.map((name) => {
              const on = state.conditions.includes(name);
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={on}
                  className={`fcb-play-chip${on ? ' is-on' : ''}`}
                  onClick={() => adjustPlayState(store, 'condition change', (current) => toggleCondition(current, name))}
                >
                  {name}
                </button>
              );
            })}
          </div>
          <div className="fcb-play-popover-row">
            <div className="fcb-resource-counter" role="group" aria-label="Exhaustion">
              <span className="fcb-field-label">Exhaustion</span>
              <button type="button" className="fcb-icon-button" aria-label="Lower exhaustion" disabled={state.exhaustion === 0} onClick={() => adjustPlayState(store, 'exhaustion', (current) => setExhaustion(current, current.exhaustion - 1))}><Icon name="remove" /></button>
              <strong aria-live="polite">{state.exhaustion}</strong>
              <button type="button" className="fcb-icon-button" aria-label="Raise exhaustion" disabled={state.exhaustion === 6} onClick={() => adjustPlayState(store, 'exhaustion', (current) => setExhaustion(current, current.exhaustion + 1))}><Icon name="add" /></button>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={state.inspiration}
              className={`fcb-play-chip${state.inspiration ? ' is-on' : ''}`}
              onClick={() => adjustPlayState(store, 'inspiration', (current) => setInspiration(current, !current.inspiration))}
            >
              Inspiration
            </button>
            {hitDice.map((action) => {
              const die = action.costs[0].die;
              const left = hitDiceLeft(state, sheet, die);
              return (
                <button
                  key={action.id}
                  type="button"
                  className="fcb-button"
                  disabled={left === 0}
                  data-testid={`play-action-${action.id}`}
                  aria-label={`Spend ${die} hit die (${left} left)`}
                  title={`Roll ${diceExpression(action.rolls[0].dice)} and regain that many hit points`}
                  onClick={() => onAction(action)}
                >
                  <Icon name="randomize" /> {die} · {left} left
                </button>
              );
            })}
          </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Actions ----------------------------------------------------------------

// The ways a levelled spell can be paid for right now, in the order a player reaches for them:
// at will (spending nothing), a cast that needs no slot, then slots or spell points from the
// lowest level, then as a ritual.
function castWays(action, state, sheet) {
  const ways = [];
  // A feature that casts it at will has no count: like a ritual, that way spends nothing.
  if (action.options.atWill) ways.push({ key: 'at-will', label: 'At will (no slot)', choice: {} });
  const free = action.options.freeCasts;
  if (free) {
    const key = freeCastKey(free.recharge, action.id);
    const left = freeCastsLeft(state, key, free.max);
    if (left > 0) ways.push({ key: 'free', label: `No slot (${left} left)`, choice: { freeCast: key } });
  }
  for (const slot of action.options.slots ?? []) {
    if (slotsLeft(state, sheet, slot.pool, slot.level) < 1) continue;
    ways.push({
      key: slotKey(slot.pool, slot.level),
      label: `Level ${slot.level}${slot.pool === 'pact' ? ' (pact)' : ''}`,
      choice: { slot },
    });
  }
  for (const cost of action.options.points ?? []) {
    if (spellPointsLeft(state, sheet) < cost.points) continue;
    ways.push({ key: `points:${cost.level}`, label: `Level ${cost.level} · ${cost.points} points`, choice: { points: cost } });
  }
  if (action.options.ritual) ways.push({ key: 'ritual', label: 'Ritual', choice: {} });
  return ways;
}

/**
 * @typedef {{
 *   state: any,
 *   sheet: any,
 *   store: any,
 *   mode: any,
 *   riders: any,
 *   onAction: (...args: any[]) => unknown,
 *   onManual: (action: any, choice: any) => void,
 *   onInspect: (...args: any[]) => void,
 * }} ActionRowContext
 */

/** @param {ActionRowContext & { action: any, selected: boolean }} props */
function ActionRow({ action, state, sheet, store, mode, riders, onAction, onManual, onInspect, selected }) {
  const spec = action.rolls[0] ?? null;
  const healRoll = action.rolls.find((roll) => roll.kind === 'heal') ?? null;
  const ways = castWays(action, state, sheet);
  const [wayKey, setWayKey] = useState('');
  const way = ways.find((entry) => entry.key === wayKey) ?? ways[0];
  const needsSlot = action.options.slots !== undefined || action.options.points !== undefined || action.options.freeCasts !== undefined || action.options.atWill === true;
  const stacks = action.options.ammunition ?? [];
  const stack = stacks.find((entry) => entry.identifier === state.ammoFor[action.id]) ?? stacks[0];
  const spent = action.kind === 'feature' && action.detail.startsWith('0 of');
  const blocked = (needsSlot && !way) || spent;
  const choice = {
    ...(needsSlot && way ? way.choice : {}),
    ...(stack ? { ammunition: stack.identifier } : {}),
  };
  // Dice that spells in effect add to this character's own hits (a mark on the target).
  const extraDice = action.kind === 'attack' ? riders : [];
  const hasD20 = spec?.toHit != null;
  const hasDice = (spec?.dice.length ?? 0) > 0;
  const verb = action.kind === 'spell' ? 'Cast' : 'Use';
  // A lasting spell is cast once, and its rolls are then free for as long as it runs.
  const lasting = action.sustained && action.rolls.length > 0;
  const running = state.active.some((entry) => entry.id === action.id);
  // The roll a lasting spell makes freely once it is cast, or (for anything else) the roll that pays for it.
  const rollChoice = lasting ? { free: true } : choice;
  const dice = spec ? previewDice(action, healRoll ?? spec, hasD20
    ? { part: 'damage', extraDice }
    : { ...rollChoice, extraDice }, state) : '';
  const rollLead = !lasting || running;
  // Until a lasting spell is cast there is nothing to roll.
  const locked = lasting && !running;
  const lockedHint = locked ? 'Cast the spell first' : undefined;

  return (
    <li className={`fcb-play-row${selected ? ' is-selected' : ''}`} data-testid={`play-action-${action.id}`}>
      <div className="fcb-play-row-text">
        {action.elementId ? (
          <button
            type="button"
            className="fcb-play-row-name"
            aria-label={`${action.label} details`}
            aria-pressed={selected}
            onClick={(event) => onInspect(action, event.currentTarget)}
          >
            {action.label}
          </button>
        ) : (
          <strong>{action.label}</strong>
        )}
        <span className="fcb-muted-copy text-xs">
          {[
            running ? 'Active' : '',
            action.detail,
            spec?.save ? `DC ${spec.save.dc}${spec.save.ability ? ` ${spec.save.ability}` : ''} save` : '',
          ].filter(Boolean).join(' · ')}
        </span>
        {spec?.text ? <span className="fcb-muted-copy text-xs">{spec.text}</span> : null}
        {action.notes.map((note) => (
          <span key={note} className="fcb-muted-copy text-xs">{note}</span>
        ))}
      </div>
      <div className="fcb-play-row-actions">
        {stacks.length > 0 && (
          <select
            className="fcb-select"
            aria-label={`Ammunition for ${action.label}`}
            value={stack?.identifier ?? ''}
            onChange={(event) => adjustPlayState(store, 'ammunition change', (current) => ({ ...current, ammoFor: { ...current.ammoFor, [action.id]: event.target.value } }))}
          >
            {stacks.map((entry) => (
              <option key={entry.identifier} value={entry.identifier}>{entry.name} ×{entry.amount}</option>
            ))}
          </select>
        )}
        {needsSlot && (
          <select
            className="fcb-select"
            aria-label={`Slot for ${action.label}`}
            value={way?.key ?? ''}
            disabled={ways.length === 0}
            onChange={(event) => setWayKey(event.target.value)}
          >
            {ways.length === 0 && <option value="">Nothing left</option>}
            {ways.map((entry) => (
              <option key={entry.key} value={entry.key}>{entry.label}</option>
            ))}
          </select>
        )}
        {lasting && (
          <button
            type="button"
            className={`fcb-button${running ? '' : ' fcb-button-primary'}`}
            disabled={blocked}
            title={running ? 'Cast it again, spending another slot' : 'Spend the slot and start the spell; its rolls are then free'}
            data-testid={`play-cast-${action.id}`}
            onClick={() => onAction(action, { ...choice, part: 'cast' })}
          >
            {running ? 'Recast' : 'Cast'}
          </button>
        )}
        {hasD20 && (
          <button
            type="button"
            className={`fcb-button${rollLead ? ' fcb-button-primary' : ''}`}
            disabled={lasting ? locked : blocked}
            title={lockedHint ?? `To hit: ${breakdown(spec, sheet, state)}`}
            aria-label={`${needsSlot && !lasting ? 'Cast' : 'Roll to hit'} ${bonus(spec, sheet, state)}`}
            data-testid={`play-hit-${action.id}`}
            onClick={() => onAction(action, { ...rollChoice, part: 'attack', mode })}
          >
            <Icon name="roll" />
            {needsSlot && !lasting ? 'Cast ' : ''}{bonus(spec, sheet, state)}
          </button>
        )}
        {hasD20 && hasDice && (
          <>
            <button type="button" className="fcb-button" disabled={locked} title={lockedHint ?? 'Roll damage'} aria-label={`Roll damage ${dice}`} data-testid={`play-damage-${action.id}`} onClick={() => onAction(action, { part: 'damage', extraDice })}>
              {dice}
            </button>
            <button type="button" className="fcb-button" disabled={locked} title={lockedHint ?? 'Critical hit: roll every damage die twice'} aria-label="Roll critical damage" onClick={() => onAction(action, { part: 'damage', crit: true, extraDice })}>
              Crit
            </button>
          </>
        )}
        {!hasD20 && action.mapped && (lasting || action.kind !== 'spell' || !action.sustained) && (
          <button
            type="button"
            className={`fcb-button${action.kind === 'attack' || !rollLead ? '' : ' fcb-button-primary'}`}
            disabled={lasting ? locked : blocked}
            title={lockedHint ?? (lasting ? 'Roll again; nothing is spent' : undefined)}
            data-testid={`play-use-${action.id}`}
            onClick={() => onAction(action, { ...rollChoice, part: 'all', extraDice })}
          >
            {healRoll && action.kind !== 'attack' ? <Icon name="heal" /> : null}
            {action.kind === 'attack' || lasting ? dice : (
              healRoll || (hasDice && action.kind === 'spell') ? `${verb} ${dice}` : verb
            )}
          </button>
        )}
        {/* A lasting spell with nothing to roll: casting it is all there is. */}
        {!hasD20 && action.mapped && action.kind === 'spell' && action.sustained && !lasting && (
          <button
            type="button"
            className={`fcb-button${running ? '' : ' fcb-button-primary'}`}
            disabled={blocked}
            data-testid={`play-use-${action.id}`}
            onClick={() => onAction(action, { ...choice, part: 'all' })}
          >
            {running ? 'Recast' : 'Cast'}
          </button>
        )}
        {!action.mapped && (
          <button type="button" className="fcb-button" disabled={blocked} data-testid={`play-manual-${action.id}`} onClick={() => onManual(action, choice)}>
            {action.kind === 'item' ? 'Use' : 'Roll by hand'}
          </button>
        )}
      </div>
    </li>
  );
}

/** @param {ActionRowContext & { actions: any[], empty: import('react').ReactNode, inspectedId: string | null }} props */
function ActionList({ actions, empty, inspectedId, ...rest }) {
  if (actions.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul className="fcb-play-list">
      {actions.map((action) => (
        <ActionRow key={action.id} action={action} selected={action.id === inspectedId} {...rest} />
      ))}
    </ul>
  );
}

function Slots({ sheet, state, store }) {
  if (sheet.slots.length === 0 && !sheet.spellPoints) return null;
  return (
    <div className="fcb-play-slots" data-testid="play-slots">
      {sheet.spellPoints && (
        <div className="fcb-play-slot-row" data-testid="play-spell-points">
          <span className="fcb-field-label">Spell points</span>
          <div className="fcb-resource-counter" role="group" aria-label="Spell points">
            <button type="button" className="fcb-icon-button" aria-label="Spend a spell point" disabled={spellPointsLeft(state, sheet) === 0} onClick={() => adjustPlayState(store, 'spell point change', (current) => setSpellPointsUsed(current, sheet, current.spellPointsUsed + 1))}><Icon name="remove" /></button>
            <strong aria-live="polite">{spellPointsLeft(state, sheet)} of {sheet.spellPoints.max}</strong>
            <button type="button" className="fcb-icon-button" aria-label="Regain a spell point" disabled={state.spellPointsUsed === 0} onClick={() => adjustPlayState(store, 'spell point change', (current) => setSpellPointsUsed(current, sheet, current.spellPointsUsed - 1))}><Icon name="add" /></button>
          </div>
        </div>
      )}
      {sheet.slots.map((slot) => {
        const used = state.slotsUsed[slotKey(slot.pool, slot.level)] ?? 0;
        return (
          <div key={slotKey(slot.pool, slot.level)} className="fcb-play-slot-row">
            <span className="fcb-field-label">Level {slot.level}{slot.pool === 'pact' ? ' pact' : ''}</span>
            <strong aria-live="polite">{slotsLeft(state, sheet, slot.pool, slot.level)} / {slot.max}</strong>
            <div className="fcb-resource-pips" role="group" aria-label={`Level ${slot.level} slots`}>
              {Array.from({ length: slot.max }, (_, index) => {
                const available = index < slot.max - used;
                return (
                  <button
                    key={index}
                    type="button"
                    className={`fcb-resource-pip${available ? '' : ' is-spent'}`}
                    aria-label={available ? `Spend a level ${slot.level} slot` : `Regain a level ${slot.level} slot`}
                    aria-pressed={available}
                    onClick={() => adjustPlayState(store, 'spell slot change', (current) => setSlotsUsed(current, sheet, slot.pool, slot.level, available ? used + 1 : used - 1))}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---- Checks -----------------------------------------------------------------

function Checks({ sheet, state, onRoll }) {
  return (
    <>
      <div className="fcb-play-abilities">
        <div className="fcb-play-ability fcb-play-column-labels" aria-hidden="true">
          <span>Ability</span><span>Check</span><span>Save</span>
        </div>
        {sheet.abilities.map((check, index) => {
          const save = sheet.saves[index];
          return (
            <div key={check.id} className="fcb-play-ability">
              <span className="fcb-field-label">{check.label}</span>
              <button type="button" className="fcb-button" aria-label={`${check.label} check ${bonus(check, sheet, state)}`} title={breakdown(check, sheet, state)} data-testid={`play-roll-${check.id}`} onClick={() => onRoll(check)}>
                <Icon name="roll" /> <strong>{bonus(check, sheet, state)}</strong>
              </button>
              <button type="button" className="fcb-button" aria-label={`${check.label} save ${bonus(save, sheet, state)}`} title={breakdown(save, sheet, state)} data-testid={`play-roll-${save.id}`} onClick={() => onRoll(save)}>
                <Icon name="shield" /> <strong>{bonus(save, sheet, state)}</strong>
              </button>
            </div>
          );
        })}
      </div>
      <ul className="fcb-play-skills">
        {sheet.skills.map((skill) => (
          <li key={skill.id}>
            <button type="button" className="fcb-play-skill" title={breakdown(skill, sheet, state)} data-testid={`play-roll-${skill.id}`} onClick={() => onRoll(skill)}>
              <span>
                {skill.label}
                {(skill.expertise || skill.proficient) && (
                  <span className="fcb-play-training" title={skill.expertise ? 'Expertise' : 'Proficient'}>
                    <Icon name={skill.expertise ? 'feat' : 'tick'} />
                    <span className="sr-only">{skill.expertise ? 'Expertise' : 'Proficient'}</span>
                  </span>
                )}
              </span>
              <strong>{bonus(skill, sheet, state)}</strong>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

// ---- Log --------------------------------------------------------------------

// The roll mode already identifies advantage. Show the actual dice and
// modifier, with discarded dice struck through, and keep the log format intact.
function RollBreakdown({ record }) {
  return (
    <>
      {record.terms.map((term, index) => (
        <span key={index}>
          {term.sign < 0 ? ' − ' : index > 0 ? ' + ' : ''}
          {term.kind === 'const' ? Math.abs(term.value) : (
            <span title={`${term.count}d${term.faces}`}>
              {term.dice.map((die, i) => (
                <span key={i}>
                  {i > 0 && (term.keep ? ' ' : ', ')}
                  {die.kept ? die.value : <s aria-label={`Dropped ${die.value}`}>{die.value}</s>}
                </span>
              ))}
            </span>
          )}
        </span>
      ))}
      {record.play.applied.map((effect, i) => <span key={i}> · {effect}</span>)}
    </>
  );
}

const resultNote = (record, prefix, suffix) => {
  const parts = [record.play.detail?.toLowerCase() === record.label?.toLowerCase() ? '' : record.play.detail];
  if (record.play.mode !== 'normal') parts.push(record.play.mode);
  if (record.play.crit === 'crit') parts.push('natural 20');
  if (record.play.crit === 'fumble') parts.push('natural 1');
  if (record.play.dc != null && record.play.rollKind !== 'death-save') parts.push(`DC ${record.play.dc}`);
  const note = parts.filter(Boolean).join(' · ');
  return note ? prefix + note + suffix : '';
};

function RollList({ records, itemTestId = 'play-log-entry' }) {
  return (
    <ol className="fcb-play-log">
      {records.map((record) => (
        <li key={record.id} className={record.play.undone ? 'is-undone' : ''} data-testid={itemTestId}>
          <strong>{record.total}</strong>
          <span>
            {record.label}
            <span className="fcb-muted-copy text-xs block">
              {resultNote(record, '', ' · ')}<RollBreakdown record={record} />
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

// Keep the latest roll in view. History includes its full breakdown even on narrow screens.
function RollBar({ store, log, undo, onUndo, onClear }) {
  const [open, setOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const buttonRef = useRef(null);
  const closeHistory = () => {
    setOpen(false);
    setConfirmClear(false);
    buttonRef.current?.focus({ preventScroll: true });
  };
  const latest = log[log.length - 1];
  const records = open ? [...log].reverse() : [];
  return (
    <footer className="fcb-play-rollbar" data-testid="play-rolls" aria-label="Rolls">
      <div
        className={`fcb-play-result${latest?.play.crit ? ` is-${latest.play.crit}` : ''}${latest?.play.undone ? ' is-undone' : ''}`}
        role="status"
        aria-live="polite"
        data-testid="play-result"
      >
        {latest ? (
          <>
            <strong className="fcb-play-result-total" data-testid="play-result-total" title={String(latest.total)}>{latest.total}</strong>
            <span className="fcb-play-result-text">
              <span><strong>{latest.label}</strong>{resultNote(latest, ' · ', '')}</span>
              <span className="fcb-play-applied">{latest.play.undone ? 'Undone' : <RollBreakdown record={latest} />}</span>
            </span>
          </>
        ) : (
          <><Icon name="roll" /><span className="fcb-muted-copy">No rolls yet</span></>
        )}
      </div>
      <QuickRoll store={store} />
      <button
        type="button"
        className="fcb-icon-button"
        disabled={!undo}
        data-testid="play-undo"
        aria-label={undo ? `Undo ${undo.label}` : 'Undo'}
        title={undo ? `Undo ${undo.label}` : 'Nothing to undo'}
        onClick={() => undo && onUndo(undo.actionId)}
      >
        <Icon name="undo" />
      </button>
      <button
        type="button"
        ref={buttonRef}
        className="fcb-icon-button"
        aria-label={`Roll history (${log.length})`}
        title="Roll history"
        disabled={!latest}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="play-history"
        onClick={() => setOpen((current) => !current)}
      >
        <Icon name="history" />
        {log.length > 0 && <span className="fcb-roll-count">{log.length}</span>}
      </button>
      <Modal
        open={open}
        title={confirmClear ? 'Clear roll history?' : `Roll history (${log.length})`}
        onClose={closeHistory}
        footer={confirmClear ? (
          <>
            <button type="button" className="fcb-button" onClick={() => setConfirmClear(false)}>Cancel</button>
            <button type="button" className="fcb-button fcb-button-danger" onClick={() => { closeHistory(); onClear(); }}>Clear history</button>
          </>
        ) : (
          <button type="button" className="fcb-button" aria-label="Clear log" onClick={() => setConfirmClear(true)}><Icon name="clear" /> Clear…</button>
        )}
      >
        {confirmClear ? <p>All rolls for this character will be deleted.</p> : <RollList records={records} />}
      </Modal>
    </footer>
  );
}

// ---- Rolling by hand ---------------------------------------------------------

function ManualDialog({ request, onClose, onConfirm }) {
  const { action } = request;
  const isItem = action.kind === 'item';
  const [dice, setDice] = useState('');
  const [effect, setEffect] = useState('none');
  const [keep, setKeep] = useState(false);
  const problem = dice.trim() === '' ? null : rollError(dice);
  return (
    <Modal
      open
      title={isItem ? `Use ${action.label}` : `Roll ${action.label}`}
      onClose={onClose}
      footer={
        <DialogFooter>
          <button type="button" className="fcb-button" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="fcb-button fcb-button-primary"
            disabled={problem !== null || (!isItem && dice.trim() === '')}
            data-testid="play-manual-confirm"
            onClick={() => onConfirm({ manualDice: dice.trim() || undefined, manualEffect: effect, skipCosts: keep })}
          >
            {isItem ? 'Use item' : 'Roll'}
          </button>
        </DialogFooter>
      }
    >
      <p className="fcb-muted-copy">
        {isItem
          ? 'This item has no roll recorded. Enter its dice if it has any; leave it blank to use it without rolling.'
          : 'These dice could not be read from the attack. Enter what to roll.'}
      </p>
      <label className="fcb-play-field">
        <span className="fcb-field-label">Dice</span>
        <input className="fcb-input" value={dice} placeholder="2d4+2" data-testid="play-manual-dice" onChange={(event) => setDice(event.target.value)} />
      </label>
      {problem && <p className="fcb-alert">{problem}</p>}
      {isItem && (
        <>
          <label className="fcb-play-field">
            <span className="fcb-field-label">The result</span>
            <select className="fcb-select" value={effect} onChange={(event) => setEffect(event.target.value)}>
              <option value="none">Is only shown</option>
              <option value="heal">Restores hit points</option>
              <option value="temp-hp">Gives temporary hit points</option>
            </select>
          </label>
          {action.costs.length > 0 && (
            <label className="fcb-play-check">
              <input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />
              <span>Keep it in the inventory</span>
            </label>
          )}
        </>
      )}
    </Modal>
  );
}

// ---- Tab --------------------------------------------------------------------

const SECTION_TITLES = Object.fromEntries(SECTIONS);

export default function PlayTab() {
  const { sheet, error, store, snapshot, perform, rollSpec, undo } = usePlay();
  const { busy, registerPrimaryScroll, registerDetailsScroll, resetPrimaryScroll, notify } = useWorkspace();
  const [mode, setMode] = useState('normal');
  const [selectedSection, setSection] = useState(null);
  const [manual, setManual] = useState(null);
  // The row whose description the details pane shows.
  const [inspected, setInspected] = useState(null);
  const { inspect, dismiss: dismissMobileDescription, descriptionPanelProps } = useMobileDescriptionNavigation({
    onInspect: () => undefined,
    registerDetailsScroll,
    returnLabel: 'Back to Play',
    detailsLabel: 'Details',
  });
  const groups = useMemo(() => {
    const of = (kind) => (sheet?.actions ?? []).filter((action) => action.kind === kind);
    return { attacks: of('attack'), spells: of('spell'), items: of('item'), features: of('feature') };
  }, [sheet]);

  if (error && !sheet) return <p className="fcb-alert">{error}</p>;
  if (!sheet || !snapshot.ready) return <p className="fcb-muted-copy fcb-play-empty">Loading…</p>;

  const state = snapshot.state;
  // Start on a usable list, even for an unarmed character with no spells.
  const section = selectedSection ?? Object.keys(groups).find((key) => groups[key].length) ?? 'checks';
  const count = (key) => key === 'checks'
    ? sheet.abilities.length + sheet.saves.length + sheet.skills.length
    : groups[key].length;
  // Advantage and disadvantage apply to the next d20 roll, then the choice returns to normal.
  const onRoll = (spec) => {
    rollSpec(spec, mode === 'normal' ? undefined : mode);
    setMode('normal');
  };
  const onAction = (action, choice = {}) => {
    const d20 = choice.part === 'attack';
    void perform(action, d20 && mode !== 'normal' ? { ...choice, mode } : { ...choice, mode: undefined });
    if (d20) setMode('normal');
  };
  // Damage while concentrating calls for a Constitution save; a failed one ends the spell.
  const onDamaged = (amount) => {
    const now = store.getSnapshot().state;
    const spell = now.concentration;
    const save = sheet.saves.find((entry) => entry.id === 'save:constitution');
    if (!spell || !save || currentHp(now, sheet) === 0) return;
    const dc = concentrationDc(amount);
    notify(`Took ${amount} damage while concentrating on ${spell}. Roll a Constitution save, DC ${dc}.`, {
      ms: 20000,
      action: {
        label: 'Roll save',
        onAction: () => {
          const current = store.getSnapshot().state;
          if (current.concentration !== spell || currentHp(current, sheet) === 0) return;
          const record = rollSpec({ ...save, id: 'concentration', label: `Concentration: ${spell}`, save: { ability: 'Constitution', dc } });
          if (!record) return;
          if (record.total < dc) {
            adjustPlayState(store, 'ending concentration', endConcentration);
            notify(`Rolled ${record.total} against DC ${dc}: concentration on ${spell} ends.`, { ms: 6000 });
          } else {
            notify(`Rolled ${record.total} against DC ${dc}: concentration on ${spell} holds.`, { ms: 4000 });
          }
        },
      },
    });
  };
  const onInspect = (action, source) => {
    setInspected({ id: action.id, elementId: action.elementId, label: action.label });
    inspect(action.elementId, source);
  };
  // Dice that spells now running add to this character's own attack damage.
  const riders = sheet.actions
    .filter((action) => action.options.rider && state.active.some((entry) => entry.id === action.id))
    .map((action) => action.options.rider.dice);
  const rowProps = {
    state,
    sheet,
    store,
    mode,
    riders,
    onAction,
    onInspect,
    inspectedId: inspected?.id ?? null,
    onManual: (action, choice) => setManual({ action, choice }),
  };

  return (
    <WorkspaceTabLayout
      className="fcb-play"
      data-testid="play-tab"
      inert={busy || undefined}
      shape="split"
      bands={
        <WorkspaceBand className="fcb-play-band">
          <Vitals sheet={sheet} state={state} store={store} mode={mode} onMode={setMode} onRoll={onRoll} onAction={onAction} onDamaged={onDamaged} />
        </WorkspaceBand>
      }
      rail={
        <SectionNav
          ariaLabel="Play sections"
          items={SECTIONS.map(([key, label]) => ({
            key, label,
            badge: <span aria-hidden="true" className="fcb-section-count">{count(key)}</span>,
          }))}
          activeKey={section}
          onSelect={(key) => {
            setSection(key);
            setInspected(null);
            dismissMobileDescription?.();
            resetPrimaryScroll();
          }}
        />
      }
    >
      <section className="fcb-panel fcb-play-primary" data-testid={`play-section-${section}`}>
        <header className="fcb-panel-header">
          <h2 className="fcb-panel-title">{SECTION_TITLES[section]} <span className="fcb-section-count">{count(section)}</span></h2>
        </header>
        <div className="fcb-panel-body fcb-play-scroll" ref={registerPrimaryScroll}>
          {section === 'attacks' && (
            <ActionList actions={groups.attacks} empty="Equip a weapon or add an attack in Manage." {...rowProps} />
          )}
          {section === 'spells' && (
            <>
              <Slots sheet={sheet} state={state} store={store} />
              <ActionList actions={groups.spells} empty="Choose or prepare spells in Magic." {...rowProps} />
            </>
          )}
          {section === 'items' && (
            <ActionList actions={groups.items} empty="Add potions or scrolls in Equipment." {...rowProps} />
          )}
          {section === 'features' && (
            <ActionList actions={groups.features} empty="Add a tracker in Manage → Resources." {...rowProps} />
          )}
          {section === 'checks' && <Checks sheet={sheet} state={state} onRoll={onRoll} />}
        </div>
        <RollBar store={store} log={snapshot.log} undo={snapshot.undo} onUndo={undo} onClear={() => store.clearLog()} />
      </section>

      <DescriptionPanel
        {...descriptionPanelProps}
        elementId={inspected?.elementId ?? null}
        placeholder={
          <section className="fcb-play-recent">
            <h2 className="fcb-panel-title">Recent rolls</h2>
            {snapshot.log.length ? (
              <RollList records={snapshot.log.slice(-6).reverse()} itemTestId="play-recent-entry" />
            ) : (
              <Empty>No rolls yet</Empty>
            )}
          </section>
        }
        hideEmptyOnMobile
      />

      {manual && (
        <ManualDialog
          request={manual}
          onClose={() => setManual(null)}
          onConfirm={(extra) => {
            void perform(manual.action, { ...manual.choice, ...extra, part: 'all' });
            setManual(null);
          }}
        />
      )}
    </WorkspaceTabLayout>
  );
}
