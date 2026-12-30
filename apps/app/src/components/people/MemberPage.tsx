import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckBox } from '@stage-labs/kit/react-native/check-box';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { activeAccount } from '@metro-labs/client/auth/account';
import { connectorLabel } from '@metro-labs/client/api/connectors';
import { grantPath, setMemberItem, type GrantItem, type MemberItem } from '@metro-labs/client/api/grants';
import type { Member, Organization } from '@metro-labs/client/api/organization';
import type { OrgRole } from '@metro-labs/client/api/roles';
import { serverLabel } from '@metro-labs/client/api/servers';
import { ConnectorFavicon } from '../ConnectorFavicon.js';
import { AgentFace } from '../connectors/AgentFace.js';
import { MemberMenu } from '../Members.js';
import { CollectionMark } from '../memory/Collections.js';
import { useSectionCrumbs } from '../shell/section-crumbs.js';
import { FileMark, MarkSkeleton, SkillMark } from '../skills/SkillMark.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { PageHeader, PageTitleSkeleton } from '../ui/PageHeader.js';
import { Skeleton, SkeletonText, SwitchSkeleton } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { MemberFace, FaceSkeleton } from './SubjectFace.js';
import { useMemoryStoresQuery } from '../../lib/memory-queries.js';
import { go } from '../../lib/nav.js';
import { useConnectorScope, useOrgConnectorsQuery } from '../../lib/org-connector-queries.js';
import { useOrgSkillsQuery } from '../../lib/org-skill-queries.js';
import { memberHas, memberItemLine, memberLabel, memberRoles, memberRolesLine, memberSubtitle } from '../../lib/people.js';
import { keepMemberItem, useMemberItemsQuery, useRolesQuery } from '../../lib/people-queries.js';
import { queryError, useOrganizationQuery, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const MEMBER_WORD = 'Member';
const ICON = 32;
const NOTES = {
  agents: 'The agents this member sees and chats with.',
  connectors: 'What agents may use for this member in a chat, and what this member reaches from their own tools.',
  gateway: 'Lets this member pick a model in a chat and use your models from their own tools.',
};
const ADMIN_TEXT = 'An admin can always use everything. Change the role to Member to choose what this person can use.';
const PENDING = [
  { label: 'Agents', rows: [72, 56, 88] },
  { label: 'Connectors', rows: [104, 64, 92] },
  { label: 'Skills', rows: [120, 84] },
] as const;

const BACK = { label: 'Back to Organization', onPress: (): void => { go({ kind: 'organization' }); } };

interface Row {
  item: GrantItem;
  title: string;
  face: ReactNode;
}

interface Section {
  label: string;
  note?: string;
  rows: Row[];
}

interface Sections {
  sections: Section[] | null;
  failed: { error: Error | null; refetch: () => unknown } | undefined;
}

const byTitle = (a: Row, b: Row): number => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });

function useSections(): Sections {
  const servers = useServersQuery();
  const connectors = useOrgConnectorsQuery();
  const skills = useOrgSkillsQuery();
  const stores = useMemoryStoresQuery();
  const failed = [servers, connectors, skills, stores].find((query) => query.data === undefined && query.error !== null);
  if (servers.data === undefined || connectors.data === undefined || skills.data === undefined || stores.data === undefined) return { sections: null, failed };
  const peers = connectors.data.connectors;
  const agents = servers.data.map((server): Row => ({ item: { kind: 'agent', id: server.id }, title: serverLabel(server), face: <AgentFace server={server} dot={null} /> }));
  const tools = peers.map((one): Row => ({ item: { kind: 'connector', id: one.id }, title: connectorLabel(one, peers), face: <ConnectorFavicon name={one.name} url={one.url} size={ICON} /> }));
  const texts = skills.data.skills.map((one): Row => ({ item: { kind: 'skill', id: one.id }, title: one.name, face: <SkillMark skill={one} /> }));
  const shared = (stores.data ?? []).filter((one) => one.ownAgent === null).map((one): Row => ({ item: { kind: 'memory', id: one.id }, title: one.name, face: <CollectionMark /> }));
  const sections: Section[] = [
    { label: 'Agents', note: NOTES.agents, rows: agents.sort(byTitle) },
    { label: 'Connectors', note: NOTES.connectors, rows: tools.sort(byTitle) },
    { label: 'Skills', rows: texts.sort(byTitle) },
    { label: 'Memory collections', rows: shared.sort(byTitle) },
    { label: 'Gateway', note: NOTES.gateway, rows: [{ item: { kind: 'gateway' }, title: 'Gateway', face: <FileMark icon="processor" /> }] },
  ];
  return { sections: sections.filter((section) => section.rows.length > 0), failed: undefined };
}

interface Switching {
  pending: Readonly<Record<string, boolean>>;
  error: { label: string; text: string } | null;
  turn: (label: string, row: Row, on: boolean) => void;
}

function useSwitching(member: Member): Switching {
  const client = useQueryClient();
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<Switching['error']>(null);
  const turn = (label: string, row: Row, on: boolean): void => {
    const key = grantPath(row.item);
    if (pending[key] !== undefined) return;
    setPending((held) => ({ ...held, [key]: on }));
    setError(null);
    setMemberItem(member.membershipId, row.item, on)
      .then((items) => { keepMemberItem(client, member.membershipId, row.item, items); })
      .catch((err: unknown) => { setError({ label, text: queryError(err, `Could not turn ${row.title} ${on ? 'on' : 'off'} for ${memberLabel(member)}.`) }); })
      .finally(() => { setPending((held) => Object.fromEntries(Object.entries(held).filter(([one]) => one !== key))); });
  };
  return { pending, error, turn };
}

interface AccessProps {
  member: Member;
  roles: readonly OrgRole[];
}

function SectionGroup({ section, items, roles, switching }: { section: Section; items: readonly MemberItem[]; roles: readonly OrgRole[]; switching: Switching }): ReactNode {
  return (
    <Group label={section.label} note={section.note} error={switching.error?.label === section.label ? switching.error.text : null}>
      {section.rows.map((row) => {
        const key = grantPath(row.item);
        const held = items.find((one) => grantPath(one.item) === key);
        const wanted = switching.pending[key];
        return (
          <Item key={key} title={row.title} subtitle={memberItemLine(held, roles)} leading={row.face}
            trailing={<CheckBox displayStyle="switch" name={row.title} value={wanted ?? memberHas(held)} disabled={wanted !== undefined} onChange={(on) => { switching.turn(section.label, row, on); }} />} />
        );
      })}
    </Group>
  );
}

function AccessSkeleton(): ReactNode {
  return (
    <>
      {PENDING.map((group) => (
        <Group key={group.label} label={group.label}>
          <Skeleton>
            {group.rows.map((title) => <ItemSkeleton key={title} title={title} subtitle={110} leading={<MarkSkeleton />} trailing={<SwitchSkeleton />} />)}
          </Skeleton>
        </Group>
      ))}
    </>
  );
}

function Access({ member, roles }: AccessProps): ReactNode {
  const held = useMemberItemsQuery(member.membershipId);
  const { sections, failed } = useSections();
  const switching = useSwitching(member);
  const broken = held.data === undefined && held.error !== null ? held : failed;
  if (broken !== undefined) return <ErrorState title="Could not load what this member can use" text={queryError(broken.error, 'Metro did not answer.')} onRetry={() => broken.refetch()} />;
  if (held.data === undefined || sections === null) return <AccessSkeleton />;
  const items = held.data;
  return sections.map((section) => <SectionGroup key={section.label} section={section} items={items} roles={roles} switching={switching} />);
}

function Loaded({ member, org, roles }: AccessProps & { org: Organization }): ReactNode {
  const [failed, setFailed] = useState<string | null>(null);
  const crumbs = useSectionCrumbs('organization', memberLabel(member));
  const inRoles = memberRolesLine(memberRoles(roles, member.membershipId));
  return (
    <Groups>
      <Column gap={12}>
        <PageHeader crumbs={crumbs} title={memberLabel(member)} subtitle={memberSubtitle(member)} leading={<MemberFace member={member} />} action={<MemberMenu member={member} self={member.userId === org.self} onError={setFailed} onRemoved={BACK.onPress} />} />
        {inRoles === undefined ? null : <Text size="md" color="secondary">{inRoles}</Text>}
        {failed === null ? null : <Text size="md" color="danger">{failed}</Text>}
        {member.role === 'admin' ? <Text size="md" color="secondary">{ADMIN_TEXT}</Text> : null}
      </Column>
      {member.role === 'admin' ? null : <Access member={member} roles={roles} />}
    </Groups>
  );
}

function Pending(): ReactNode {
  const crumbs = useSectionCrumbs('organization', MEMBER_WORD)?.map((crumb) => (crumb.href === undefined ? { ...crumb, pending: 80 } : crumb));
  return (
    <Groups>
      <PageHeader crumbs={crumbs} title={<PageTitleSkeleton width={140} />} subtitle={<SkeletonText size="xs" width={160} />} leading={<FaceSkeleton />} />
      <AccessSkeleton />
    </Groups>
  );
}

function Body({ id }: { id: string }): ReactNode {
  const organization = useOrganizationQuery();
  const roles = useRolesQuery();
  const member = organization.data?.members.find((one) => one.membershipId === id);
  useDocumentTitle(member === undefined ? MEMBER_WORD : memberLabel(member));
  if (activeAccount()?.role !== 'admin') return <StateBlock icon="users" title="Access is set by admins" text="Only an admin of the organization sees what a member can use." action={BACK} />;
  const failed = [organization, roles].find((query) => query.data === undefined && query.error !== null);
  if (failed !== undefined) return <ErrorState title="Could not load this member" text={queryError(failed.error, 'Metro did not answer.')} onRetry={() => failed.refetch()} />;
  if (organization.data === undefined || roles.data === undefined) return <Pending />;
  if (member === undefined) return <StateBlock icon="users" title="This member is gone" text="This person is not in this organization any more." action={BACK} />;
  return <Loaded member={member} org={organization.data} roles={roles.data ?? []} />;
}

export function MemberPage({ id }: { id: string }): ReactNode {
  const scope = useConnectorScope();
  return <Body key={`${String(scope)}:${id}`} id={id} />;
}
