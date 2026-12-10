import { type ReactNode } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { deleteOrganization, fetchOrganizationDeletion, type OrganizationDeletion, type OrganizationSummary } from '@metro-labs/client/api/admin';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Skeleton } from '../ui/Skeleton.js';
import { ROLE_WORD } from '../../lib/admin-people.js';
import { ADMIN_ORGANIZATIONS_KEY } from '../../lib/admin-queries.js';
import { logError } from '../../lib/log.js';
import { go } from '../../lib/nav.js';
import { AGENTS_NOTE, DELETE_NOTE, deleteLines, heldLines, memberTitle, organizationLabel } from '../../lib/organization-deletion.js';
import { queryError, refreshOrganizations } from '../../lib/queries.js';

const LABEL = 'Delete organization';
const STUCK = 'Metro cannot delete it right now.';
const MEMBERS_PENDING = [
  { title: 152, subtitle: 87, value: 42 },
  { title: 128, subtitle: 104, value: 52 },
] as const;
const HELD_PENDING = [
  { title: 205, value: 36 },
  { title: 99, value: 18 },
  { title: 137, value: 10 },
] as const;
const DELETE_PENDING = { title: 152, subtitle: 208 } as const;

const deletionKey = (id: string): string[] => ['admin', 'organization-deletion', id];

function leave(client: QueryClient, id: string): void {
  go({ kind: 'admin-organizations' });
  client.setQueryData<OrganizationSummary[]>(ADMIN_ORGANIZATIONS_KEY, (rows) => rows?.filter((row) => row.id !== id));
  client.removeQueries({ queryKey: deletionKey(id) });
  Promise.all([client.invalidateQueries({ queryKey: ADMIN_ORGANIZATIONS_KEY }), refreshOrganizations(client)]).catch(logError('refresh organizations'));
}

function noteOf(view: OrganizationDeletion): string | undefined {
  if (view.deletable) return DELETE_NOTE;
  return view.agents.length > 0 ? AGENTS_NOTE : undefined;
}

function Held({ view }: { view: OrganizationDeletion }): ReactNode {
  return (
    <>
      {view.members.map((member, at) => (
        <Item key={`member-${String(at)}`} title={memberTitle(member)} subtitle={member.email === null ? undefined : (member.name ?? undefined)} value={ROLE_WORD[member.role] ?? 'Member'} valueTone="secondary" chevron={false} />
      ))}
      {heldLines(view.counts).map((line) => <Item key={line.key} title={line.label} value={String(line.count)} valueTone="secondary" chevron={false} />)}
    </>
  );
}

function Ready({ id, view }: { id: string; view: OrganizationDeletion }): ReactNode {
  const client = useQueryClient();
  const name = organizationLabel(view);
  const deleting = useConfirm(() => deleteOrganization(id, view.organization.slug), `Could not delete ${name}.`, () => { leave(client, id); });
  return (
    <>
      <Group label={LABEL} note={noteOf(view)}>
        <Held view={view} />
        {view.deletable
          ? <Item title={`Delete ${name}`} subtitle="Removes it and everything above" danger chevron={false} onPress={deleting.show} />
          : <Item title={`Delete ${name}`} subtitle={view.reason ?? STUCK} chevron={false} />}
      </Group>
      <ConfirmDialog confirming={deleting} title={`Delete ${name}?`} lines={deleteLines(name)} action={LABEL} name={name} />
    </>
  );
}

export function DeleteOrganizationSkeleton(): ReactNode {
  return (
    <Group label={LABEL}>
      <Skeleton>
        {MEMBERS_PENDING.map((member) => <ItemSkeleton key={member.title} title={member.title} subtitle={member.subtitle} value={member.value} />)}
        {HELD_PENDING.map((line) => <ItemSkeleton key={line.title} title={line.title} value={line.value} />)}
        <ItemSkeleton title={DELETE_PENDING.title} subtitle={DELETE_PENDING.subtitle} />
      </Skeleton>
    </Group>
  );
}

export function DeleteOrganization({ id }: { id: string }): ReactNode {
  const view = useQuery({ queryKey: deletionKey(id), queryFn: () => fetchOrganizationDeletion(id), staleTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: true, retry: false });
  if (view.data !== undefined) return <Ready id={id} view={view.data} />;
  if (view.error === null) return <DeleteOrganizationSkeleton />;
  return (
    <Group label={LABEL}>
      <ErrorState title="Could not read what this organization holds" text={queryError(view.error, 'Metro did not answer.')} onRetry={view.refetch} />
    </Group>
  );
}
