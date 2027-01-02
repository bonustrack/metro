import { type ReactNode, useState } from 'react';
import { View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { activeAccount } from '@metro-labs/client/auth/account';
import { createOrgTag, deleteOrgTag, renameOrgTag } from '@metro-labs/client/api/chat-tags';
import type { ChatTagCount } from '@metro-labs/core/chat-tags';
import { DeleteMenu } from './DeleteMenu.js';
import { TAG_ICONS } from './discussions/ChatTags.js';
import { Icon } from './Icon.js';
import { NameModal } from './NameModal.js';
import { ErrorState } from './ui/ErrorState.js';
import { Group } from './ui/Group.js';
import { Item, ItemSkeleton } from './ui/Item.js';
import { Skeleton } from './ui/Skeleton.js';
import { AVATAR_SIZE, GHOST_BUTTON_WIDTH } from './ui/sizes.js';
import { keepTagUsage, useTagUsageQuery } from '../lib/chat-queries.js';
import { chatCountWords, deleteTagLines, foldedTags, TAG_GROUPS, type TagGroup } from '../lib/organization-tags.js';
import { queryError } from '../lib/queries.js';

const MENU_ROOM = { width: GHOST_BUTTON_WIDTH } as const;
const PENDING = [
  { name: 96, chats: 56 },
  { name: 72, chats: 48 },
] as const;

function Mark({ group }: { group: TagGroup }): ReactNode {
  const palette = useKitPalette();
  return <Icon name={TAG_ICONS[group.kind]} size={AVATAR_SIZE.row} color={palette.sub} />;
}

function TagMenu({ group, row }: { group: TagGroup; row: ChatTagCount }): ReactNode {
  const client = useQueryClient();
  const [renaming, setRenaming] = useState(false);
  const rename = async (name: string): Promise<void> => {
    if (name !== row.name) keepTagUsage(client, await renameOrgTag(group.kind, row.name, name));
  };
  return (
    <>
      <DeleteMenu ghost label={`Change ${row.name}`} items={[{ label: 'Rename', icon: 'pencil', onSelect: () => { setRenaming(true); } }]}
        title={`Delete “${row.name}”?`} lines={deleteTagLines(group, row)} action="Delete" failure={`Could not delete the ${group.noun}.`}
        run={async () => { keepTagUsage(client, await deleteOrgTag(group.kind, row.name)); }} />
      {renaming ? <NameModal title={`Rename the ${group.noun}`} action="Save" placeholder={group.placeholder} initial={row.name} failure={`Could not rename the ${group.noun}.`} open onClose={() => { setRenaming(false); }} onSubmit={rename} /> : null}
    </>
  );
}

export function NewTagRow({ group, onMade }: { group: TagGroup; onMade: () => void }): ReactNode {
  const client = useQueryClient();
  const palette = useKitPalette();
  const [open, setOpen] = useState(false);
  const create = async (name: string): Promise<void> => { keepTagUsage(client, await createOrgTag(group.kind, name)); onMade(); };
  return (
    <>
      <Item title={`New ${group.noun}`} leading={<Icon name="plus" size={AVATAR_SIZE.row} color={palette.link} />} chevron={false} onPress={() => { setOpen(true); }} />
      {open ? <NameModal title={`New ${group.noun}`} action="Create" placeholder={group.placeholder} failure={`Could not create the ${group.noun}.`} open onClose={() => { setOpen(false); }} onSubmit={create} /> : null}
    </>
  );
}

export function TagRow({ group, row, admin, subtitle }: { group: TagGroup; row: ChatTagCount; admin: boolean; subtitle?: string }): ReactNode {
  return <Item title={row.name} subtitle={subtitle} value={chatCountWords(row.chats)} valueTone="secondary" leading={<Mark group={group} />} trailing={admin ? <TagMenu group={group} row={row} /> : undefined} />;
}

function TagRows({ group, rows, admin }: { group: TagGroup; rows: readonly ChatTagCount[]; admin: boolean }): ReactNode {
  const [open, setOpen] = useState(false);
  const shown = foldedTags(rows, open);
  return (
    <>
      {shown.map((row) => <TagRow key={row.name} group={group} row={row} admin={admin} />)}
      {shown.length < rows.length ? <Item title={`Show all ${String(rows.length)}`} chevron={false} onPress={() => { setOpen(true); }} /> : null}
      {rows.length === 0 && !admin ? <Item title={group.empty} leading={<Mark group={group} />} /> : null}
      {admin ? <NewTagRow group={group} onMade={() => { setOpen(true); }} /> : null}
    </>
  );
}

export function TagRowsSkeleton({ group, admin, subtitle }: { group: TagGroup; admin: boolean; subtitle?: number }): ReactNode {
  return (
    <Skeleton>
      {PENDING.map((row) => <ItemSkeleton key={row.name} title={row.name} subtitle={subtitle} value={row.chats} leading={<Mark group={group} />} trailing={admin ? <View style={MENU_ROOM} /> : undefined} />)}
    </Skeleton>
  );
}

export function OrganizationTags(): ReactNode {
  const { data, error, refetch } = useTagUsageQuery();
  const admin = activeAccount()?.role === 'admin';
  if (data === undefined && error !== null)
    return (
      <Group label="Statuses and labels">
        <ErrorState title="Could not read the statuses and labels" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />
      </Group>
    );
  return TAG_GROUPS.map((group) => (
    <Group key={group.kind} label={group.label} note={group.note}>
      {data === undefined ? <TagRowsSkeleton group={group} admin={admin} /> : <TagRows group={group} rows={data[group.list]} admin={admin} />}
    </Group>
  ));
}
