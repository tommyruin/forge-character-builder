import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../Icon';
import Modal from '../../Modal';
import { rollError } from '../../../play/dice';
import { rollCustomDice } from '../../../play/performAction';

const DICE = [4, 6, 8, 10, 12, 20, 100];

function DiceDialog({ store, onClose }) {
  const [dice, setDice] = useState('');
  const problem = dice.trim() ? rollError(dice) : null;
  const recent = [...new Set(store.getSnapshot().log
    .filter((entry) => entry.play.rollKind === 'custom' && !DICE.some((faces) => entry.expr === `1d${faces}`))
    .map((entry) => entry.expr).reverse())].slice(0, 3);
  const roll = (input) => {
    rollCustomDice(input, store);
    onClose();
  };

  return (
    <Modal open title="Roll dice" onClose={onClose}>
      <div className="fcb-quick-dice" role="group" aria-label="Roll a die">
        {DICE.map((faces) => (
          <button key={faces} type="button" className="fcb-button" autoFocus={faces === 20}
            onClick={() => roll(`1d${faces}`)}>d{faces}</button>
        ))}
      </div>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (dice.trim() && !problem) roll(dice);
      }}>
        <label htmlFor="fcb-custom-dice" className="fcb-field-label">Custom roll</label>
        <div className="fcb-custom-roll">
          <input id="fcb-custom-dice" value={dice} type="text" autoComplete="off" spellCheck={false}
            className="fcb-input" maxLength={100} placeholder="2d6 + 3"
            aria-invalid={!!problem} aria-describedby={problem ? 'fcb-dice-error' : undefined}
            onChange={(event) => setDice(event.target.value)} />
          <button type="submit" className="fcb-button fcb-button-primary" disabled={!dice.trim() || !!problem}>
            <Icon name="randomize" /> Roll
          </button>
        </div>
        {problem && <p id="fcb-dice-error" role="alert" className="fcb-alert">{problem}</p>}
      </form>
      {!!recent.length && (
        <div>
          <span className="fcb-field-label">Roll again</span>
          <div className="fcb-quick-dice">
            {recent.map((expr) => (
              <button key={expr} type="button" className="fcb-button" title={expr} onClick={() => roll(expr)}>
                <span>{expr}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}

export default function QuickRoll({ store }) {
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  const close = () => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <button className="fcb-icon-button" type="button" ref={button}
        title="Roll dice" aria-label="Roll dice" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen(true)}>
        <Icon name="randomize" />
      </button>
      {open && createPortal(<DiceDialog store={store} onClose={close} />, document.body)}
    </>
  );
}
