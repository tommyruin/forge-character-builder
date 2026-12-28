import { useState } from 'react';
import Modal from './Modal';
import Icon from './Icon';
import { rulesLabel } from './RulesVersion';

export default function CharacterImportPreview({ preview, onCancel, onConfirm }) {
  const { file, id, requestedName, level, race, background, rulesetMode, files, packs } = preview;
  const replacesPacks = packs.some((pack) => pack.action === 'replace');
  const [confirmed, setConfirmed] = useState(false);
  return (
    <Modal open title="Import character" onClose={onCancel} footer={
      <>
        <button data-dialog-initial-focus type="button" className="fcb-button" onClick={onCancel}>Cancel</button>
        <button type="button" className="fcb-button fcb-button-primary" disabled={replacesPacks && !confirmed} onClick={onConfirm}>
          <Icon name="import" /> Import & open
        </button>
      </>
    }>
      <div className="fcb-import-summary">
        <h4>{requestedName}</h4>
        <p>{[`Level ${level}`, race, preview.class, background, rulesLabel(rulesetMode)].filter(Boolean).join(' · ')}</p>
        <p className="fcb-muted-copy">{file.name}</p>
      </div>
      {id !== requestedName && (
        <p className="fcb-warning-note">
          A character with this name already exists. This copy will be saved as <strong>{id}</strong>.
        </p>
      )}
      {files.length || packs.length ? (
        <>
          <p>Bundled content is shared by all characters. Library changes can remain if the character fails to open.</p>
          {packs.length > 0 && (
            <ul className="[overflow-wrap:anywhere]">
              {packs.map(({ name, action }, i) => (
                <li key={i}><strong>{name}</strong> · {{ add: 'Add pack', keep: 'Keep local pack', replace: 'Replace local pack' }[action]}</li>
              ))}
            </ul>
          )}
          {replacesPacks && (
            <label className="fcb-warning-note flex items-start gap-2">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              Replace the marked local packs, including their drafts.
            </label>
          )}
          {files.length > 0 && (
            <details>
              <summary>{files.length} bundled {files.length === 1 ? 'file' : 'files'}</summary>
              <ul className="fcb-muted-copy mt-2">{files.map((path, i) => <li key={i}>{path}</li>)}</ul>
            </details>
          )}
        </>
      ) : <p>Only this character will be added to this browser.</p>}
    </Modal>
  );
}
