import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { claudeTokenReady } from '@metro-labs/client/api/claude';
import type { ConnectionRow } from '@metro-labs/client/api/model';
import { addOrgModel, beginOrgClaudeLogin, finishOrgClaudeLogin, updateOrgModel } from '@metro-labs/client/api/org-models';
import { FormField } from './FormField.js';
import { FieldLabel } from './FieldLabel.js';
import { PasteAddress, SignInLink } from './ProviderSignIn.js';
import { useSignInTab } from './sign-in-tab.js';
import { TextLink } from './TextLink.js';
import { Actions } from './ui/Actions.js';
import { GROW } from '../lib/style.js';
import { afterModelChange } from '../lib/model-queries.js';
import { useAction } from '../lib/use-action.js';

const PLAN_NOTE = 'Needs a Claude Pro or Max plan. The token lasts about a year, and every agent of the organization can use it.';
const AGAIN_NOTE = 'Sign in again to replace the token this account holds. The routes stay.';
const HOW = 'On a computer with Claude Code installed, run claude setup-token, sign in, then paste the token here.';
const START_FAILED = 'Could not start the Claude sign-in.';
const CODE_HINT = 'Approve on the Claude page. It then shows a code: copy it and paste it here.';
const CLAUDE_SETTINGS_URL = 'https://claude.ai/settings';
export const REVOKE_NOTE = 'Replacing or removing a token in Metro does not revoke it at Anthropic. Revoke old ones in your Claude settings:';
const INPUT = { autoCapitalize: 'none', autoComplete: 'off', autoCorrect: false, spellCheck: false } as const;

function useSaveToken(connection: ConnectionRow | null, onDone: () => void): { busy: boolean; error: string | null; save: (token: string) => void } {
  const client = useQueryClient();
  const { busy, error, run } = useAction();
  const save = (token: string): void => {
    run(() => {
      const job = connection === null ? addOrgModel({ provider: 'anthropic', label: '', claudeToken: token }) : updateOrgModel(connection.id, { claudeToken: token });
      return job.then(() => afterModelChange(client)).then(onDone);
    }, 'Could not save the Claude subscription.');
  };
  return { busy, error, save };
}

function RevokeNote(): ReactNode {
  return (
    <Column gap={2}>
      <Text size="xs" color="secondary">{REVOKE_NOTE}</Text>
      <TextLink size="xs" url={CLAUDE_SETTINGS_URL}>{CLAUDE_SETTINGS_URL}</TextLink>
    </Column>
  );
}

function PasteToken({ connection, onDone }: { connection: ConnectionRow | null; onDone: () => void }): ReactNode {
  const [draft, setDraft] = useState('');
  const { busy, error, save } = useSaveToken(connection, onDone);
  const ready = claudeTokenReady(draft);
  return (
    <Column gap={12}>
      <Text size="md">{HOW}</Text>
      <FormField label="Claude token" name="claude-token" variant="obscured" value={draft} placeholder="sk-ant-oat01-…" onChangeText={setDraft} style={GROW} inputProps={INPUT} />
      {draft.trim() === '' || ready ? null : <Text size="xs" color="danger">This is not a Claude token. It starts with sk-ant-oat01-.</Text>}
      <Actions error={error} main={{ label: busy ? 'Checking…' : 'Save', busy, disabled: !ready, onPress: () => { save(draft.trim()); } }} />
    </Column>
  );
}

function SignIn({ connection, onDone }: { connection: ConnectionRow | null; onDone: () => void }): ReactNode {
  const { starting, started, link, error, start } = useSignInTab(() => beginOrgClaudeLogin(connection?.id ?? ''), (login) => login.url, START_FAILED);
  return (
    <Column gap={10}>
      <SignInLink link={link} label="Open the Claude sign-in">
        <Button size="md" color="primary" label="Sign in with Claude" loading={starting} disabled={starting} onPress={start} />
      </SignInLink>
      {started === null ? null : (
        <PasteAddress key={started.id} label="Code from Claude" hint={CODE_HINT} name="claude-code" placeholder="Paste the code" finish={(code) => finishOrgClaudeLogin(started.id, code)} onDone={onDone} />
      )}
      {error !== null ? <Text size="md" color="danger">{error}</Text> : null}
    </Column>
  );
}

export function ClaudeConnect({ connection, onDone, children }: { connection: ConnectionRow | null; onDone: () => void; children?: ReactNode }): ReactNode {
  return (
    <Column gap={24}>
      <Column gap={12}>
        <FieldLabel>Claude subscription</FieldLabel>
        <Text size="md" color="secondary">{connection === null ? PLAN_NOTE : AGAIN_NOTE}</Text>
        <SignIn connection={connection} onDone={onDone} />
        <RevokeNote />
      </Column>
      <Column gap={12}>
        <FieldLabel>Or a token</FieldLabel>
        <PasteToken connection={connection} onDone={onDone} />
      </Column>
      {children === undefined ? null : (
        <Column gap={12}>
          <FieldLabel>Or an API key</FieldLabel>
          {children}
        </Column>
      )}
    </Column>
  );
}
