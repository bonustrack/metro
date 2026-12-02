import { type ReactNode } from 'react';
import { whenLabel } from '@metro-labs/client/api/when';
import { EntryRow, type Crumb } from '../FolderBrowser.js';
import { noteTitle, type MemoryFolder } from '../memory-tree.js';
import { Group } from '../ui/Group.js';
import { isNoteFile } from '../../lib/agent-tabs.js';

export type HrefOf = (path: string) => string;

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
