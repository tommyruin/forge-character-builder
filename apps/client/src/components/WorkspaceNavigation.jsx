import Icon from './Icon';

const WORKSPACE_TABS = [
  ['build', 'Build', 'build'],
  ['magic', 'Magic', 'spell'],
  ['equipment', 'Equipment', 'item'],
  ['manage', 'Manage', 'manage'],
  ['play', 'Play', 'roll'],
  ['sheet', 'Sheet', 'card'],
];

// `badges` maps a tab key to true when that tab holds a required choice still
// open, so a choice that lives outside the tab being edited stays visible.
function OpenChoicesDot() {
  return (
    <>
      <span className="fcb-tab-dot" aria-hidden="true" />
      <span className="sr-only"> (choices open)</span>
    </>
  );
}

export function DesktopWorkspaceNavigation({ activeTab, onSelect, badges = {} }) {
  return (
    <nav className="fcb-secondary-tabs" aria-label="Character workspace">
      {WORKSPACE_TABS.map(([key, label, icon]) => (
        <button
          key={key}
          data-testid={`section-${key}`}
          aria-current={activeTab === key ? 'page' : undefined}
          className={`fcb-tab ${activeTab === key ? 'is-active' : ''}`}
          onClick={() => onSelect(key)}
          type="button"
        >
          <Icon name={icon} />
          {label}
          {badges[key] && <OpenChoicesDot />}
        </button>
      ))}
    </nav>
  );
}

export function MobileWorkspaceNavigation({ activeTab, onSelect, badges = {} }) {
  return (
    <nav
      className="fcb-mobile-workspace-nav"
      aria-label="Character workspace"
    >
      {WORKSPACE_TABS.map(([key, label, icon]) => (
        <button
          key={key}
          data-testid={`section-${key}`}
          aria-current={activeTab === key ? 'page' : undefined}
          className={activeTab === key ? 'is-active' : ''}
          onClick={() => onSelect(key)}
          type="button"
        >
          <Icon name={icon} />
          <span>{label}</span>
          {badges[key] && <OpenChoicesDot />}
        </button>
      ))}
    </nav>
  );
}
