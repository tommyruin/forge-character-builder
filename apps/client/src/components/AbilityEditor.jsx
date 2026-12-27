import { useMemo, useState } from 'react';
import {
  POINT_BUY_BUDGET,
  POINT_BUY_EDIT_MAX,
  POINT_BUY_EDIT_MIN,
  isBeyondEditableRange,
  pointBuyCost,
  pointBuyRemaining,
} from '../pointBuy.js';

import Icon from './Icon';

const ORDER = ['Strength', 'Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma'];
const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8];
const MODES = [
  ['custom', 'Custom', 'edit'],
  ['pointBuy', 'Point buy', 'points'],
  ['array', 'Standard array', 'array'],
  ['bestOfRolls', 'Roll dice', 'randomize'],
];

// The .dnd5e <generationOption> enum: 0 Roll3D6, 1 Roll4D6DiscardLowest,
// 2 Array (also used by custom and fresh scores), 3 Points.
export function modeFromGenerationOption(generationOption, scores = {}) {
  // The file has no separate Custom enum. An exact permutation can reopen
  // with swap controls without storing an extra method in the character.
  if (generationOption === 2 && hasStandardArray(scores)) return 'array';
  if (generationOption === 3) return 'pointBuy';
  if (generationOption === 1 || generationOption === 0) return 'bestOfRolls';
  return 'custom';
}

function hasStandardArray(scores) {
  return STANDARD_ARRAY.every((score) => Object.values(scores).includes(score));
}

function toScores(abilities) {
  return Object.fromEntries(abilities.map((ability) => [ability.name, ability.baseScore]));
}

function toPayload(scores) {
  return {
    strength: scores.Strength,
    dexterity: scores.Dexterity,
    constitution: scores.Constitution,
    intelligence: scores.Intelligence,
    wisdom: scores.Wisdom,
    charisma: scores.Charisma,
  };
}

function rollDie(sides) {
  return Math.floor(Math.random() * sides) + 1;
}

function rollAbilityScore(index, diceCount) {
  const dice = Array.from({ length: diceCount }, () => rollDie(6)).sort((a, b) => a - b);
  return {
    id: `roll-${Date.now()}-${index}`,
    dice,
    value: dice.slice(-3).reduce((total, value) => total + value, 0),
  };
}

function modifierLabel(value) {
  const modifier = value < 10 ? Math.trunc((value - 11) / 2) : Math.trunc((value - 10) / 2);
  return `${modifier >= 0 ? '+' : ''}${modifier}`;
}

function signedLabel(value) {
  return `${value >= 0 ? '+' : ''}${value}`;
}

// The saved score comes from the engine, which applies every maximum; an
// edited, not yet applied score is previewed against the ability's maximum,
// which features such as Primal Champion raise above 20.
export function previewFinalScore(ability, baseScore) {
  if (baseScore === ability.baseScore && typeof ability.finalScore === 'number') {
    return ability.finalScore;
  }
  const total = baseScore + ability.additionalScore;
  return Math.min(total, ability.maximum ?? 20);
}

function bonusSourcesFor(ability) {
  if (Array.isArray(ability.bonusSources) && ability.bonusSources.length > 0) {
    return ability.bonusSources
      .map((source) => ({
        source: source.source ?? source.Source ?? '',
        value: source.value ?? source.Value ?? 0,
      }))
      .filter((source) => source.value !== 0 || source.source);
  }
  if (ability.additionalSummary) {
    return ability.additionalSummary.split(', ').filter(Boolean).map((source) => ({ source, value: 0 }));
  }
  return ability.additionalScore === 0
    ? []
    : [{ source: 'Character options', value: ability.additionalScore }];
}

export default function AbilityEditor({ abilities, generationOption, disabled, onSave, draftState = undefined }) {
  const byName = useMemo(() => Object.fromEntries(abilities.map((a) => [a.name, a])), [abilities]);
  const baseScores = useMemo(() => toScores(abilities), [abilities]);
  const localState = useState(null);
  const [saved, setDraft] = draftState ?? localState;
  // A bonus change leaves the draft intact. Applying or undoing a set of
  // base scores starts a new comparison, even when the tab was hidden.
  const key = JSON.stringify([generationOption, ...ORDER.map((name) => baseScores[name])]);
  const current = saved?.key === key ? saved : {
    key,
    mode: modeFromGenerationOption(generationOption, baseScores),
    diceCount: generationOption === 0 ? 3 : 4,
    diceDrafts: {},
    drafts: {
      custom: {},
      pointBuy: generationOption === 3 ? {} : Object.fromEntries(ORDER.map((name) => [name, 8])),
      array: hasStandardArray(baseScores) ? {} :
        Object.fromEntries(ORDER.map((name, index) => [name, STANDARD_ARRAY[index]])),
    },
  };
  const { mode, diceCount, diceDrafts, drafts } = current;
  const { rolls = [], rollAssignments = {} } = diceDrafts[diceCount] ?? {};
  const edit = (patch) => setDraft({ ...current, ...patch });
  const rolledScores = Object.fromEntries(ORDER.map((name) => [
    name, rolls.find((roll) => roll.id === rollAssignments[name])?.value ?? baseScores[name],
  ]));
  const activeScores = mode === 'bestOfRolls' ? rolledScores : { ...baseScores, ...drafts[mode] };
  const method = mode === 'bestOfRolls' ? diceCount - 3 : mode === 'pointBuy' ? 3 : 2;
  const dirty = method !== (generationOption ?? 2) || ORDER.some((name) => activeScores[name] !== baseScores[name]);
  const pointsRemaining = pointBuyRemaining(activeScores);
  // Scores another tool bought on the extended curve (16+, or below 8) are
  // priced honestly but not editable here: Custom mode is the way to change them.
  const importedPointBuy = generationOption === 3 && mode === 'pointBuy'
    && ORDER.some((name) => isBeyondEditableRange(baseScores[name]));
  const pointBuyValid = importedPointBuy
    || (ORDER.every((name) => Number.isInteger(activeScores[name]) && !isBeyondEditableRange(activeScores[name])) && pointsRemaining >= 0);
  const scoreRangeValid = ORDER.every((name) => Number.isInteger(activeScores[name]) && activeScores[name] >= 3 && activeScores[name] <= 20);
  const showPointCost = mode === 'pointBuy';
  const canApply = !disabled
    && dirty
    && scoreRangeValid
    && (mode !== 'pointBuy' || (pointBuyValid && !importedPointBuy))
    && (mode !== 'array' || hasStandardArray(activeScores))
    && (mode !== 'bestOfRolls' || rolls.length === ORDER.length);

  const updateDraft = (patch) => {
    edit({ drafts: { ...drafts, [mode]: { ...drafts[mode], ...patch } } });
  };

  const generateRolls = () => {
    const nextRolls = ORDER.map((_, index) => rollAbilityScore(index, diceCount));
    const assignments = Object.fromEntries(ORDER.map((name, index) => [name, nextRolls[index].id]));
    edit({ diceDrafts: { ...diceDrafts, [diceCount]: { rolls: nextRolls, rollAssignments: assignments } } });
  };

  const setRollAssignment = (name, rollId) => {
    const previousRollId = rollAssignments[name];
    const otherAbility = ORDER.find((abilityName) => rollAssignments[abilityName] === rollId);
    const nextAssignments = { ...rollAssignments, [name]: rollId };
    if (otherAbility && previousRollId) nextAssignments[otherAbility] = previousRollId;
    edit({ diceDrafts: { ...diceDrafts, [diceCount]: { rolls, rollAssignments: nextAssignments } } });
  };

  const save = async () => {
    if (!canApply) return;
    try {
      await onSave({ ...toPayload(activeScores), generationOption: method });
      setDraft(null);
    } catch {
      // The workspace reports the error. Keep the draft so the player can retry.
    }
  };

  // No frame or heading of its own: BuildTab's "Ability Scores" section panel
  // already provides both.
  return (
    <div>
      <div className="fcb-ability-methods" role="group" aria-label="Ability score entry method">
        {MODES.map(([key, label, icon]) => (
          <button
            key={key}
            type="button"
            className={`fcb-mode-button ${mode === key ? 'is-active' : ''}`}
            aria-pressed={mode === key}
            onClick={() => edit({ mode: key })}
            disabled={disabled}
          >
            <Icon name={icon} />
            {label}
          </button>
        ))}
      </div>

      {mode === 'pointBuy' && (
        <div className={`fcb-ability-summary ${pointBuyValid ? '' : 'is-warning'}`}>
          <span>Points remaining</span>
          <progress aria-label="Points remaining" value={Math.max(0, pointsRemaining)} max={POINT_BUY_BUDGET} />
          <strong role="status">{pointsRemaining} / {POINT_BUY_BUDGET}</strong>
        </div>
      )}

      {mode === 'bestOfRolls' && (
        <div className="fcb-roll-controls">
          <select
            className="fcb-select"
            aria-label="Dice method"
            value={diceCount}
            disabled={disabled}
            onChange={(event) => {
              edit({ diceCount: Number(event.target.value) });
            }}
          >
            <option value={4}>4d6, drop lowest</option>
            <option value={3}>3d6</option>
          </select>
          <button
            type="button"
            onClick={generateRolls}
            disabled={disabled}
            className="fcb-button"
          >
            <Icon name="randomize" />
            Generate scores
          </button>
        </div>
      )}

      {mode !== 'pointBuy' && (
        <div className="fcb-ability-summary">
          <span>Base score total</span>
          <strong role="status">
            {scoreRangeValid ? ORDER.reduce((sum, name) => sum + activeScores[name], 0) : '—'}
          </strong>
        </div>
      )}

      <div className={`fcb-ability-grid ${showPointCost ? 'has-point-cost' : ''}`}>
        <div className="fcb-ability-row fcb-ability-row-header">
          <span className="fcb-ability-column-name">Ability</span>
          <span className="fcb-ability-column-score">
            {mode === 'bestOfRolls' ? 'Roll' : 'Score'}
          </span>
          <span className="fcb-ability-column-bonus">Bonus</span>
          <span className="fcb-ability-column-total">Total</span>
          {showPointCost && (
            <span className="fcb-ability-column-cost">
              <span className="fcb-ability-label-full">Point Cost</span>
              <span className="fcb-ability-label-compact">Cost</span>
            </span>
          )}
        </div>
        {ORDER.map((name) => {
          const ability = byName[name];
          if (!ability) return null;
          const value = activeScores[name] ?? 0;
          const finalPreview = Number.isInteger(value) ? previewFinalScore(ability, value) : null;
          const sources = bonusSourcesFor(ability);
          const min = showPointCost ? POINT_BUY_EDIT_MIN : 3;
          const max = showPointCost ? POINT_BUY_EDIT_MAX : 20;
          const nextCost = pointBuyCost(value + 1) - pointBuyCost(value);
          const overBudget = showPointCost && nextCost > pointsRemaining;
          const canStep = !disabled && Number.isInteger(value);
          const dice = mode === 'bestOfRolls' && rolls.find((roll) => roll.id === rollAssignments[name])?.dice;

          return (
            <div key={name} className="fcb-ability-row">
              <span className="fcb-ability-name">
                <strong>{name}</strong>
                {dice ? (
                  <span className="fcb-rolled-dice" role="img" aria-label={`${dice.join(', ')}${dice.length === 4 ? ', lowest discarded' : ''}`}>
                    {dice.map((die, index) => (
                      <span key={index} className={dice.length === 4 && index === 0 ? 'is-dropped' : ''}>{die}</span>
                    ))}
                  </span>
                ) : <span>{ability.abbreviation}</span>}
              </span>
              {mode === 'bestOfRolls' && rolls.length === 0 && (
                <span
                  className="fcb-meta-pill"
                  aria-label={`${name} saved score`}
                >
                  {value}
                </span>
              )}
              {mode === 'bestOfRolls' && rolls.length > 0 && (
                <select
                  className="fcb-input"
                  value={rollAssignments[name] ?? ''}
                  onChange={(e) => setRollAssignment(name, e.target.value)}
                  disabled={disabled}
                  aria-label={`${name} generated score`}
                >
                  {rolls.map((roll) => {
                    const other = ORDER.find((ability) => rollAssignments[ability] === roll.id);
                    return <option key={roll.id} value={roll.id}>{roll.value}{other && other !== name ? ` ↔ ${other}` : ''}</option>;
                  })}
                </select>
              )}
              {mode === 'array' && (
                <select
                  className="fcb-input"
                  value={value}
                  disabled={disabled}
                  aria-label={`${name} array score`}
                  title="Swap scores"
                  onChange={(event) => {
                    const score = Number(event.target.value);
                    const other = ORDER.find((ability) => activeScores[ability] === score);
                    if (other) updateDraft({ [name]: score, [other]: value });
                  }}
                >
                  {STANDARD_ARRAY.map((score) => {
                    const other = ORDER.find((ability) => activeScores[ability] === score);
                    return <option key={score} value={score}>{score}{score !== value && other ? ` ↔ ${other}` : ''}</option>;
                  })}
                </select>
              )}
              {mode !== 'bestOfRolls' && mode !== 'array' && (
                <div className="fcb-score-stepper">
                  {!importedPointBuy && (
                    <button type="button" aria-label={`Decrease ${name}`} title={`Decrease ${name}`}
                      disabled={!canStep || value <= min} onClick={() => updateDraft({ [name]: value - 1 })}>
                      <Icon name="remove" />
                    </button>
                  )}
                  <input
                    type="number"
                    inputMode="numeric"
                    min={min}
                    max={max}
                    className="fcb-input"
                    value={value}
                    onChange={(e) => updateDraft({ [name]: e.target.value === '' ? '' : e.target.valueAsNumber })}
                    disabled={disabled}
                    readOnly={importedPointBuy}
                    aria-label={`${name} base score`}
                  />
                  {!importedPointBuy && (
                    <button type="button" aria-label={`Increase ${name}`}
                      title={showPointCost && value < max ? `Costs ${nextCost} ${nextCost === 1 ? 'point' : 'points'}` : `Increase ${name}`}
                      disabled={!canStep || value >= max || overBudget} onClick={() => updateDraft({ [name]: value + 1 })}>
                      <Icon name="add" />
                    </button>
                  )}
                </div>
              )}
              <span className={`fcb-ability-bonus${sources.length ? '' : ' is-empty'}`}>
                <span className={`fcb-meta-pill ${ability.additionalScore === 0 ? 'is-muted' : ''}`}>
                  {ability.additionalScore === 0 ? '0' : signedLabel(ability.additionalScore)}
                </span>
                {sources.length > 0 && (
                  <span className="fcb-ability-source-list"
                    title={sources.map(({ source, value }) => value ? `${source} ${signedLabel(value)}` : source).join(', ')}>
                    {sources.map((source, index) => (
                      <span key={`${source.source}-${index}`}>
                        {source.source}{source.value !== 0 ? ` ${signedLabel(source.value)}` : ''}
                      </span>
                    ))}
                  </span>
                )}
              </span>
              <span className="fcb-meta-pill fcb-ability-preview">
                {finalPreview === null ? '—' : `${finalPreview} (${modifierLabel(finalPreview)})`}
              </span>
              {mode === 'pointBuy' && (
                <span className="fcb-ability-cost">{pointBuyCost(value)}</span>
              )}
            </div>
          );
        })}
      </div>

      {mode === 'pointBuy' && importedPointBuy && (
        <p className="fcb-empty-copy mt-4">
          These scores were bought on the extended point-buy table; switch to Custom to change them.
        </p>
      )}
      {mode === 'pointBuy' && !pointBuyValid && (
        <p className="fcb-alert mt-4">Use whole scores from 8 to 15 and spend up to 27 points.</p>
      )}
      {!scoreRangeValid && mode !== 'pointBuy' && (
        <p className="fcb-alert mt-4">Use whole scores from 3 to 20.</p>
      )}

      <button
        onClick={save}
        disabled={!canApply}
        className="fcb-button fcb-button-primary mt-4 w-full"
      >
        <Icon name="tick" />
        Apply scores
      </button>
    </div>
  );
}
