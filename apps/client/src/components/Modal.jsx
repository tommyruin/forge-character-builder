// Centered explanation/confirmation dialog. Renders nothing when closed; Escape or the
// backdrop dismisses. Keep children to short explanatory content + action rows.
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import { moveDialogFocus } from './dialogFocus';

// A dialog's action row (Cancel, Add, Save changes). It sticks to the bottom of the dialog's one
// scroll area, so the buttons stay in view on a long form; the body keeps room above it, so a field
// reached with Tab never sits hidden behind the row. A form dialog puts it last inside its <form>
// (so its submit button still submits); a dialog without a form passes its buttons as `footer`.
export function DialogFooter({ children, className = '', ...props }) {
  return (
    <div className={`fcb-toolbar fcb-dialog-footer justify-end ${className}`.trim()} {...props}>
      {children}
    </div>
  );
}

export default function Modal({
  open,
  title,
  onClose,
  children,
  footer = null,
  size = 'default',
}) {
  const dialog = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const node = dialog.current;
    const previous = document.activeElement;
    if (!node.contains(previous)) {
      (node.querySelector('[data-dialog-initial-focus]') ?? node).focus({ preventScroll: true });
    }
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected && !node.contains(previous)) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      const node = dialog.current;
      if (!node || e.defaultPrevented) return;
      const active = document.activeElement;
      if (active !== document.body && !node.contains(active)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose?.();
      }
      moveDialogFocus(node, e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const widthClass = size === 'wide' ? 'max-w-3xl' : 'max-w-md';

  const content = (
    <div
      className="fcb-scrim-overlay fixed inset-0 z-50 flex items-center justify-center p-6"
      data-testid="fcb-modal"
      onClick={onClose}
    >
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`flex max-h-[90vh] w-full ${widthClass} flex-col rounded-[var(--fcb-radius-lg)] border border-[var(--fcb-border)] bg-[var(--fcb-surface)] p-5 shadow-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="fcb-panel-title">{title}</h3>
          <button type="button" onClick={onClose} className="fcb-icon-button" aria-label="Close dialog"><Icon name="close" /></button>
        </div>
        {/* Cap the dialog at 90vh and scroll the body so tall content stays reachable on
            short/phone viewports (the header + close button stay pinned). */}
        <div className="fcb-modal-body space-y-3 overflow-y-auto text-sm text-[var(--fcb-text)]">
          {children}
          {footer && <DialogFooter>{footer}</DialogFooter>}
        </div>
      </div>
    </div>
  );

  // Portal out of container-query stacking contexts (such as .fcb-editor-pane)
  // so modals always layer above sticky chrome and passive workspace toasts.
  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
