import { type ReactNode, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { NoteList } from '@metro-labs/client/api/agent-memory';
import { deleteMemoryStore, type MemoryStore } from '@metro-labs/client/api/memory-stores';
import type { Server } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { routeHash } from '@metro-labs/client/route';
import { DeleteMenu } from '../DeleteMenu.js';
import { type MenuItem } from '../Dropdown.js';
import { KebabMenu } from '../KebabMenu.js';
import { Crumbs } from '../FolderBrowser.js';
import { folderAt, memoryTree, noteTitle } from '../memory-tree.js';
import { Groups } from '../ui/Group.js';
import { PageHeader } from '../ui/PageHeader.js';
import { RowsSkeleton, SkeletonLine } from '../ui/RowsSkeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { FolderRows, memoryCrumbs, type HrefOf } from './MemoryFolders.js';
import { MemoryNotePage } from './MemoryNotePage.js';
import { DeletedGroup, UsageLine } from './MovedMemory.js';
import { storeCrumbs } from './NoteFrame.js';
import { StoreAgents } from './StoreAgents.js';
import { People } from '../people/People.js';
import { StoreFormModal } from './StoreForm.js';
import { StoreFailed, StoreGone, useStoreState, type StoreState } from './StoreState.js';
import { liveFiles } from '../../lib/agent-memory.js';
import { isNoteFile } from '../../lib/agent-tabs.js';
import { placeWords, storePlace, storeTarget } from '../../lib/memory-place.js';
import { dropStore, refreshMemory } from '../../lib/memory-queries.js';
import { deleteStoreLines, isPending, ownerName, pathLines, storeHeaderLine } from '../../lib/memory-stores.js';
import { go } from '../../lib/nav.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const TITLE_PENDING = 220;
const NO_NOTES = 'Agents that have this collection write their notes here.';
const NO_NOTES_ADMIN = `${NO_NOTES} You can add one too.`;

const isAdmin = (): boolean => activeAccount()?.role === 'admin';

function StoreMenu({ store, onEdit }: { store: MemoryStore; onEdit: () => void }): ReactNode {
  const client = useQueryClient();
  const label = `Actions for ${store.name}`;
  const items: MenuItem[] = [{ label: 'Edit name, description and path', icon: 'pencil', onSelect: onEdit }];
  if (store.ownAgent !== null) return <KebabMenu label={label} items={items} />;
  return (
    <DeleteMenu
      label={label}
      items={items}
      item="Delete"
      action="Delete collection"
      title="Delete this collection?"
      name={store.name}
      lines={deleteStoreLines(store)}
      failure="Could not delete this collection."
      run={async () => {
        await deleteMemoryStore(store.id);
        go({ kind: 'org-memory' });
        dropStore(client, store.id);
        await refreshMemory(client);
      }}
    />
  );
}

function StoreActions({ store }: { store: MemoryStore }): ReactNode {
  const [editing, setEditing] = useState(false);
  return (
    <Row gap={12} align="center">
      <Button size="md" color="secondary" label="New note" onPress={() => { go({ kind: 'org-memory-note-new', id: store.id }); }} />
      <StoreMenu store={store} onEdit={() => { setEditing(true); }} />
      {editing ? <StoreFormModal store={store} onClose={() => { setEditing(false); }} /> : null}
    </Row>
  );
}

function NoNotes({ store, admin }: { store: MemoryStore; admin: boolean }): ReactNode {
  const action = admin ? { label: 'New note', onPress: () => { go({ kind: 'org-memory-note-new', id: store.id }); } } : undefined;
  return <StateBlock icon="documentText" title="No notes yet" text={admin ? NO_NOTES_ADMIN : NO_NOTES} action={action} />;
}

interface ViewProps {
  store: MemoryStore;
  list: NoteList;
  path: string;
  stores: readonly MemoryStore[];
  servers: readonly Server[] | undefined;
}

function Notes({ store, list, path, hrefOf, admin }: Pick<ViewProps, 'store' | 'list' | 'path'> & { hrefOf: HrefOf; admin: boolean }): ReactNode {
  const tree = useMemo(() => memoryTree(liveFiles(list.notes)), [list]);
  const folder = folderAt(tree, path);
  if (folder === null) return <StateBlock icon="folder" title="That folder is gone" text="An agent or an admin moved or removed it." action={{ label: 'Back to the notes', onPress: () => { go(storeTarget(store.id, '')); } }} />;
  if (path === '' && tree.count === 0) return <NoNotes store={store} admin={admin} />;
  return (
    <Column gap={8}>
      <Crumbs crumbs={memoryCrumbs(path, hrefOf)} />
      <Groups>
        <FolderRows folder={folder} hrefOf={hrefOf} />
      </Groups>
    </Column>
  );
}

function StoreView({ store, list, path, stores, servers }: ViewProps): ReactNode {
  const admin = isAdmin();
  const hrefOf: HrefOf = (at) => routeHash(storeTarget(store.id, at));
  const root = path === '';
  const owner = ownerName(store, servers);
  return (
    <Groups>
      <Column gap={12}>
        <PageHeader crumbs={storeCrumbs(store.id, store.name)} title={store.name} subtitle={storeHeaderLine(store, owner)} action={admin ? <StoreActions store={store} /> : undefined} />
        {pathLines(store, owner).map((line) => <Text key={line} size="md" color="secondary">{line}</Text>)}
        {admin ? null : <Text size="md" color="secondary">{placeWords(storePlace(store.id, store.name)).member}</Text>}
      </Column>
      <Notes store={store} list={list} path={path} hrefOf={hrefOf} admin={admin} />
      {root ? <StoreAgents store={store} stores={stores} admin={admin} /> : null}
      {root && admin ? <People item={{ kind: 'memory', id: store.id }} name={store.name} /> : null}
      {root ? <DeletedGroup notes={list.notes} hrefOf={hrefOf} shared /> : null}
      {root ? <UsageLine usage={list.usage} /> : null}
    </Groups>
  );
}

function Pending(): ReactNode {
  return (
    <Groups>
      <PageHeader title={<SkeletonLine width={TITLE_PENDING} />} />
      <RowsSkeleton rows={4} trailing={false} />
    </Groups>
  );
}

function titleOf(state: StoreState, file: string | null): string {
  if (isNoteFile(file)) return noteTitle(file);
  return state.kind === 'ready' ? state.store.name : 'Collection';
}

function Body({ id, file }: { id: string; file: string | null }): ReactNode {
  const state = useStoreState(id);
  const servers = useServersQuery();
  useDocumentTitle(titleOf(state, file));
  if (state.kind === 'gone') return <StoreGone />;
  if (state.kind === 'failed') return <StoreFailed state={state} />;
  if (state.kind === 'pending' || isPending(servers)) return <Pending />;
  const { store, stores, list } = state;
  if (isNoteFile(file)) return <MemoryNotePage place={storePlace(store.id, store.name)} path={file} />;
  return <StoreView store={store} list={list} path={file ?? ''} stores={stores} servers={servers.data} />;
}

export function StorePage({ id, file }: { id: string; file: string | null }): ReactNode {
  const scope = useConnectorScope();
  return <Body key={`${String(scope)}:${id}`} id={id} file={file} />;
}
