import { type ReactNode } from 'react';
import { agentSeed, type Server } from '@metro-labs/client/api/servers';
import { latestParts } from '@metro-labs/client/api/latest-usage';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { ErrorState } from '../ui/ErrorState.js';
import { RoundButton } from '../ui/RoundButton.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { Spinner } from '../Spinner.js';
import { AvatarDot } from '../ui/AvatarDot.js';
import { CountPill } from '../ui/CountPill.js';
import { Groups, Rows } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { TabRoot } from '../shell/TabRoot.js';
import { NoAgents } from './AgentsIdle.js';
import { shortVersion, technicalLine } from '../../lib/agent-line.js';
import { useAgentRows, type AgentRow } from '../../lib/agent-rows.js';
import { queryError, useLatestUsageQuery, useServersQuery } from '../../lib/queries.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { useListKeys } from '../../lib/list-keys.js';
import { useIsNarrow } from '../../lib/media.js';
import { openJump } from '../../lib/jump-store.js';
import { useDocumentTitle } from '../../lib/title.js';
import { go } from '../../lib/nav.js';
import { mayAddAgent } from '../../lib/launch-steps.js';
import { activeAccount } from '@metro-labs/client/auth/account';

function useDetail(row: AgentRow): string | undefined {
  const technical = useTechnicalDetails();
  const usage = useLatestUsageQuery().data?.[row.server.id];
  if (!technical) return undefined;
  if (row.server.kind === 'remote') return technicalLine([row.server.id]);
  const version = row.status?.version;
  return technicalLine([row.server.host, version === null || version === undefined ? null : shortVersion(version), ...latestParts(usage)]);
}

const REMOTE_MARK = 'plug';

function AgentRowView({ row, selected }: { row: AgentRow; selected: boolean }): ReactNode {
  const detail = useDetail(row);
  const { server, line } = row;
  const trailing = row.waiting > 0 ? <CountPill count={row.waiting} /> : line.busy ? <Spinner /> : undefined;
  return (
    <Item title={row.name} subtitle={line.text} subtitleTone={line.tone} subtitlePending={line.pending} detail={detail} href={routeHash({ kind: 'home', project: server.id })} trailing={trailing} chevron={false} selected={selected}
      leading={<AvatarDot dot={line.dot} mark={server.kind === 'remote' ? REMOTE_MARK : undefined}><AgentAvatar seed={agentSeed(server)} src={server.avatar} size={AVATAR_SIZE.list} /></AvatarDot>} />
  );
}

function AgentRows({ servers }: { servers: Server[] }): ReactNode {
  const rows = useAgentRows(servers);
  const narrow = useIsNarrow();
  const cursor = useListKeys(rows.length, -1, (at) => {
    const row = rows[at];
    if (row !== undefined) go({ kind: 'home', project: row.server.id });
  }, !narrow, rows.map((row) => row.server.id).join(' '));
  return <Rows>{rows.map((row, at) => <AgentRowView key={row.server.id} row={row} selected={at === cursor} />)}</Rows>;
}

function Body(): ReactNode {
  const { data, error, isPending, refetch } = useServersQuery();
  if (isPending) return <RowsSkeleton rows={4} trailing={false} />;
  if (error !== null) return <ErrorState title="Could not list your agents" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (data.length === 0) return <NoAgents />;
  return (
    <Groups>
      <AgentRows servers={data} />
    </Groups>
  );
}

function NewAgent(): ReactNode {
  if (!mayAddAgent(activeAccount()?.role)) return null;
  return <RoundButton label="New agent" icon="plus" onPress={() => { go({ kind: 'launch' }); }} />;
}

export function AgentList(): ReactNode {
  const narrow = useIsNarrow();
  useDocumentTitle('Agents');
  return (
    <TabRoot title="Agents" action={<>{narrow ? <RoundButton label="Jump" icon="search" onPress={openJump} /> : null}<NewAgent /></>}>
      <Body />
    </TabRoot>
  );
}
