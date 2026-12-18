import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Button } from '@stage-labs/kit/react-native/button';
import { Text } from '@stage-labs/kit/react-native/text';
import { addRemoteAgent, setServerAvatar } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { AgentAvatar } from '../AgentAvatar.js';
import { useImagePicker } from '../AvatarPicker.js';
import { FormField } from '../FormField.js';
import { FocusFrame } from '../ui/FocusFrame.js';
import { StateBlock } from '../ui/StateBlock.js';
import { ADD_AGENT_ADMIN, mayAddAgent } from '../../lib/new-agent.js';
import { logError } from '../../lib/log.js';
import { go } from '../../lib/nav.js';
import { queryError, refreshServers } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const PREVIEW = 64;
const NO_AUTOFILL = { autoComplete: 'off', autoCorrect: false } as const;
const INTRO = 'This agent has no server. Claude Code or any MCP client uses its connectors through mcp.metro.box with an access key, and its models through the Gateway. You can change its name later.';

const close = (): void => {
  go({ kind: 'servers' });
};

const seedOf = (name: string): string => (name.trim() === '' ? 'new agent' : name.trim());

function NewAgentFrame({ children }: { children: ReactNode }): ReactNode {
  return (
    <FocusFrame title="New agent" onClose={close}>
      {children}
    </FocusFrame>
  );
}

function AvatarRow({ name, avatar, picker }: { name: string; avatar: string | null; picker: ReturnType<typeof useImagePicker> }): ReactNode {
  return (
    <>
      <Row align="center" gap={16} wrap>
        <AgentAvatar seed={seedOf(name)} src={avatar} size={PREVIEW} />
        <Row gap={8}>
          <Button size="md" color="secondary" label={avatar === null ? 'Choose a picture' : 'Change the picture'} disabled={picker.busy} onPress={picker.pick} />
          {avatar === null ? null : <Button size="md" color="secondary" label="Remove" onPress={picker.remove} />}
        </Row>
      </Row>
      {picker.error === null ? null : <Text size="md" color="danger">{picker.error}</Text>}
    </>
  );
}

function CreateAgent(): ReactNode {
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<string | null>(null);
  const picker = useImagePicker((next) => { setAvatar(next); return Promise.resolve(); });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = name.trim() !== '';
  const create = (): void => {
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    addRemoteAgent(name.trim())
      .then(async (server) => {
        if (avatar !== null) await setServerAvatar(server.id, avatar).catch(logError('new agent: the picture did not upload'));
        await refreshServers(client);
        go({ kind: 'home', project: server.id });
      })
      .catch((err: unknown) => {
        setError(queryError(err, 'Metro could not create the agent.'));
        setBusy(false);
      });
  };
  return (
    <NewAgentFrame>
      <Column gap={8}>
        <Text accessibilityRole="header" size="2xl" fontWeight="semibold">Name your agent</Text>
        <Text size="md" color="secondary">{INTRO}</Text>
      </Column>
      <AvatarRow name={name} avatar={avatar} picker={picker} />
      <FormField label="Name" name="agent-name" value={name} placeholder="Rosa" autoFocus inputProps={NO_AUTOFILL} onChangeText={setName} onSubmit={create} />
      {error === null ? null : <Text size="md" color="danger">{error}</Text>}
      <Row gap={12} align="center">
        <Button size="lg" color="primary" label={`Create ${seedOf(name)}`} loading={busy} disabled={!ready || busy} onPress={create} />
      </Row>
    </NewAgentFrame>
  );
}

function AdminsOnly(): ReactNode {
  return (
    <NewAgentFrame>
      <StateBlock icon="robot" title="Only an admin adds agents" text={ADD_AGENT_ADMIN} action={{ label: 'Back to your agents', onPress: close }} />
    </NewAgentFrame>
  );
}

export function NewAgentPage(): ReactNode {
  useDocumentTitle('New agent');
  return mayAddAgent(activeAccount()?.role) ? <CreateAgent /> : <AdminsOnly />;
}
