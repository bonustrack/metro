import { type ReactNode, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { NoteList } from '@metro-labs/client/api/agent-memory';
import { deleteMemoryStore, type MemoryStore } from '@metro-labs/client/api/memory-stores';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { routeHash } from '@metro-labs/client/route';
import { DeleteMenu } from '../DeleteMenu.js';
import { type MenuItem } from '../Dropdown.js';
import { KebabMenu } from '../KebabMenu.js';
import { folderAt, memoryTree, noteTitle } from '../memory-tree.js';
import { MenuSkeleton } from '../skills/SkillMark.js';
import { Groups } from '../ui/Group.js';
import { PageHeader, PageTitleSkeleton } from '../ui/PageHeader.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { FolderFrame, FolderRows, FolderRowsSkeleton, type HrefOf } from './MemoryFolders.js';
import { MemberLine, MemoryNotePage, NotePending } from './MemoryNotePage.js';
import { DeletedGroup, UsageLine } from './MovedMemory.js';
import { storeCrumbs } from './NoteFrame.js';
import { StoreAgents } from './StoreAgents.js';
import { StoreAgentsSkeleton } from './StoreAgentsSkeleton.js';
import { People, PeopleSkeleton } from '../people/People.js';
import { StoreFormModal } from './StoreForm.js';
import { StoreFailed, StoreGone, useStoreState, type StoreState } from './StoreState.js';
import { liveFiles } from '../../lib/agent-memory.js';
import { isNoteFile } from '../../lib/agent-tabs.js';
import { storePlace, storeTarget } from '../../lib/memory-place.js';
import { dropStore, refreshMemory, useMemoryStoresQuery, useNoteListQuery } from '../../lib/memory-queries.js';
import { deleteStoreLines, isPending, ownerName, pathLines, storeHeaderLine } from '../../lib/memory-stores.js';
import { go } from '../../lib/nav.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const TITLE_PENDING = 140;
const LEAD_PENDING = 130;
const SLUG_SAMPLE = 'team-handbook';
const OWNER_SAMPLE = 'Agent';
const NO_NOTES = 'Agents that have this collection write their notes here.';
const NO_NOTES_ADMIN = `${NO_NOTES} You can add one too.`;

const isAdmin = (): boolean => activeAccount()?.role === 'admin';

const storeHrefOf = (id: string): HrefOf => (at) => routeHash(storeTarget(id, at));

function ActionRow({ children }: { children: ReactNode }): ReactNode {
  return (
    <Row gap={12} align="center">
      {children}
    </Row>
  );
}

function HeaderFrame({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={12}>{children}</Column>;
}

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

function NewNoteButton({ id }: { id: string }): ReactNode {
  return <Button size="md" color="secondary" label="New note" onPress={() => { go({ kind: 'org-memory-note-new', id }); }} />;
}

function StoreActions({ store }: { store: MemoryStore }): ReactNode {
  const [editing, setEditing] = useState(false);
  return (
    <ActionRow>
      <NewNoteButton id={store.id} />
      <StoreMenu store={store} onEdit={() => { setEditing(true); }} />
      {editing ? <StoreFormModal store={store} onClose={() => { setEditing(false); }} /> : null}
    </ActionRow>
  );
}

function StoreActionsPending({ id }: { id: string }): ReactNode {
  return (
    <ActionRow>
      <NewNoteButton id={id} />
      <MenuSkeleton />
    </ActionRow>
  );
}

function NoNotes({ id, admin }: { id: string; admin: boolean }): ReactNode {
  const action = admin ? { label: 'New note', onPress: () => { go({ kind: 'org-memory-note-new', id }); } } : undefined;
  return <StateBlock icon="documentText" title="No notes yet" text={admin ? NO_NOTES_ADMIN : NO_NOTES} action={action} />;
}

interface ViewProps {
  store: MemoryStore;
  list: NoteList;
  path: string;
  stores: readonly MemoryStore[];
  servers: readonly Server[] | undefined;
}

interface NotesProps {
  id: string;
  list: NoteList;
  path: string;
  hrefOf: HrefOf;
  admin: boolean;
}

function Notes({ id, list, path, hrefOf, admin }: NotesProps): ReactNode {
  const tree = useMemo(() => memoryTree(liveFiles(list.notes)), [list]);
  const folder = folderAt(tree, path);
  if (folder === null) return <StateBlock icon="folder" title="That folder is gone" text="An agent or an admin moved or removed it." action={{ label: 'Back to the notes', onPress: () => { go(storeTarget(id, '')); } }} />;
  if (path === '' && tree.count === 0) return <NoNotes id={id} admin={admin} />;
  return (
    <FolderFrame path={path} hrefOf={hrefOf}>
      <Groups>
        <FolderRows folder={folder} hrefOf={hrefOf} />
      </Groups>
    </FolderFrame>
  );
}

function ListTail({ list, hrefOf }: { list: NoteList; hrefOf: HrefOf }): ReactNode {
  return (
    <>
      <DeletedGroup notes={list.notes} hrefOf={hrefOf} shared />
      <UsageLine usage={list.usage} />
    </>
  );
}

interface HeaderProps {
  store: MemoryStore;
  owner: string | null;
  admin: boolean;
  actions: ReactNode;
}

function StoreHeader({ store, owner, admin, actions }: HeaderProps): ReactNode {
  return (
    <HeaderFrame>
      <PageHeader crumbs={storeCrumbs(store.id, store.name)} title={store.name} subtitle={storeHeaderLine(store, owner)} action={admin ? actions : undefined} />
      {pathLines(store, owner).map((line) => <Text key={line} size="md" color="secondary">{line}</Text>)}
      <MemberLine place={storePlace(store.id, store.name)} admin={admin} />
    </HeaderFrame>
  );
}

function StoreView({ store, list, path, stores, servers }: ViewProps): ReactNode {
  const admin = isAdmin();
  const hrefOf = storeHrefOf(store.id);
  const root = path === '';
  return (
    <Groups>
      <StoreHeader store={store} owner={ownerName(store, servers)} admin={admin} actions={<StoreActions store={store} />} />
      <Notes id={store.id} list={list} path={path} hrefOf={hrefOf} admin={admin} />
      {root ? <StoreAgents store={store} stores={stores} admin={admin} /> : null}
      {root && admin ? <People item={{ kind: 'memory', id: store.id }} name={store.name} /> : null}
      {root ? <ListTail list={list} hrefOf={hrefOf} /> : null}
    </Groups>
  );
}

interface PendingProps {
  id: string;
  store: MemoryStore | null;
  servers: readonly Server[] | undefined;
}

interface HeaderGuess {
  lead: string | null;
  paths: string[];
}

function headerGuess(id: string, servers: readonly Server[] | undefined): HeaderGuess {
  if (servers === undefined) return { lead: null, paths: pathLines({ slug: SLUG_SAMPLE }, OWNER_SAMPLE) };
  const agent = servers.find((server) => server.id === id);
  if (agent === undefined) return { lead: null, paths: pathLines({ slug: SLUG_SAMPLE }) };
  const owner = serverLabel(agent);
  return { lead: storeHeaderLine({ description: '' }, owner), paths: pathLines({ slug: agent.slug ?? SLUG_SAMPLE }, owner) };
}

function HeaderPending({ id, store, servers }: PendingProps): ReactNode {
  const admin = isAdmin();
  const actions = <StoreActionsPending id={id} />;
  if (store !== null) return <StoreHeader store={store} owner={ownerName(store, servers)} admin={admin} actions={actions} />;
  const guess = headerGuess(id, servers);
  const lead = guess.lead === null ? <SkeletonText size="xs" width={LEAD_PENDING} /> : <SkeletonText size="xs" sample={guess.lead} numberOfLines={2} />;
  return (
    <HeaderFrame>
      <PageHeader crumbs={storeCrumbs(id, '')} title={<PageTitleSkeleton width={TITLE_PENDING} />} subtitle={lead} action={admin ? actions : undefined} />
      {guess.paths.map((line) => <SkeletonText key={line} size="md" sample={line} />)}
      <MemberLine place={storePlace(id, '')} admin={admin} />
    </HeaderFrame>
  );
}

function useStoresOf(): MemoryStore[] | undefined {
  const stores = useMemoryStoresQuery().data;
  return Array.isArray(stores) ? stores : undefined;
}

function NotesPending({ id, store, list, path }: Omit<PendingProps, 'servers'> & { list: NoteList | undefined; path: string }): ReactNode {
  const admin = isAdmin();
  const hrefOf = storeHrefOf(id);
  if (list !== undefined) return <Notes id={id} list={list} path={path} hrefOf={hrefOf} admin={admin} />;
  if (path === '' && store?.notes === 0) return <NoNotes id={id} admin={admin} />;
  return (
    <FolderFrame path={path} hrefOf={hrefOf}>
      <FolderRowsSkeleton rows={path === '' ? store?.notes : undefined} />
    </FolderFrame>
  );
}

function RootPending({ id, store, stores, servers, list }: PendingProps & { stores: MemoryStore[] | undefined; list: NoteList | undefined }): ReactNode {
  const admin = isAdmin();
  return (
    <>
      <StoreAgentsSkeleton id={id} store={store} stores={stores} servers={servers} admin={admin} />
      {admin ? <PeopleSkeleton kind="memory" /> : null}
      {list === undefined ? null : <ListTail list={list} hrefOf={storeHrefOf(id)} />}
    </>
  );
}

function Pending({ id, file, servers }: Omit<PendingProps, 'store'> & { file: string | null }): ReactNode {
  const stores = useStoresOf();
  const store = stores?.find((row) => row.id === id) ?? null;
  const list = useNoteListQuery(storePlace(id, store?.name ?? '')).data;
  if (isNoteFile(file)) return <NotePending place={storePlace(id, store?.name ?? '')} path={file} />;
  const path = file ?? '';
  return (
    <Groups>
      <HeaderPending id={id} store={store} servers={servers} />
      <NotesPending id={id} store={store} list={list} path={path} />
      {path === '' ? <RootPending id={id} store={store} stores={stores} servers={servers} list={list} /> : null}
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
  if (state.kind === 'pending' || isPending(servers)) return <Pending id={id} file={file} servers={servers.data} />;
  const { store, stores, list } = state;
  if (isNoteFile(file)) return <MemoryNotePage place={storePlace(store.id, store.name)} path={file} />;
  return <StoreView store={store} list={list} path={file ?? ''} stores={stores} servers={servers.data} />;
}

export function StorePage({ id, file }: { id: string; file: string | null }): ReactNode {
  const scope = useConnectorScope();
  return <Body key={`${String(scope)}:${id}`} id={id} file={file} />;
}
