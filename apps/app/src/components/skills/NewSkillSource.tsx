import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { addSkillSource } from '@metro-labs/client/api/org-skill-sources';
import { FormField } from '../FormField.js';
import { TextLink } from '../TextLink.js';
import { Actions } from '../ui/Actions.js';
import { FocusFrame, FocusIntro } from '../ui/FocusFrame.js';
import { StateBlock } from '../ui/StateBlock.js';
import { READING_GITHUB, SOURCE_INPUT } from './ChangeSource.js';
import { isSkillAdmin } from './SkillList.js';
import { go } from '../../lib/nav.js';
import { refreshSkills } from '../../lib/org-skill-queries.js';
import { queryError } from '../../lib/queries.js';

const TITLE = 'Add a GitHub source';
const TRUST = 'Anyone who can write to the repository can change what your agents are told, and agents may run its scripts. Use a repository you trust.';
const FORMAT = 'Each skill is a folder with a SKILL.md, named like the folder. Hooks and shell lines in SKILL.md are refused.';
const TOKEN = 'Use a fine-grained token for this repository, with read-only Contents and an expiry. It stays on api.metro.box and is never shown again.';

const close = (): void => { go({ kind: 'org-skill-sources' }); };

function Hint({ children }: { children: string }): ReactNode {
  return <Text size="xs" color="secondary">{children}</Text>;
}

interface Fields {
  repository: string;
  ref: string;
  folder: string;
  token: string;
}

const ready = (fields: Fields): boolean => fields.repository.trim() !== '' && fields.ref.trim() !== '' && fields.token.trim() !== '';

function SourceForm(): ReactNode {
  const client = useQueryClient();
  const [fields, setFields] = useState<Fields>({ repository: '', ref: 'main', folder: 'skills', token: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof Fields) => (value: string): void => { setFields((now) => ({ ...now, [key]: value })); };
  const save = (): void => {
    if (busy || !ready(fields)) return;
    setBusy(true);
    setError(null);
    addSkillSource(fields)
      .then(() => refreshSkills(client))
      .then(close)
      .catch((err: unknown) => { setError(queryError(err, 'Could not add this source.')); })
      .finally(() => { setBusy(false); setFields((now) => ({ ...now, token: '' })); });
  };
  return (
    <>
      <FocusIntro title="Sync skills from GitHub" text="Metro reads the repository with your token and keeps its skills in the organization. Give them to agents afterwards." />
      <Column gap={20}>
        <FormField label="Repository" name="skill-source-repository" value={fields.repository} onChangeText={set('repository')} placeholder="organization/skills" disabled={busy} autoFocus inputProps={SOURCE_INPUT} />
        <FormField label="Branch, tag or commit" name="skill-source-ref" value={fields.ref} onChangeText={set('ref')} disabled={busy} inputProps={SOURCE_INPUT} />
        <Column gap={6}>
          <FormField label="Skills folder" name="skill-source-folder" value={fields.folder} onChangeText={set('folder')} placeholder="skills" disabled={busy} inputProps={SOURCE_INPUT} />
          <Hint>The folder that holds skill-name/SKILL.md. Empty means the repository root.</Hint>
        </Column>
        <Column gap={6}>
          <FormField label="Read-only token" name="skill-source-token" value={fields.token} onChangeText={set('token')} placeholder="github_pat_…" variant="obscured" disabled={busy} onSubmit={save} inputProps={SOURCE_INPUT} />
          <Hint>{TOKEN}</Hint>
          <TextLink size="xs" url="https://github.com/settings/personal-access-tokens/new">Create a fine-grained GitHub token</TextLink>
        </Column>
        <Column gap={4}>
          <Hint>{TRUST}</Hint>
          <Hint>{FORMAT}</Hint>
        </Column>
      </Column>
      <Actions error={error} note={busy ? READING_GITHUB : undefined} cancel={{ onPress: close, disabled: busy }} main={{ label: busy ? 'Adding…' : 'Add source', busy, disabled: !ready(fields), onPress: save }} />
    </>
  );
}

export function NewSkillSourcePage(): ReactNode {
  return (
    <FocusFrame title={TITLE} onClose={close}>
      {isSkillAdmin() ? <SourceForm /> : <StateBlock icon="book" title="Only an admin can add a source" text="Ask an admin of the organization to add it." action={{ label: 'Back to GitHub sources', onPress: close }} />}
    </FocusFrame>
  );
}
