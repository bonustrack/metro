import { type ReactNode } from 'react';
import { ProjectGate } from './ProjectGate.js';
import { SessionMenu } from './SessionMenu.js';
import { Transcript } from './Transcript.js';
import { OtherFolders } from './OtherFolders.js';
import { AgentDeepPage } from './agent/AgentDeepPage.js';
import { sessionTitle } from './chats/RecentConversations.js';
import { ErrorState } from './ui/ErrorState.js';
import { Group } from './ui/Group.js';
import { PageTitleSkeleton, type Crumb } from './ui/PageHeader.js';
import { Skeleton } from './ui/Skeleton.js';
import { StateBlock } from './ui/StateBlock.js';
import { Item, ItemSkeleton } from './ui/Item.js';
import { routeHash } from '@metro-labs/client/route';
import { type Selection } from '@metro-labs/client/selection';
import { queryError, useClaudeSessionsQuery } from '../lib/queries.js';
import { whenLabel } from '@metro-labs/client/api/when';
import { useDocumentTitle } from '../lib/title.js';
import { go } from '../lib/nav.js';

const LABEL = 'Conversations';
const TITLE_PENDING = { page: 280, crumb: 200 } as const;
const SESSIONS_PENDING = [
  { title: 232, subtitle: 47 },
  { title: 176, subtitle: 67 },
  { title: 208, subtitle: 47 },
  { title: 152, subtitle: 60 },
] as const;

function SessionList({ project, claudeProject }: { project: string; claudeProject: string }): ReactNode {
  const { data, error, refetch } = useClaudeSessionsQuery(claudeProject);
  if (data === undefined && error !== null) return <ErrorState title="Could not list the conversations" text={queryError(error, 'The agent did not answer.')} onRetry={refetch} />;
  if (data === undefined)
    return (
      <Group>
        <Skeleton>
          {SESSIONS_PENDING.map((row) => <ItemSkeleton key={row.title} title={row.title} subtitle={row.subtitle} chevron />)}
        </Skeleton>
      </Group>
    );
  if (data.length === 0) return <StateBlock icon="chat" title="No conversation yet" text="Conversations show here once someone writes to the agent." />;
  return (
    <Group>
      {data.map((s) => (
        <Item key={s.id} title={sessionTitle(s)} subtitle={s.lastAt === null ? undefined : whenLabel(s.lastAt)} href={routeHash({ kind: 'sessions', project, claudeProject, id: s.id })} />
      ))}
    </Group>
  );
}

function SessionView({ project, claudeProject, id }: { project: string; claudeProject: string; id: string }): ReactNode {
  const list: Selection = { kind: 'sessions', project, claudeProject, id: null };
  const { data, error } = useClaudeSessionsQuery(claudeProject);
  const found = data?.find((s) => s.id === id);
  const pending = data === undefined && error === null;
  const title = found === undefined ? 'Conversation' : sessionTitle(found);
  const current: Crumb = pending ? { label: title, pending: TITLE_PENDING.crumb } : { label: title };
  useDocumentTitle(title);
  const menu = (
    <SessionMenu
      claudeProject={claudeProject}
      id={id}
      title={title}
      onDeleted={() => {
        go(list);
      }}
    />
  );
  return (
    <AgentDeepPage project={project} tab="chats" trail={[{ label: LABEL, href: routeHash(list) }, current]} title={pending ? <PageTitleSkeleton width={TITLE_PENDING.page} /> : title} action={menu}>
      <Transcript project={claudeProject} id={id} />
    </AgentDeepPage>
  );
}

interface SessionsProps {
  project: string;
  claudeProject: string | null;
  id: string | null;
}

const NONE = 'No Claude Code session on this box yet.';

export function Sessions({ project, claudeProject, id }: SessionsProps): ReactNode {
  useDocumentTitle(LABEL);
  const list = (picked: string): ReactNode => (
    <>
      <SessionList project={project} claudeProject={picked} />
      <OtherFolders project={project} shown={picked} />
    </>
  );
  const gate = <ProjectGate title={LABEL} claudeProject={claudeProject} none={NONE}>{list}</ProjectGate>;
  if (id === null)
    return (
      <AgentDeepPage project={project} tab="chats" trail={[{ label: LABEL }]} title={LABEL}>
        {gate}
      </AgentDeepPage>
    );
  return (
    <ProjectGate title={LABEL} claudeProject={claudeProject} none={NONE}>
      {(picked) => <SessionView project={project} claudeProject={picked} id={id} />}
    </ProjectGate>
  );
}
