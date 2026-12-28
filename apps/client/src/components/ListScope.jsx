// A category changes the contents of a list. Keep it with the list controls
// and omit the picker entirely when there's no choice to make.
export default function ListScope({ label, items, value, onChange, showSingle = false }) {
  if (items.length < 2) {
    return showSingle && items.length === 1
      ? <strong className="fcb-single-scope">{items[0].label}</strong>
      : null;
  }
  return (
    <select
      className="fcb-select fcb-list-scope"
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {items.map((item) => (
        <option key={item.key} value={item.key}>
          {item.detail ? `${item.label} — ${item.detail}` : item.label}
        </option>
      ))}
    </select>
  );
}
