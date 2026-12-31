import { type ReactNode } from 'react';
import type { Server } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import { AgentFace, AgentFaceSkeleton } from '../connectors/AgentFace.js';
import { ErrorState } from '../ui/ErrorState.js';
import { RoundButton } from '../ui/RoundButton.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { Spinner } from '../Spinner.js';
import { CountPill } from '../ui/CountPill.js';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { TabRoot } from '../shell/TabRoot.js';
import { MemberContacts } from '../Members.js';
import { NoAgents } from './AgentsIdle.js';
import { useAgentRows, type AgentRow } from '../../lib/agent-rows.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { useListKeys } from '../../lib/list-keys.js';
import { useIsNarrow } from '../../lib/media.js';
import { openJump } from '../../lib/jump-store.js';
import { useDocumentTitle } from '../../lib/title.js';
import { go } from '../../lib/nav.js';
import { mayAddAgent } from '../../lib/new-agent.js';
import { activeAccount } from '@metro-labs/client/auth/account';

const PENDING = { title: 80, subtitle: 140 } as const;

const checking = (row: AgentRow): boolean => row.server.kind !== 'remote' && row.status === undefined;

function AgentRowView({ row, selected }: { row: AgentRow; selected: boolean }): ReactNode {
  const { server, line } = row;
  const trailing = row.waiting > 0 ? <CountPill count={row.waiting} /> : line.busy ? <Spinner /> : undefined;
  return (
    <Item title={row.name} subtitle={line.text} subtitleTone={line.tone} subtitlePending={line.pending === true || checking(row)} href={routeHash({ kind: 'home', project: server.id })} trailing={trailing} chevron={false} selected={selected}
      leading={<AgentFace server={server} dot={line.dot} size={AVATAR_SIZE.list} />} />
  );
}

function AgentRows({ servers }: { servers: Server[] }): ReactNode {
  const rows = useAgentRows(servers);
  const narrow = useIsNarrow();
  const cursor = useListKeys(rows.length, -1, (at) => {
    const row = rows[at];
    if (row !== undefined) go({ kind: 'home', project: row.server.id });
  }, !narrow, rows.map((row) => row.server.id).join(' '));
  return rows.map((row, at) => <AgentRowView key={row.server.id} row={row} selected={at === cursor} />);
}

function Agents(): ReactNode {
  const { data, error, isPending, refetch } = useServersQuery();
  if (isPending) return <RowsSkeleton rows={4} title={PENDING.title} subtitle={PENDING.subtitle} leading={<AgentFaceSkeleton size={AVATAR_SIZE.list} />} />;
  if (error !== null) return <ErrorState title="Could not list your agents" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (data.length === 0) return <NoAgents />;
  return <AgentRows servers={data} />;
}

function NewAgent(): ReactNode {
  if (!mayAddAgent(activeAccount()?.role)) return null;
  return <RoundButton label="New agent" icon="plus" onPress={() => { go({ kind: 'launch' }); }} />;
}

export function AgentList(): ReactNode {
  const narrow = useIsNarrow();
  useDocumentTitle('Contacts');
  return (
    <TabRoot title="Contacts" action={<>{narrow ? <RoundButton label="Jump" icon="search" onPress={openJump} /> : null}<NewAgent /></>}>
      <Groups>
        <Group label="Agents">
          <Agents />
        </Group>
        <MemberContacts />
      </Groups>
    </TabRoot>
  );
}
