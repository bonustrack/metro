import { type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { CheckBox } from '@stage-labs/kit/react-native/check-box';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { activeAccount } from '@metro-labs/client/auth/account';
import { fetchGrants, setMemberItem, type ItemAccess } from '@metro-labs/client/api/grants';
import type { Member } from '@metro-labs/client/api/organization';
import type { OrgRole } from '@metro-labs/client/api/roles';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import { AgentFace, AgentFaceSkeleton } from '../connectors/AgentFace.js';
import { RouteLink } from '../RouteLink.js';
import { useSectionCrumbs } from '../shell/section-crumbs.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { PageHeader } from '../ui/PageHeader.js';
import { Skeleton, SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { FaceSkeleton, MemberFace } from './SubjectFace.js';
import { useIsNarrow } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { byLabel, inTableOrder, memberLabel, memberReaches } from '../../lib/people.js';
import { keepGrants, useEveryGrantsQuery, useRolesQuery } from '../../lib/people-queries.js';
import { queryError, useOrganizationQuery, useServersQuery } from '../../lib/queries.js';
import { SHRINK } from '../../lib/style.js';
import { useDocumentTitle } from '../../lib/title.js';
import { useSwitches, type Switches } from '../../lib/use-switches.js';

export const ACCESS_TABLE_TITLE = 'Who can use which agent';
const NOTE = 'Admins can always use every agent. Tap a box to change it, a name to see the details.';
const HEAD = 76;
const ROW = 52;
const CELL = 88;
const BOX = 24;
const NAMES = { wide: 240, narrow: 136 } as const;
const PENDING = [{ name: 92 }, { name: 64 }, { name: 80 }, { name: 72 }] as const;
const PENDING_AGENTS = [48, 40, 52] as const;

const styles = StyleSheet.create({
  table: { flexDirection: 'row' },
  scroll: { flex: 1 },
  head: { height: HEAD, borderBottomWidth: 1 },
  row: { height: ROW, borderBottomWidth: 1, flexDirection: 'row', alignItems: 'center' },
  name: { flex: 1, minWidth: 0, height: ROW, flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 12 },
  agents: { flexDirection: 'row' },
  agent: { width: CELL, height: HEAD, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 6 },
  cell: { width: CELL, alignItems: 'center', justifyContent: 'center' },
});

const BACK = { label: 'Back to Organization', onPress: (): void => { go({ kind: 'organization' }); } };

function Frame({ names, heads, rows }: { names: ReactNode[]; heads: ReactNode; rows: ReactNode[] }): ReactNode {
  const { border } = useKitPalette();
  const line = { borderBottomColor: border };
  const width = { width: useIsNarrow() ? NAMES.narrow : NAMES.wide };
  return (
    <View style={styles.table}>
      <View style={width}>
        <View style={[styles.head, line]} />
        {names.map((name, at) => <View key={at} style={[styles.row, line]}>{name}</View>)}
      </View>
      <ScrollView horizontal style={styles.scroll} accessibilityLabel="Agents">
        <View>
          <View style={[styles.head, styles.agents, line]}>{heads}</View>
          {rows.map((row, at) => <View key={at} style={[styles.row, line]}>{row}</View>)}
        </View>
      </ScrollView>
    </View>
  );
}

function TableSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Frame names={PENDING.map(({ name }) => <View key={name} style={styles.name}><FaceSkeleton /><SkeletonText size="md" width={name} /></View>)}
        heads={PENDING_AGENTS.map((width) => <View key={width} style={styles.agent}><AgentFaceSkeleton /><SkeletonText size="xs" width={width} /></View>)}
        rows={PENDING.map(() => PENDING_AGENTS.map((width) => <View key={width} style={styles.cell}><SkeletonBlock width={BOX} height={BOX} radius={6} /></View>))} />
    </Skeleton>
  );
}

interface Column {
  server: Server;
  access: ItemAccess;
}

const MemberName = ({ member }: { member: Member }): ReactNode => (
  <RouteLink to={routeHash({ kind: 'org-member', id: member.membershipId })} label={memberLabel(member)} style={styles.name}>
    <MemberFace member={member} />
    <Text size="md" numberOfLines={1} style={SHRINK}>{memberLabel(member)}</Text>
  </RouteLink>
);

const AgentHead = ({ server }: { server: Server }): ReactNode => (
  <RouteLink to={routeHash({ kind: 'agent-access', project: server.id })} label={`Access to ${serverLabel(server)}`} style={styles.agent}>
    <AgentFace server={server} dot={null} />
    <Text size="xs" color="secondary" numberOfLines={1}>{serverLabel(server)}</Text>
  </RouteLink>
);

function AccessCell({ member, column, roles, switches }: { member: Member; column: Column; roles: readonly OrgRole[]; switches: Switches }): ReactNode {
  const client = useQueryClient();
  const { server, access } = column;
  const key = `${member.membershipId}/${server.id}`;
  const wanted = switches.pending[key];
  const label = `${serverLabel(server)} for ${memberLabel(member)}`;
  const turn = (on: boolean): void => {
    const item = { kind: 'agent', id: server.id } as const;
    switches.turn(key, on, async () => {
      await setMemberItem(member.membershipId, item, on);
      const next = await fetchGrants(item);
      if (next !== null) keepGrants(client, item, next);
    }, `Could not turn ${label} ${on ? 'on' : 'off'}.`);
  };
  return (
    <View style={styles.cell}>
      <CheckBox size={BOX} name={label} value={wanted ?? memberReaches(access, roles, member)} disabled={member.role === 'admin' || wanted !== undefined} onChange={turn} />
    </View>
  );
}

function Table({ members, roles, columns }: { members: readonly Member[]; roles: readonly OrgRole[]; columns: readonly Column[] }): ReactNode {
  const switches = useSwitches();
  const sorted = inTableOrder(members);
  return (
    <Group note={NOTE} error={switches.error?.text ?? null} wide>
      <Frame names={sorted.map((member) => <MemberName key={member.membershipId} member={member} />)}
        heads={columns.map(({ server }) => <AgentHead key={server.id} server={server} />)}
        rows={sorted.map((member) => columns.map((column) => <AccessCell key={column.server.id} member={member} column={column} roles={roles} switches={switches} />))} />
    </Group>
  );
}

function Loaded({ servers }: { servers: readonly Server[] }): ReactNode {
  const organization = useOrganizationQuery();
  const roles = useRolesQuery();
  const sorted = [...servers].sort((a, b) => byLabel(serverLabel(a), serverLabel(b)));
  const grants = useEveryGrantsQuery(sorted.map((server) => ({ kind: 'agent', id: server.id })));
  const failed = [organization, roles, ...grants].find((query) => query.data === undefined && query.error !== null);
  if (failed !== undefined) return <ErrorState title="Could not load who can use which agent" text={queryError(failed.error, 'Metro did not answer.')} onRetry={() => failed.refetch()} />;
  if (organization.data === undefined || roles.data === undefined || grants.some((query) => query.data === undefined)) return <TableSkeleton />;
  const columns = sorted.flatMap((server, at) => { const access = grants[at]?.data; return access === undefined || access === null ? [] : [{ server, access }]; });
  return <Table members={organization.data.members} roles={roles.data ?? []} columns={columns} />;
}

function Body(): ReactNode {
  const servers = useServersQuery();
  if (servers.data === undefined) return servers.error === null ? <TableSkeleton /> : <ErrorState title="Could not load the agents" text={queryError(servers.error, 'Metro did not answer.')} onRetry={() => servers.refetch()} />;
  if (servers.data.length === 0) return <StateBlock icon="users" title="No agents yet" text="Who can use each agent shows here once there is one." action={BACK} />;
  return <Loaded servers={servers.data} />;
}

export function AccessTable(): ReactNode {
  const scope = useConnectorScope();
  const crumbs = useSectionCrumbs('organization', ACCESS_TABLE_TITLE);
  useDocumentTitle(ACCESS_TABLE_TITLE);
  if (activeAccount()?.role !== 'admin') return <StateBlock icon="users" title="Access is set by admins" text="Only an admin of the organization sees who can use each agent." action={BACK} />;
  return (
    <Groups>
      <PageHeader crumbs={crumbs} title={ACCESS_TABLE_TITLE} />
      <Body key={String(scope)} />
    </Groups>
  );
}
