import { Children, useId, useRef } from 'react';
import Icon from './Icon';

// The native popover escapes the editor's scrolling panel. Escape, outside
// taps and focus return are handled by the browser. A single action stays
// directly reachable, even when grants or custom content are unavailable.
export default function AddActions({ children }) {
  const id = useId();
  const trigger = useRef(null);
  const actions = Children.toArray(children);
  if (actions.length < 2) return actions[0] ?? null;

  return (
    <>
      <button type="button" className="fcb-button fcb-add-action" ref={trigger} popoverTarget={id}>
        <Icon name="add" />
        Add
        <Icon name="chevron-down" className="fcb-icon-sm" />
      </button>
      <div
        id={id}
        className="fcb-add-options"
        role="group"
        aria-label="Add to character"
        popover="auto"
        onBeforeToggle={(event) => {
          if (event.newState !== 'open') return;
          const rect = trigger.current.getBoundingClientRect();
          const panel = event.currentTarget;
          const width = Math.min(280, window.innerWidth - 24);
          panel.style.width = `${width}px`;
          panel.style.left = `${Math.max(12, Math.min(rect.right, window.innerWidth - 12) - width)}px`;
          const below = window.innerHeight - rect.bottom >= 128;
          panel.style.top = below ? `${rect.bottom + 6}px` : 'auto';
          panel.style.bottom = below ? 'auto' : `${window.innerHeight - rect.top + 6}px`;
        }}
        onToggle={(event) => {
          if (event.newState === 'open') event.currentTarget.querySelector('button')?.focus();
        }}
        onClickCapture={(event) => {
          if (event.target instanceof Element && event.target.closest('button')) {
            event.currentTarget.hidePopover();
          }
        }}
        onKeyDown={(event) => {
          if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
          event.preventDefault();
          const buttons = Array.from(event.currentTarget.querySelectorAll('button')).filter((button) => !button.disabled);
          const offset = event.key === 'ArrowDown' ? 1 : -1;
          buttons[(buttons.findIndex((button) => button === document.activeElement) + offset + buttons.length) % buttons.length]?.focus();
        }}
      >
        {actions}
      </div>
    </>
  );
}
