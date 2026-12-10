import { type ReactNode, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckBox } from '@stage-labs/kit/react-native/check-box';
import { Column } from '@stage-labs/kit/react-native/column';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { answerAppGrant, fetchAppGrant, type AppGrant } from '@metro-labs/client/api/oauth-grants';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { AgentAvatar } from './AgentAvatar.js';
import { Icon } from './Icon.js';
import { Actions } from './ui/Actions.js';
import { ErrorState } from './ui/ErrorState.js';
import { FocusFrame, FocusIntro, FocusIntroSkeleton } from './ui/FocusFrame.js';
import { Group, GroupSkeleton } from './ui/Group.js';
import { Item, ItemSkeleton } from './ui/Item.js';
import { Skeleton, SkeletonBlock, SkeletonText } from './ui/Skeleton.js';
import { StateBlock } from './ui/StateBlock.js';
import { AVATAR_SIZE, ICON_SIZE } from './ui/sizes.js';
import { useOwnAccessQuery } from '../lib/access-queries.js';
import { consentAnswer, consentWords, firstChoice, SELF, type ConsentWords } from '../lib/app-consent.js';
import { go } from '../lib/nav.js';
import { goExternal } from '../lib/open.js';
import { queryError, useServersQuery } from '../lib/queries.js';

const TITLE = 'Connect an app';
const DECLINE = 'Decline';
const CONNECT = 'Connect';
const SWITCH = { width: 44, height: 26 } as const;
const INTRO_PENDING = { title: 300, text: 600 } as const;
const CHOICE_PENDING = { label: 48, note: 420 } as const;
const CHOICES_PENDING: readonly { title: number; subtitle?: number }[] = [{ title: 64, subtitle: 152 }, { title: 52 }, { title: 84 }];
const ACCESS_NOTE_PENDING = [610, 66] as const;

const close = (): void => {
  go({ kind: 'servers' });
};

const ignore = (): void => undefined;

function Chosen({ chosen }: { chosen: boolean }): ReactNode {
  const palette = useKitPalette();
  return chosen ? <Icon name="check" size={ICON_SIZE.md} color={palette.link} /> : null;
}

function SelfChoice({ chosen, onChoose }: { chosen: boolean; onChoose: () => void }): ReactNode {
  const user = activeAccount()?.user;
  return (
    <Item title="Yourself" subtitle="What is shared with you" leading={<AgentAvatar seed={user?.id ?? 'account'} src={user?.picture ?? null} size={AVATAR_SIZE.row} />}
      trailing={<Chosen chosen={chosen} />} chevron={false} onPress={onChoose} label="Use your own access" />
  );
}

function AgentChoice({ server, chosen, onChoose }: { server: Server; chosen: boolean; onChoose: () => void }): ReactNode {
  return (
    <Item
      title={serverLabel(server)}
      subtitle={server.kind === 'remote' ? 'No server' : undefined}
      leading={<AgentAvatar seed={server.id} src={server.avatar} size={AVATAR_SIZE.row} />}
      trailing={<Chosen chosen={chosen} />}
      chevron={false}
      onPress={onChoose}
      label={`Use ${serverLabel(server)}`}
    />
  );
}

function AvatarSkeleton(): ReactNode {
  return <SkeletonBlock width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={AVATAR_SIZE.row / 2} />;
}

function AccessGroup({ words, toggle }: { words: ConsentWords | null; toggle: ReactNode }): ReactNode {
  return (
    <Group label="Access" note={words === null ? <SkeletonText size="xs" width={ACCESS_NOTE_PENDING} /> : words.access}>
      <Item title="Connectors" subtitle={words?.connectors} subtitlePending={words === null} value="Always" chevron={false} />
      <Item title="Memory" subtitle={words?.memory} subtitlePending={words === null} chevron={false} trailing={toggle} />
    </Group>
  );
}

function ConsentFrame({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={24}>{children}</Column>;
}

function ConsentForm({ grant, servers, self }: { grant: AppGrant; servers: Server[]; self: boolean }): ReactNode {
  const [chosen, setChosen] = useState<string | null>(firstChoice(self, servers));
  const [memory, setMemory] = useState(false);
  const [busy, setBusy] = useState<'allow' | 'deny' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const words = consentWords({ client: grant.client, organization: activeAccount()?.organizationName ?? 'your organization', returnTo: grant.returnTo, self, agents: servers.length > 0, chosen });
  const answer = (decision: 'allow' | 'deny'): void => {
    const sent = consentAnswer(decision, chosen, memory);
    if (sent === null) return;
    setBusy(decision);
    setError(null);
    answerAppGrant(grant.id, sent)
      .then(goExternal)
      .catch((err: unknown) => {
        setError(queryError(err, 'Metro did not answer. Try again.'));
        setBusy(null);
      });
  };
  return (
    <FocusFrame title={TITLE} onClose={close}>
      <ConsentFrame>
        <FocusIntro title={words.title} text={words.text} />
        <Group label={words.choice} note={words.note}>
          {self ? <SelfChoice chosen={chosen === SELF} onChoose={() => { setChosen(SELF); }} /> : null}
          {servers.map((server) => (
            <AgentChoice key={server.id} server={server} chosen={chosen === server.id} onChoose={() => { setChosen(server.id); }} />
          ))}
        </Group>
        <AccessGroup words={words} toggle={<CheckBox displayStyle="switch" name="Memory" value={memory} disabled={busy !== null} onChange={() => { setMemory(!memory); }} />} />
        <Actions
          error={error}
          cancel={{ label: busy === 'deny' ? 'Declining…' : DECLINE, onPress: () => { answer('deny'); }, disabled: busy !== null }}
          main={{ label: busy === 'allow' ? 'Connecting…' : CONNECT, busy: busy === 'allow', disabled: chosen === null || busy !== null, onPress: () => { answer('allow'); } }}
        />
      </ConsentFrame>
    </FocusFrame>
  );
}

function ConsentSkeleton(): ReactNode {
  const choices = activeAccount()?.role === 'admin' ? CHOICES_PENDING : CHOICES_PENDING.slice(0, 1);
  return (
    <Skeleton>
      <ConsentFrame>
        <FocusIntroSkeleton title={INTRO_PENDING.title} text={INTRO_PENDING.text} />
        <GroupSkeleton label={CHOICE_PENDING.label} note={<SkeletonText size="xs" width={CHOICE_PENDING.note} />}>
          {choices.map((row) => <ItemSkeleton key={row.title} title={row.title} subtitle={row.subtitle} leading={<AvatarSkeleton />} />)}
        </GroupSkeleton>
        <AccessGroup words={null} toggle={<SkeletonBlock width={SWITCH.width} height={SWITCH.height} radius={SWITCH.height / 2} />} />
        <Actions cancel={{ label: DECLINE, onPress: ignore, disabled: true }} main={{ label: CONNECT, disabled: true, onPress: ignore }} />
      </ConsentFrame>
    </Skeleton>
  );
}

function Refusal({ title, text }: { title: string; text: string }): ReactNode {
  return (
    <FocusFrame title={TITLE} onClose={close}>
      <StateBlock icon="plug" title={title} text={text} action={{ label: 'Back to Metro', onPress: close }} />
    </FocusFrame>
  );
}

function Failure({ title, error, retry }: { title: string; error: unknown; retry: () => unknown }): ReactNode {
  return (
    <FocusFrame title={TITLE} onClose={close}>
      <ErrorState title={title} text={queryError(error, 'Metro did not answer.')} onRetry={retry} />
    </FocusFrame>
  );
}

function Waiting(): ReactNode {
  return (
    <FocusFrame title={TITLE} onClose={close}>
      <ConsentSkeleton />
    </FocusFrame>
  );
}

function Choices({ grant, admin, self }: { grant: AppGrant; admin: boolean; self: boolean }): ReactNode {
  const servers = useServersQuery();
  if (!admin) return self ? <ConsentForm grant={grant} servers={[]} self /> : <Refusal title="Only an admin can connect an app" text="Ask an admin of your organization to sign in from the app, or to make an access key on the agent's page." />;
  if (servers.error !== null) return <Failure title="Could not read the agents" error={servers.error} retry={servers.refetch} />;
  if (servers.data === undefined) return <Waiting />;
  if (servers.data.length === 0 && !self) return <Refusal title="No agent yet" text="Add an agent first, then connect the app again." />;
  return <ConsentForm grant={grant} servers={servers.data} self={self} />;
}

export function AppConnectPage({ grant }: { grant: string }): ReactNode {
  const request = useQuery({ queryKey: ['app-grant', grant], queryFn: () => fetchAppGrant(grant), retry: false, staleTime: Infinity });
  const access = useOwnAccessQuery();
  if (request.error !== null) return <Refusal title="This sign-in is no longer open" text={queryError(request.error, 'Start again from the app.')} />;
  if (access.error !== null) return <Failure title="Could not read your access" error={access.error} retry={access.refetch} />;
  if (request.data === undefined || access.data === undefined) return <Waiting />;
  return <Choices grant={request.data} admin={activeAccount()?.role === 'admin'} self={access.data !== null} />;
}
