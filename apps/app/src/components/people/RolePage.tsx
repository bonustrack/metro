import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { activeAccount } from '@metro-labs/client/auth/account';
import type { Member } from '@metro-labs/client/api/organization';
import { addRoleMember, deleteRole, isEveryone, removeRoleMember, type OrgRole } from '@metro-labs/client/api/roles';
import { DeleteMenu } from '../DeleteMenu.js';
import { KebabMenu } from '../KebabMenu.js';
import { Modal } from '../Modal.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups, Rows } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { PageHeader, PageTitleSkeleton } from '../ui/PageHeader.js';
import { RoundButton } from '../ui/RoundButton.js';
import { Skeleton, SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { ROUND_BUTTON_SIZE } from '../ui/sizes.js';
import { StateBlock } from '../ui/StateBlock.js';
import { useSectionCrumbs } from '../shell/section-crumbs.js';
import { FaceSkeleton, MemberFace } from './SubjectFace.js';
import { RenameRoleModal, ROLES_MEMBER_NOTE } from './Roles.js';
import { logError } from '../../lib/log.js';
import { go } from '../../lib/nav.js';
import { deleteRoleLines, EVERYONE_LINE, memberLabel, memberSubtitle, membersWords, roleCandidates, roleMembers } from '../../lib/people.js';
import { dropRole, keepRole, refreshGrants, useRolesQuery } from '../../lib/people-queries.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { queryError, useOrganizationQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const ROLE_WORD = 'Role';
const TITLE_PENDING = 120;
const CRUMB_PENDING = 80;
const SUBTITLE_PENDING = 64;
const MEMBERS_PENDING = [
  { title: 112, subtitle: 176 },
  { title: 84, subtitle: 152 },
  { title: 128, subtitle: 196 },
] as const;
const EVERYONE_TEXT = 'Every member of the organization is in it, always. It cannot be renamed, deleted or given members by hand.';

interface Change {
  busy: string | null;
  error: string | null;
  run: (member: Member, work: () => Promise<OrgRole>, failure: string) => void;
}

function useChange(onDone?: () => void): Change {
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = (member: Member, work: () => Promise<OrgRole>, failure: string): void => {
    if (busy !== null) return;
    setBusy(member.membershipId);
    setError(null);
    work()
      .then((role) => {
        keepRole(client, role);
        onDone?.();
      })
      .catch((err: unknown) => { setError(queryError(err, failure)); })
      .finally(() => { setBusy(null); });
  };
  return { busy, error, run };
}

function AddModal({ role, members, onClose }: { role: OrgRole; members: readonly Member[]; onClose: () => void }): ReactNode {
  const change = useChange(onClose);
  const candidates = roleCandidates(role, members);
  return (
    <Modal title="Add a member" open onClose={onClose}>
      <Column gap={16}>
        <Text size="md" color="secondary">{`They get what ${role.name} shares.`}</Text>
        {candidates.length === 0 ? (
          <Text size="md" color="secondary">Every member is in it already.</Text>
        ) : (
          <Rows>
            {candidates.map((member) => (
              <Item key={member.membershipId} title={memberLabel(member)} subtitle={memberSubtitle(member)} leading={<MemberFace member={member} />} chevron={false}
                onPress={change.busy === null ? () => { change.run(member, () => addRoleMember(role.id, member.membershipId), `Could not add ${memberLabel(member)}.`); } : undefined} />
            ))}
          </Rows>
        )}
        {change.error === null ? null : <Text size="md" color="danger">{change.error}</Text>}
      </Column>
    </Modal>
  );
}

function RoleMenu({ role, onRename }: { role: OrgRole; onRename: () => void }): ReactNode {
  const client = useQueryClient();
  return (
    <DeleteMenu label="Role menu" items={[{ label: 'Rename', icon: 'pencil', onSelect: onRename }]} item="Delete role" action="Delete" title={`Delete the role “${role.name}”?`} name={role.name}
      lines={deleteRoleLines(role)} failure="Could not delete the role."
      run={() => deleteRole(role.id)}
      onDone={() => {
        go({ kind: 'organization' });
        dropRole(client, role.id);
        refreshGrants(client).catch(logError('roles'));
      }} />
  );
}

interface LoadedProps {
  role: OrgRole;
  roles: readonly OrgRole[];
  members: readonly Member[];
}

type Open = 'add' | 'rename' | null;

const isAdmin = (): boolean => activeAccount()?.role === 'admin';

const canEdit = (role: OrgRole): boolean => isAdmin() && !isEveryone(role);

const RoundSkeleton = (): ReactNode => <SkeletonBlock width={ROUND_BUTTON_SIZE} height={ROUND_BUTTON_SIZE} radius={ROUND_BUTTON_SIZE / 2} />;

function HeaderActions({ children }: { children: ReactNode }): ReactNode {
  return (
    <Row align="center" gap={12}>
      {children}
    </Row>
  );
}

function Head({ header, everyone }: { header: ReactNode; everyone: boolean }): ReactNode {
  return (
    <Column gap={12}>
      {header}
      {everyone ? <Text size="md" color="secondary">{EVERYONE_TEXT}</Text> : null}
      {isAdmin() ? null : <Text size="md" color="secondary">{ROLES_MEMBER_NOTE}</Text>}
    </Column>
  );
}

function MembersFrame({ error, children }: { error?: string | null; children: ReactNode }): ReactNode {
  return (
    <Group label="Members" error={error}>
      {children}
    </Group>
  );
}

function Header({ role, onOpen }: { role: OrgRole; onOpen: (open: Open) => void }): ReactNode {
  const crumbs = useSectionCrumbs('organization', role.name);
  const action = canEdit(role) ? (
    <HeaderActions>
      <RoundButton label="Add a member" icon="plus" onPress={() => { onOpen('add'); }} />
      <RoleMenu role={role} onRename={() => { onOpen('rename'); }} />
    </HeaderActions>
  ) : undefined;
  return <PageHeader crumbs={crumbs} title={role.name} subtitle={isEveryone(role) ? EVERYONE_LINE : membersWords(role.members.length)} action={action} />;
}

function MemberRow({ role, member, change, editable }: { role: OrgRole; member: Member; change: Change; editable: boolean }): ReactNode {
  const remove = (): void => { change.run(member, () => removeRoleMember(role.id, member.membershipId), `Could not remove ${memberLabel(member)}.`); };
  const menu = editable ? <KebabMenu ghost label={`Actions for ${memberLabel(member)}`} items={[{ label: `Remove from ${role.name}`, icon: 'trash', danger: true, onSelect: remove }]} /> : undefined;
  return <Item title={memberLabel(member)} subtitle={memberSubtitle(member)} leading={<MemberFace member={member} />} chevron={false} trailing={menu} />;
}

function Members({ role, members, onAdd }: { role: OrgRole; members: readonly Member[]; onAdd: () => void }): ReactNode {
  const change = useChange();
  const editable = canEdit(role);
  const rows = roleMembers(role, members);
  if (rows.length === 0)
    return <StateBlock icon="users" title="No member yet" text={editable ? 'Add the members this role groups.' : 'An admin of the organization adds members to it.'} action={editable ? { label: 'Add a member', onPress: onAdd } : undefined} />;
  return (
    <MembersFrame error={change.error}>
      {rows.map((member) => <MemberRow key={member.membershipId} role={role} member={member} change={change} editable={editable} />)}
    </MembersFrame>
  );
}

function Loaded({ role, roles, members }: LoadedProps): ReactNode {
  const [open, setOpen] = useState<Open>(null);
  const close = (): void => { setOpen(null); };
  return (
    <Groups>
      <Head header={<Header role={role} onOpen={setOpen} />} everyone={isEveryone(role)} />
      <Members role={role} members={members} onAdd={() => { setOpen('add'); }} />
      {open === 'add' ? <AddModal role={role} members={members} onClose={close} /> : null}
      {open === 'rename' ? <RenameRoleModal role={role} roles={roles} onClose={close} /> : null}
    </Groups>
  );
}

function Pending(): ReactNode {
  const admin = isAdmin();
  const crumbs = useSectionCrumbs('organization', ROLE_WORD)?.map((crumb) => (crumb.href === undefined ? { ...crumb, pending: CRUMB_PENDING } : crumb));
  const action = admin ? (
    <HeaderActions>
      <RoundSkeleton />
      <RoundSkeleton />
    </HeaderActions>
  ) : undefined;
  const header = <PageHeader crumbs={crumbs} title={<PageTitleSkeleton width={TITLE_PENDING} />} subtitle={<SkeletonText size="xs" width={SUBTITLE_PENDING} />} action={action} />;
  return (
    <Groups>
      <Head header={header} everyone={false} />
      <MembersFrame>
        <Skeleton>
          {MEMBERS_PENDING.map((row) => <ItemSkeleton key={row.title} title={row.title} subtitle={row.subtitle} leading={<FaceSkeleton />} trailing={admin ? <RoundSkeleton /> : undefined} />)}
        </Skeleton>
      </MembersFrame>
    </Groups>
  );
}

const Gone = (): ReactNode => (
  <StateBlock icon="users" title="This role is gone" text="It is not in this organization any more." action={{ label: 'Back to Organization', onPress: () => { go({ kind: 'organization' }); } }} />
);

function Body({ id }: { id: string }): ReactNode {
  const roles = useRolesQuery();
  const organization = useOrganizationQuery();
  const role = roles.data?.find((one) => one.id === id);
  useDocumentTitle(role?.name ?? ROLE_WORD);
  const failed = [roles, organization].find((query) => query.data === undefined && query.error !== null);
  if (failed !== undefined) return <ErrorState title="Could not load this role" text={queryError(failed.error, 'Metro did not answer.')} onRetry={() => failed.refetch()} />;
  if (roles.data === undefined || organization.data === undefined) return <Pending />;
  if (role === undefined) return <Gone />;
  return <Loaded role={role} roles={roles.data ?? []} members={organization.data.members} />;
}

export function RolePage({ id }: { id: string }): ReactNode {
  const scope = useConnectorScope();
  return <Body key={`${String(scope)}:${id}`} id={id} />;
}
