import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import DriveSyncPanel, {
  backupContentsCopy,
  restoreSummaryCopy,
} from '../cloud/DriveSyncPanel.jsx';

const summary = (overrides = {}) => ({
  charactersAdded: 0,
  charactersSkipped: 0,
  charactersRenamed: 0,
  contentSources: 0,
  contentSourcesSkipped: 0,
  homebrew: 0,
  homebrewSkipped: 0,
  settingsApplied: 0,
  ...overrides,
});

describe('Backup on this device', () => {
  it('shows the backup section when Google Drive is not configured', () => {
    const markup = renderToStaticMarkup(createElement(DriveSyncPanel, {}));
    expect(markup).toContain('Google Drive is unavailable in this build.');
    expect(markup).toContain('Backup on this device');
    expect(markup).toContain('Download backup');
    expect(markup).toContain('Restore from backup…');
    expect(markup).toContain('Include imported content');
    // Content is included by default, as an on/off switch.
    expect(markup).toMatch(/role="switch" aria-checked="true"[^>]*class="fcb-switch is-compact is-on"/);
    expect(markup).toContain('accept=".zip,application/zip"');
    expect(markup).not.toContain('Connect Google Drive');
  });

  it('describes what a backup holds before restoring it', () => {
    expect(
      backupContentsCopy({
        characters: [{}, {}],
        homebrew: [{}],
        content: { files: [{ sourceId: 'a' }, { sourceId: 'a' }, { sourceId: null, path: 'x.xml' }] },
      }),
    ).toBe('2 characters, 1 homebrew draft and 2 content sources');
    expect(backupContentsCopy({ characters: [{}], homebrew: [], content: { files: [] } })).toBe(
      '1 character and 0 homebrew drafts',
    );
  });

  it('summarises a restore', () => {
    expect(
      restoreSummaryCopy(
        summary({ charactersAdded: 3, charactersRenamed: 1, contentSources: 2, homebrew: 1, settingsApplied: 4, charactersSkipped: 2 }),
      ),
    ).toBe(
      'Backup restored. Added 3 characters (1 under a new name, as the name was taken), 2 content sources and 1 homebrew draft. Applied 4 settings. Kept 2 items already on this device as they were.',
    );
    expect(restoreSummaryCopy(summary({ charactersSkipped: 1 }))).toBe(
      'Backup restored. Nothing new to add. Kept 1 item already on this device as it was.',
    );
  });
});
