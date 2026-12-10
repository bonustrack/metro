import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { whenLabel } from '@metro-labs/client/api/when';
import { Crumbs, EntryRow, EntryRowSkeleton, type Crumb } from '../FolderBrowser.js';
import { noteTitle, type MemoryFolder } from '../memory-tree.js';
import { Group, GroupSkeleton } from '../ui/Group.js';
import { Skeleton } from '../ui/Skeleton.js';
import { isNoteFile } from '../../lib/agent-tabs.js';

export type HrefOf = (path: string) => string;

const LABEL_PENDING = 42;
const ROWS_PENDING = [
  { name: 92, detail: 112 },
  { name: 128, detail: 98 },
  { name: 70, detail: 118 },
  { name: 110, detail: 104 },
] as const;

export function memoryCrumbs(path: string, hrefOf: HrefOf): Crumb[] {
  const parts = path.split('/').filter((p) => p !== '');
  return ['Notes', ...parts].map((label, at) => ({
    label: at === parts.length && isNoteFile(path) ? noteTitle(label) : label,
    href: hrefOf(parts.slice(0, at).join('/')),
  }));
}

const folderDetail = (folder: MemoryFolder): string => {
  const files = `${String(folder.count)} ${folder.count === 1 ? 'note' : 'notes'}`;
  return folder.modifiedAt === '' ? files : `${files} · ${whenLabel(folder.modifiedAt)}`;
};

export function FolderRows({ folder, hrefOf }: { folder: MemoryFolder; hrefOf: HrefOf }): ReactNode {
  return (
    <>
      {folder.folders.length === 0 ? null : (
        <Group label="Folders">
          {folder.folders.map((child) => (
            <EntryRow key={child.path} name={child.name} detail={folderDetail(child)} folder href={hrefOf(child.path)} />
          ))}
        </Group>
      )}
      {folder.files.length === 0 ? null : (
        <Group label="Notes">
          {folder.files.map((file) => (
            <EntryRow key={file.name} name={noteTitle(file.name)} detail={`Updated ${whenLabel(file.modifiedAt)}`} folder={false} href={hrefOf(file.name)} />
          ))}
        </Group>
      )}
    </>
  );
}

export function FolderRowsSkeleton({ rows = ROWS_PENDING.length }: { rows?: number | undefined }): ReactNode {
  return (
    <Skeleton>
      <GroupSkeleton label={LABEL_PENDING}>
        {ROWS_PENDING.slice(0, rows).map((row) => (
          <EntryRowSkeleton key={row.name} name={row.name} detail={row.detail} />
        ))}
      </GroupSkeleton>
    </Skeleton>
  );
}

export function FolderFrame({ path, hrefOf, children }: { path: string; hrefOf: HrefOf; children: ReactNode }): ReactNode {
  return (
    <Column gap={8}>
      <Crumbs crumbs={memoryCrumbs(path, hrefOf)} />
      {children}
    </Column>
  );
}
