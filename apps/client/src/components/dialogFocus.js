// WebKit can skip buttons on Tab, even when the button has a tabIndex of 0.
// Walk each visible control explicitly so a button-only dialog keeps focus.
export function moveDialogFocus(dialog, event) {
  if (!dialog || event.key !== 'Tab' || event.defaultPrevented) return;
  const controls = Array.from(dialog.querySelectorAll(
    'button, input, select, textarea, a[href], summary, [contenteditable="true"], [tabindex]',
  )).filter((element) =>
    element.tabIndex >= 0 &&
    !element.matches(':disabled') &&
    !element.closest('[hidden], [inert]') &&
    element.getClientRects().length &&
    getComputedStyle(element).visibility !== 'hidden',
  );
  // Tab visits a radio group once. Arrow keys still move inside the group.
  const stops = controls.filter((element) => {
    if (element.type !== 'radio' || !element.name) return true;
    const group = controls.filter((other) =>
      other.type === 'radio' && other.form === element.form && other.name === element.name);
    return (group.find((radio) => radio.checked) ?? group[0]) === element;
  });
  event.preventDefault();
  if (!stops.length) return;
  const index = stops.indexOf(document.activeElement);
  const next = event.shiftKey
    ? (index <= 0 ? stops.length - 1 : index - 1)
    : (index + 1) % stops.length;
  stops[next].focus();
}
