import { useLayoutEffect, useRef } from 'react';

/**
 * Shared section navigation for workspace tabs: a sidebar on wide editor
 * panes that the container queries collapse into a horizontal pill strip.
 * All four workspace tabs render their sub-navigation through this component
 * so the layout stays identical between them.
 *
 * Items: { key, label, detail?, badge? } — `badge` renders inside the title
 * (status dots), `detail` is the smaller second line.
 *
 * @param {{
 *   ariaLabel: string,
 *   items: { key: string, label: import('react').ReactNode, ariaLabel?: string, detail?: import('react').ReactNode, badge?: import('react').ReactNode }[],
 *   activeKey: string,
 *   onSelect: (key: string) => void,
 *   className?: string,
 * }} props
 */
export default function SectionNav({ ariaLabel, items, activeKey, onSelect, className }) {
  const rail = useRef(null);
  useLayoutEffect(() => {
    const nav = rail.current;
    const reveal = () => {
      if (nav.scrollWidth <= nav.clientWidth) return;
      const selected = nav.querySelector('[aria-current="page"]');
      if (!selected) return;
      const box = nav.getBoundingClientRect();
      const item = selected.getBoundingClientRect();
      const inset = parseFloat(getComputedStyle(nav).paddingLeft) || 0;
      if (item.left < box.left + inset || item.right > box.right - inset) {
        nav.scrollLeft += item.left + item.width / 2 - box.left - box.width / 2;
      }
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [activeKey]);

  return (
    <nav
      ref={rail}
      className={className ? `fcb-left-nav ${className}` : 'fcb-left-nav'}
      aria-label={ariaLabel}
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          aria-label={item.ariaLabel}
          aria-current={activeKey === item.key ? 'page' : undefined}
          className={`fcb-nav-item${activeKey === item.key ? ' is-active' : ''}`}
          onClick={() => onSelect(item.key)}
        >
          <span className="fcb-nav-item-title">
            {item.label}
            {item.badge ?? null}
          </span>
          {item.detail != null && (
            <span className="fcb-nav-item-detail">{item.detail}</span>
          )}
        </button>
      ))}
    </nav>
  );
}
