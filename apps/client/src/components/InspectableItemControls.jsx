import Icon from './Icon';

/**
 * @param {{
 *   elementId?: string | null,
 *   onInspect?: (elementId: string) => void,
 *   onActivate?: () => void,
 *   activationDisabled?: boolean,
 * } & import('react').ButtonHTMLAttributes<HTMLButtonElement>} props
 */
export function InspectableItemButton({
  elementId,
  onInspect,
  onActivate,
  activationDisabled = false,
  children,
  type = 'button',
  ...buttonProps
}) {
  const handleClick = () => {
    if (elementId && onInspect) onInspect(elementId);
    if (!activationDisabled && onActivate) onActivate();
  };

  return (
    <button type={type} {...buttonProps} onClick={handleClick}>
      {children}
    </button>
  );
}

export function InformationButton({
  elementId,
  label,
  onInspect,
  className = '',
  ...buttonProps
}) {
  if (!elementId || !onInspect) return null;

  return (
    <button
      type="button"
      {...buttonProps}
      className={`fcb-icon-button fcb-inline-icon ${className}`.trim()}
      title="Read description"
      aria-label={`About ${label}`}
      onClick={(event) => onInspect(elementId, event.currentTarget)}
    >
      <Icon name="info" />
    </button>
  );
}
