import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { activeAccount } from '@metro-labs/client/auth/account';
import { createRole, isEveryone, renameRole, type OrgRole } from '@metro-labs/client/api/roles';
import { routeHash } from '@metro-labs/client/route';
import { Icon } from '../Icon.js';
import { NameModal } from '../NameModal.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Skeleton } from '../ui/Skeleton.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { FaceSkeleton, RoleMark } from './SubjectFace.js';
import { go } from '../../lib/nav.js';
import { EVERYONE_LINE, roleLine, roleNameProblem, sortRoles } from '../../lib/people.js';
import { keepRole, useRolesQuery } from '../../lib/people-queries.js';
import { queryError } from '../../lib/queries.js';

const LABEL = 'Roles';
const ADMIN_NOTE = 'A role groups members. Share a connector, a skill, a collection or the gateway with a role on its page.';
export const ROLES_MEMBER_NOTE = 'Only an admin of the organization changes the roles.';
const NEW_ROLE_TEXT = 'Give it a name, then add the members it groups.';
const EVERYONE_PENDING = { title: 64, subtitle: 134 };

const isAdmin = (): boolean => activeAccount()?.role === 'admin';

export function NewRoleModal({ roles, onClose }: { roles: readonly OrgRole[]; onClose: () => void }): ReactNode {
  const client = useQueryClient();
  const submit = async (name: string): Promise<void> => {
    const problem = roleNameProblem(name, roles);
    if (problem !== null) throw new Error(problem);
    const role = await createRole(name);
    keepRole(client, role);
    go({ kind: 'org-role', id: role.id });
  };
  return <NameModal title="New role" action="Create" placeholder="Sales" text={NEW_ROLE_TEXT} failure="Could not create the role." open onClose={onClose} onSubmit={submit} />;
}

export function RenameRoleModal({ role, roles, onClose }: { role: OrgRole; roles: readonly OrgRole[]; onClose: () => void }): ReactNode {
  const client = useQueryClient();
  const submit = async (name: string): Promise<void> => {
    const problem = roleNameProblem(name, roles, role.id);
    if (problem !== null) throw new Error(problem);
    keepRole(client, await renameRole(role.id, name));
  };
  return <NameModal title="Rename the role" action="Save" placeholder="Sales" initial={role.name} failure="Could not rename the role." open onClose={onClose} onSubmit={submit} />;
}

function RoleRow({ role }: { role: OrgRole }): ReactNode {
  if (isEveryone(role)) return <Item title={role.name} subtitle={EVERYONE_LINE} leading={<RoleMark everyone />} chevron={false} />;
  return <Item title={role.name} subtitle={roleLine(role)} leading={<RoleMark />} href={routeHash({ kind: 'org-role', id: role.id })} />;
}

function RolesSkeleton(): ReactNode {
  return (
    <Skeleton>
      <ItemSkeleton title={EVERYONE_PENDING.title} subtitle={EVERYONE_PENDING.subtitle} leading={<FaceSkeleton />} />
    </Skeleton>
  );
}

function NewRoleItem({ onPress }: { onPress?: () => void }): ReactNode {
  const palette = useKitPalette();
  return <Item title="New role" leading={<Icon name="plus" size={AVATAR_SIZE.row} color={palette.link} />} chevron={false} onPress={onPress} />;
}

function NewRoleRow({ roles }: { roles: readonly OrgRole[] | undefined }): ReactNode {
  const [open, setOpen] = useState(false);
  if (roles === undefined) return <NewRoleItem />;
  return (
    <>
      <NewRoleItem onPress={() => { setOpen(true); }} />
      {open ? <NewRoleModal roles={roles} onClose={() => { setOpen(false); }} /> : null}
    </>
  );
}

export function RolesGroup(): ReactNode {
  const { data, error, refetch } = useRolesQuery();
  const admin = isAdmin();
  if (data === null) return null;
  if (data === undefined && error !== null)
    return (
      <Group label={LABEL}>
        <ErrorState title="Could not read the roles" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />
      </Group>
    );
  return (
    <Group label={LABEL} note={admin ? ADMIN_NOTE : ROLES_MEMBER_NOTE}>
      {data === undefined ? <RolesSkeleton /> : sortRoles(data).map((role) => <RoleRow key={role.id} role={role} />)}
      {admin ? <NewRoleRow roles={data} /> : null}
    </Group>
  );
}
