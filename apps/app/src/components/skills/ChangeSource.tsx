import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { changeOrgSkillSource, type SkillSource } from '@metro-labs/client/api/org-skill-sources';
import { FormField } from '../FormField.js';
import { Modal, ModalText } from '../Modal.js';
import { Actions } from '../ui/Actions.js';
import { refreshSkills } from '../../lib/org-skill-queries.js';
import { queryError } from '../../lib/queries.js';
import { GROW } from '../../lib/style.js';

export const READING_GITHUB = 'Reading the repository on GitHub. This can take a minute.';

export const SOURCE_INPUT = { autoCapitalize: 'none', autoCorrect: false, autoComplete: 'off', spellCheck: false } as const;

export function ChangeSourceModal({ source, onClose }: { source: SkillSource; onClose: () => void }): ReactNode {
  const client = useQueryClient();
  const [ref, setRef] = useState(source.ref);
  const [folder, setFolder] = useState(source.folder);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = (): void => {
    if (!busy) onClose();
  };
  const save = (): void => {
    if (busy || ref.trim() === '') return;
    setBusy(true);
    setError(null);
    changeOrgSkillSource(source.id, { ref, folder, token })
      .then(() => refreshSkills(client))
      .then(onClose)
      .catch((err: unknown) => { setError(queryError(err, 'Could not change this source.')); })
      .finally(() => { setBusy(false); setToken(''); });
  };
  return (
    <Modal title="Change source" open onClose={close}>
      <Column gap={20}>
        <ModalText>{`${source.repository}. Leave the token empty to keep the stored one; it is never shown.`}</ModalText>
        <FormField label="Branch, tag or commit" name="skill-source-ref" value={ref} disabled={busy} onChangeText={setRef} style={GROW} inputProps={SOURCE_INPUT} />
        <FormField label="Skills folder" name="skill-source-folder" value={folder} placeholder="Empty means the repository root" disabled={busy} onChangeText={setFolder} style={GROW} inputProps={SOURCE_INPUT} />
        <FormField label="New read-only token" name="skill-source-token" value={token} placeholder="github_pat_…" variant="obscured" disabled={busy} onChangeText={setToken} onSubmit={save} style={GROW} inputProps={SOURCE_INPUT} />
        <Actions error={error} note={busy ? READING_GITHUB : undefined} cancel={{ onPress: close, disabled: busy }} main={{ label: 'Save', busy, disabled: ref.trim() === '', onPress: save }} />
      </Column>
    </Modal>
  );
}
