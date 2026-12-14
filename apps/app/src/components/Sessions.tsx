import { type ReactNode } from 'react';
import { Text } from '@stage-labs/kit/react-native/text';
import { SessionMenu } from './SessionMenu.js';
import { TranscriptSkeleton } from './Transcript.js';
import { MetroTranscript } from './MetroTranscript.js';
import { AgentDeepPage } from './agent/AgentDeepPage.js';
import { sessionTitle } from './chats/RecentConversations.js';
import { ErrorState } from './ui/ErrorState.js';
import { Group } from './ui/Group.js';
import { PageTitleSkeleton, type Crumb } from './ui/PageHeader.js';
import { Skeleton } from './ui/Skeleton.js';
import { StateBlock } from './ui/StateBlock.js';
import { Item, ItemSkeleton } from './ui/Item.js';
import { routeHash } from '@metro-labs/client/route';
import { queryError } from '../lib/queries.js';
import { ADMINS_ONLY, NOT_SAVED, sessionTarget, unreadable, useSessionList, type SessionList, type SessionSource } from '../lib/session-source.js';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { whenLabel } from '@metro-labs/client/api/when';
import { useDocumentTitle } from '../lib/title.js';
import { go } from '../lib/nav.js';

const LABEL = 'Conversations';
const NO_ANSWER = 'Metro did not answer.';
const TITLE_PENDING = { page: 280, crumb: 200 } as const;
const SESSIONS_PENDING = [
  { title: 232, subtitle: 47 },
  { title: 176, subtitle: 67 },
  { title: 208, subtitle: 47 },
  { title: 152, subtitle: 60 },
] as const;

function Unreadable({ source }: { source: SessionSource }): ReactNode {
  if (source === 'admins') return <StateBlock icon="lock" title="Admins only" text={ADMINS_ONLY} />;
  if (source === 'off') return <Text size="md" color="secondary">{NOT_SAVED}</Text>;
  return null;
}

function ListSkeleton(): ReactNode {
  return (
    <Group>
      <Skeleton>
        {SESSIONS_PENDING.map((row) => <ItemSkeleton key={row.title} title={row.title} subtitle={row.subtitle} chevron />)}
      </Skeleton>
    </Group>
  );
}

function SessionList({ project }: { project: string }): ReactNode {
  const { source, data, error, refetch } = useSessionList();
  if (unreadable(source)) return <Unreadable source={source} />;
  if (data === undefined && error !== null) return <ErrorState title="Could not list the conversations" text={queryError(error, NO_ANSWER)} onRetry={refetch} />;
  if (data === undefined) return <ListSkeleton />;
  if (data.length === 0) return <StateBlock icon="chat" title="No conversation yet" text="Conversations show here once someone writes to the agent." />;
  return (
    <Group>
      {data.map((s) => (
        <Item key={s.id} title={sessionTitle(s)} subtitle={s.lastAt === null ? undefined : whenLabel(s.lastAt)} href={routeHash(sessionTarget(project, s.id))} />
      ))}
    </Group>
  );
}

function TranscriptOf({ list, agent, id }: { list: SessionList; agent: string | null; id: string }): ReactNode {
  if (unreadable(list.source)) return <Unreadable source={list.source} />;
  if (list.source === 'metro' && agent !== null) return <MetroTranscript agent={agent} id={id} />;
  if (list.source === 'failed') return <ErrorState title="Could not read the conversation" text={queryError(list.error, NO_ANSWER)} onRetry={list.refetch} />;
  return <TranscriptSkeleton />;
}

function SessionView({ project, id }: { project: string; id: string }): ReactNode {
  const listTarget = sessionTarget(project, null);
  const list = useSessionList();
  const agent = currentServer()?.id ?? null;
  const found = list.data?.find((s) => s.id === id);
  const pending = list.source === 'pending';
  const title = found === undefined ? 'Conversation' : sessionTitle(found);
  const current: Crumb = pending ? { label: title, pending: TITLE_PENDING.crumb } : { label: title };
  useDocumentTitle(title);
  const menu =
    agent === null || unreadable(list.source) ? undefined : (
      <SessionMenu
        agent={agent}
        id={id}
        title={title}
        onDeleted={() => {
          go(listTarget);
        }}
      />
    );
  return (
    <AgentDeepPage project={project} tab="chats" trail={[{ label: LABEL, href: routeHash(listTarget) }, current]} title={pending ? <PageTitleSkeleton width={TITLE_PENDING.page} /> : title} action={menu}>
      <TranscriptOf list={list} agent={agent} id={id} />
    </AgentDeepPage>
  );
}

interface SessionsProps {
  project: string;
  id: string | null;
}

export function Sessions({ project, id }: SessionsProps): ReactNode {
  useDocumentTitle(LABEL);
  if (id !== null) return <SessionView project={project} id={id} />;
  return (
    <AgentDeepPage project={project} tab="chats" trail={[{ label: LABEL }]} title={LABEL}>
      <SessionList project={project} />
    </AgentDeepPage>
  );
}
