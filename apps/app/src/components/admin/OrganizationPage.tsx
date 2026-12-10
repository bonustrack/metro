import { type ReactNode } from 'react';
import { Button } from '@stage-labs/kit/react-native/button';
import { namedSegment } from '@metro-labs/client/auth/org-segment';
import { AgentAvatar } from '../AgentAvatar.js';
import { AvatarDot } from '../ui/AvatarDot.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { markRadius } from '../ui/OrgMark.js';
import { PageHeader, PageTitleSkeleton } from '../ui/PageHeader.js';
import { Skeleton, SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { seenWords } from './AgentRows.js';
import { addressOf, agentsLine } from './AdminOrganizations.js';
import { ORGANIZATIONS_CRUMB, detailCrumbs } from './crumbs.js';
import { DeleteOrganization, DeleteOrganizationSkeleton } from './DeleteOrganization.js';
import { OrganizationMark } from './Marks.js';
import { useAdminOrganizationRows } from './organization-rows.js';
import { STATE_WORD, type AdminAgent } from '../../lib/admin-agents.js';
import { roleWord, type AdminOrganization } from '../../lib/admin-people.js';
import { agoWords, sortRows } from '../../lib/admin-table.js';
import { shortVersion } from '../../lib/agent-line.js';
import { goHash } from '../../lib/nav.js';
import { queryError } from '../../lib/queries.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { useDocumentTitle } from '../../lib/title.js';
import { useNow } from '../../lib/use-now.js';

const NAME_PENDING = 130;
const NAME_CRUMB_PENDING = 86;
const SUBTITLE_PENDING = 308;
const AGENTS_PENDING = 137;
const ROLE_PENDING = 42;
const AGENT_ROWS_PENDING = [
  { title: 34, subtitle: 114, value: 28 },
  { title: 44, subtitle: 120, value: 68 },
] as const;

const PENDING_CRUMBS = detailCrumbs(ORGANIZATIONS_CRUMB, 'Organization').map((crumb) => (crumb.href === undefined ? { ...crumb, pending: NAME_CRUMB_PENDING } : crumb));

const homeOf = (row: AdminOrganization): string => `#/${namedSegment(row.id, row.slug)}`;

function agentLine(agent: AdminAgent): string {
  const state = STATE_WORD[agent.state];
  return agent.version === null ? state : `${state} · ${shortVersion(agent.version)}`;
}

function AgentItem({ agent, now }: { agent: AdminAgent; now: number }): ReactNode {
  const dot = agent.state === 'online' ? 'success' : agent.state === 'offline' ? 'danger' : null;
  return (
    <Item title={agent.name} subtitle={agentLine(agent)} subtitleTone={agent.state === 'offline' ? 'danger' : 'secondary'} value={agent.member ? seenWords(agent, now) : undefined} valueTone="secondary"
      leading={<AvatarDot dot={dot}><AgentAvatar seed={agent.host ?? agent.id} src={agent.avatar} size={AVATAR_SIZE.row} /></AvatarDot>} href={agent.href ?? undefined} />
  );
}

function AgentsGroup({ row, agents, now }: { row: AdminOrganization; agents: AdminAgent[]; now: number }): ReactNode {
  const own = sortRows(agents.filter((agent) => agent.organizationId === row.id), { key: 'name', dir: 'asc' }, (agent) => agent.name, (agent) => agent.key);
  const note = row.member ? undefined : `You are not a member of ${row.name}, so its agents are listed without their status.`;
  return (
    <Group label={`Agents (${String(own.length)})`} note={own.length === 0 ? `${row.name} has no agent yet.` : note}>
      {own.map((agent) => <AgentItem key={agent.key} agent={agent} now={now} />)}
    </Group>
  );
}

function PeopleGroup({ row }: { row: AdminOrganization }): ReactNode {
  if (!row.member) return <Group label="Members and AWS accounts" note={`You are not a member of ${row.name}, so you cannot open its member and AWS settings.`}>{null}</Group>;
  return (
    <Group label="Members and AWS accounts">
      <Item title="Members, invites and AWS accounts" subtitle={`Opens ${row.name} in Metro`} href={`${homeOf(row)}/organization`} />
    </Group>
  );
}

function OrganizationBody({ row, agents }: { row: AdminOrganization; agents: AdminAgent[] }): ReactNode {
  const now = useNow(60_000);
  const technical = useTechnicalDetails();
  const created = row.createdAt === null ? '' : ` · created ${agoWords(row.createdAt, now).toLowerCase()}`;
  return (
    <Groups>
      <PageHeader title={row.name} subtitle={`${addressOf(row)}${created}`} crumbs={detailCrumbs(ORGANIZATIONS_CRUMB, row.name)} leading={<OrganizationMark name={row.name} avatar={row.avatar} size={AVATAR_SIZE.header} />}
        action={row.member ? <Button color="secondary" label={`Switch to ${row.name}`} onPress={() => { goHash(homeOf(row)); }} /> : undefined} />
      <Group label="Overview" note={technical ? `Organization id ${row.id}` : undefined}>
        <Item title="Agents" value={row.checking ? undefined : agentsLine(row)} trailing={row.checking ? <SkeletonText size="md" width={AGENTS_PENDING} /> : undefined} />
        <Item title="You" value={roleWord(row)} />
      </Group>
      <AgentsGroup row={row} agents={agents} now={now} />
      <PeopleGroup row={row} />
      <DeleteOrganization id={row.id} />
    </Groups>
  );
}

export function OrganizationPageSkeleton({ id }: { id: string }): ReactNode {
  const technical = useTechnicalDetails();
  return (
    <Groups>
      <PageHeader title={<PageTitleSkeleton width={NAME_PENDING} />} subtitle={<SkeletonText size="xs" width={SUBTITLE_PENDING} />} crumbs={PENDING_CRUMBS}
        leading={<SkeletonBlock width={AVATAR_SIZE.header} height={AVATAR_SIZE.header} radius={markRadius(AVATAR_SIZE.header)} />} />
      <Group label="Overview" note={technical ? `Organization id ${id}` : undefined}>
        <Item title="Agents" trailing={<SkeletonText size="md" width={AGENTS_PENDING} />} />
        <Item title="You" trailing={<SkeletonText size="md" width={ROLE_PENDING} />} />
      </Group>
      <Group label="Agents">
        <Skeleton>
          {AGENT_ROWS_PENDING.map((agent) => (
            <ItemSkeleton key={agent.title} title={agent.title} subtitle={agent.subtitle} value={agent.value} chevron
              leading={<SkeletonBlock width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={AVATAR_SIZE.row / 2} />} />
          ))}
        </Skeleton>
      </Group>
      <Group label="Members and AWS accounts">
        <Item title="Members, invites and AWS accounts" subtitlePending chevron />
      </Group>
      <DeleteOrganizationSkeleton />
    </Groups>
  );
}

export function OrganizationPage({ id }: { id: string }): ReactNode {
  const now = useNow(60_000);
  const { rows, agents, error, refetch } = useAdminOrganizationRows(now);
  const row = rows?.find((organization) => organization.id === id);
  useDocumentTitle(row === undefined ? 'Organization' : row.name);
  if (row !== undefined) return <OrganizationBody row={row} agents={agents} />;
  if (error === null && rows === undefined) return <OrganizationPageSkeleton id={id} />;
  return (
    <Groups>
      <PageHeader title="Organization" crumbs={detailCrumbs(ORGANIZATIONS_CRUMB, 'Organization')} />
      {error !== null ? <ErrorState title="Could not read this organization" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} /> : null}
      {rows === undefined ? null : <StateBlock icon="officeBuilding" title="No organization with this id" text="It may have been deleted, or the link is wrong." />}
    </Groups>
  );
}
