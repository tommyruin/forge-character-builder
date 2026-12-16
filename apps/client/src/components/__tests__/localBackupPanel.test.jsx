import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DriveSyncPanel, {
  backupContentsCopy,
  restoreSummaryCopy,
} from '../cloud/DriveSyncPanel.jsx';

// The real module-level service reads VITE_GOOGLE_CLIENT_ID, so whether Drive
// counts as configured would otherwise depend on the build environment. Each
// test picks its own client id; the service itself is the real one.
const drive = vi.hoisted(() => ({ service: null }));

vi.mock('../../cloud/driveSyncService.js', async (importOriginal) => {
  const actual = await importOriginal();
  drive.create = (clientId) => actual.createDriveSyncService({ clientId });
  drive.service = drive.create('');
  return {
    ...actual,
    get driveSyncService() {
      return drive.service;
    },
  };
});

afterEach(() => {
  drive.service = drive.create('');
});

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
    drive.service = drive.create('');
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

  it('offers to connect Google Drive when a client id is configured', () => {
    drive.service = drive.create('test-client.apps.googleusercontent.com');
    const markup = renderToStaticMarkup(createElement(DriveSyncPanel, {}));
    expect(markup).not.toContain('Google Drive is unavailable in this build.');
    expect(markup).toContain('Connect Google Drive');
    expect(markup).toContain('Backup on this device');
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
