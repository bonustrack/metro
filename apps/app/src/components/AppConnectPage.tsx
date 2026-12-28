import { type ReactNode, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckBox } from '@stage-labs/kit/react-native/check-box';
import { Column } from '@stage-labs/kit/react-native/column';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { answerAppGrant, fetchAppGrant, type AppGrant, type AppGrantAnswer } from '@metro-labs/client/api/oauth-grants';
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
import { consentAnswer, consentScopes, consentWords, firstChoice, SELF, type ConsentWords } from '../lib/app-consent.js';
import { go } from '../lib/nav.js';
import { GATEWAY_NOT_SHARED_TEXT, GATEWAY_NOT_SHARED_TITLE } from '../lib/not-shared.js';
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

function ModelsGroup({ words }: { words: ConsentWords }): ReactNode {
  return (
    <Group label="Access" note={words.access}>
      <Item title="AI models" subtitle="Your organization's models and their usage" chevron={false} />
    </Group>
  );
}

function ConsentFrame({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={24}>{children}</Column>;
}

type Decision = 'allow' | 'deny';

interface Answering {
  busy: Decision | null;
  error: string | null;
  back: string | null;
  send: (sent: AppGrantAnswer | null) => void;
}

function useAnswer(grant: AppGrant): Answering {
  const [busy, setBusy] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [back, setBack] = useState<string | null>(null);
  const send = (sent: AppGrantAnswer | null): void => {
    if (sent === null) return;
    setBusy(sent.decision);
    setError(null);
    answerAppGrant(grant.id, sent)
      .then((redirect) => {
        if (grant.gateway) setBack(redirect);
        goExternal(redirect);
      })
      .catch((err: unknown) => {
        setError(queryError(err, 'Metro did not answer. Try again.'));
        setBusy(null);
      });
  };
  return { busy, error, back, send };
}

function BackToApp({ client, redirect }: { client: string; redirect: string }): ReactNode {
  return (
    <FocusFrame title={TITLE} onClose={close}>
      <StateBlock icon="plug" title={`Back to ${client}`} text="Your browser takes you back to the app. If it does not, use this button."
        action={{ label: `Open ${client}`, primary: true, onPress: () => { goExternal(redirect); } }} />
    </FocusFrame>
  );
}

function GatewayRefusal({ grant }: { grant: AppGrant }): ReactNode {
  const { busy, error, back, send } = useAnswer(grant);
  if (back !== null) return <BackToApp client={grant.client} redirect={back} />;
  return (
    <FocusFrame title={TITLE} onClose={close}>
      <StateBlock icon="processor" title={GATEWAY_NOT_SHARED_TITLE} text={error ?? `${grant.client} needs it to use AI models. ${GATEWAY_NOT_SHARED_TEXT} Then start again from the app.`}
        action={{ label: `Back to ${grant.client}`, busy: busy !== null, onPress: () => { send({ decision: 'deny' }); } }} />
    </FocusFrame>
  );
}

interface ConsentProps {
  grant: AppGrant;
  servers: Server[];
  self: boolean;
}

function WhoGroup({ words, servers, self, chosen, onChoose }: Omit<ConsentProps, 'grant'> & { words: ConsentWords; chosen: string | null; onChoose: (id: string) => void }): ReactNode {
  return (
    <Group label={words.choice} note={words.note}>
      {self ? <SelfChoice chosen={chosen === SELF} onChoose={() => { onChoose(SELF); }} /> : null}
      {servers.map((server) => (
        <AgentChoice key={server.id} server={server} chosen={chosen === server.id} onChoose={() => { onChoose(server.id); }} />
      ))}
    </Group>
  );
}

function ConsentForm({ grant, servers, self }: ConsentProps): ReactNode {
  const [chosen, setChosen] = useState<string | null>(firstChoice(self, servers));
  const [memory, setMemory] = useState(false);
  const { busy, error, back, send } = useAnswer(grant);
  if (back !== null) return <BackToApp client={grant.client} redirect={back} />;
  const words = consentWords({ client: grant.client, gateway: grant.gateway, organization: activeAccount()?.organizationName ?? 'your organization', returnTo: grant.returnTo, self, agents: servers.length > 0, chosen });
  const answer = (decision: Decision): void => {
    send(consentAnswer(decision, chosen, consentScopes(grant.gateway, memory)));
  };
  return (
    <FocusFrame title={TITLE} onClose={close}>
      <ConsentFrame>
        <FocusIntro title={words.title} text={words.text} />
        <WhoGroup words={words} servers={servers} self={self} chosen={chosen} onChoose={setChosen} />
        {grant.gateway ? <ModelsGroup words={words} /> : <AccessGroup words={words} toggle={<CheckBox displayStyle="switch" name="Memory" value={memory} disabled={busy !== null} onChange={() => { setMemory(!memory); }} />} />}
        <Actions
          error={error}
          note={words.caution}
          cancel={{ label: busy === 'deny' ? 'Declining…' : DECLINE, onPress: () => { answer('deny'); }, disabled: busy !== null }}
          main={{ label: busy === 'allow' ? 'Connecting…' : words.allow, busy: busy === 'allow', disabled: chosen === null || busy !== null, onPress: () => { answer('allow'); } }}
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
  const admin = activeAccount()?.role === 'admin';
  if (request.data.gateway && !admin && access.data?.gateway !== true) return <GatewayRefusal grant={request.data} />;
  return <Choices grant={request.data} admin={admin} self={access.data !== null} />;
}
