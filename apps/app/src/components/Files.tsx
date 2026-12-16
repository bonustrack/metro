import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { fetchAgentPath, joinPath, pathSegments, type AgentPath, type FileEntry } from '@metro-labs/client/api/files';
import { sizeLabel, whenLabel } from '@metro-labs/client/api/when';
import { routeHash } from '@metro-labs/client/route';
import { type Selection } from '@metro-labs/client/selection';
import { Crumbs, EntryRow, EntryRowSkeleton, type Crumb } from './FolderBrowser.js';
import { Group, Groups } from './ui/Group.js';
import { LogBlock, LogBlockSkeleton } from './ui/LogBlock.js';
import { PageHeader } from './ui/PageHeader.js';
import { ErrorState } from './ui/ErrorState.js';
import { Skeleton, SkeletonText, type SkeletonWidth } from './ui/Skeleton.js';
import { StateBlock } from './ui/StateBlock.js';
import { useAgentName } from '../lib/agent-hooks.js';
import { queryError, useBoxQuery } from '../lib/queries.js';
import { useTechnicalDetails } from '../lib/technical.js';
import { useDocumentTitle } from '../lib/title.js';

interface FilesProps {
  machine: string;
  path: string;
}

type FolderAnswer = Extract<AgentPath, { kind: 'folder' }>;
type FileAnswer = Extract<AgentPath, { kind: 'file' }>;
type PendingCrumb = Crumb & { pending?: SkeletonWidth };

interface EntryPending {
  name: number;
  detail: number;
}

const GAP = 16;
const ROOT = 'Agent folder';
const FOLDERS = 'Folders';
const FILES = 'Files';
const FILE_NAME = /[^/.]\.[A-Za-z0-9]{1,8}$/;
const ROOT_PENDING = 74;
const FACTS_PENDING = 160;
const FOLDERS_PENDING: readonly EntryPending[] = [
  { name: 53, detail: 47 },
  { name: 76, detail: 67 },
  { name: 61, detail: 40 },
];
const FILES_PENDING: readonly EntryPending[] = [
  { name: 53, detail: 94 },
  { name: 61, detail: 114 },
];
const TEXT_PENDING = ['64%', '88%', '72%', '40%', '92%', '80%', '56%', '24%'] as const;

function crumbsOf(machine: string, root: string, path: string): Crumb[] {
  const parts = pathSegments(path);
  return [root, ...parts].map((label, at) => {
    const target: Selection = { kind: 'machine', id: machine, tab: 'files', path: parts.slice(0, at).join('/') };
    return { label, href: routeHash(target) };
  });
}

const detailOf = (entry: FileEntry): string => {
  const when = entry.modifiedAt === '' ? '' : whenLabel(entry.modifiedAt);
  if (entry.kind === 'folder') return when;
  if (entry.kind === 'other') return 'Link or special file';
  return when === '' ? sizeLabel(entry.bytes) : `${sizeLabel(entry.bytes)} · ${when}`;
};

function EntryGroup({ label, machine, answer, entries, note }: { label: string; machine: string; answer: FolderAnswer; entries: FileEntry[]; note?: string }): ReactNode {
  if (entries.length === 0) return null;
  const parent = answer.path.replace(/^\/+|\/+$/g, '');
  return (
    <Group label={label} note={note}>
      {entries.map((entry) => (
        <EntryRow key={entry.name} name={entry.name} detail={detailOf(entry)} folder={entry.kind === 'folder'} href={routeHash({ kind: 'machine', id: machine, tab: 'files', path: joinPath(parent, entry.name) })} />
      ))}
    </Group>
  );
}

function FolderList({ machine, answer }: { machine: string; answer: FolderAnswer }): ReactNode {
  if (answer.entries.length === 0) return <StateBlock icon="folder" title="Empty folder" text="Nothing in here yet." />;
  const more = answer.more ? 'Only the first 2,000 entries are shown.' : undefined;
  const files = answer.entries.filter((entry) => entry.kind !== 'folder');
  return (
    <Groups>
      <EntryGroup label={FOLDERS} machine={machine} answer={answer} entries={answer.entries.filter((entry) => entry.kind === 'folder')} note={files.length === 0 ? more : undefined} />
      <EntryGroup label={FILES} machine={machine} answer={answer} entries={files} note={more} />
    </Groups>
  );
}

function EntryGroupSkeleton({ label, rows }: { label: string; rows: readonly EntryPending[] }): ReactNode {
  return (
    <Group label={label}>
      <Skeleton>
        {rows.map((row) => <EntryRowSkeleton key={row.name} name={row.name} detail={row.detail} />)}
      </Skeleton>
    </Group>
  );
}

function FolderSkeleton(): ReactNode {
  return (
    <Groups>
      <EntryGroupSkeleton label={FOLDERS} rows={FOLDERS_PENDING} />
      <EntryGroupSkeleton label={FILES} rows={FILES_PENDING} />
    </Groups>
  );
}

function FileFrame({ path, facts, children }: { path: string; facts: ReactNode; children: ReactNode }): ReactNode {
  return (
    <Column gap={GAP}>
      <PageHeader title={pathSegments(path).pop() ?? path} subtitle={facts} />
      {children}
    </Column>
  );
}

function FileView({ answer }: { answer: FileAnswer }): ReactNode {
  const facts = `${sizeLabel(answer.bytes)}${answer.modifiedAt === '' ? '' : ` · changed ${whenLabel(answer.modifiedAt)}`}`;
  return (
    <FileFrame path={answer.path} facts={facts}>
      {answer.text === null ? (
        <StateBlock icon="documentText" title="Not a text file" text="It cannot be shown here." />
      ) : (
        <LogBlock text={answer.text} maxHeight={null} />
      )}
      {answer.truncated ? <Text size="xs" color="secondary">Only the first 256 KB are shown.</Text> : null}
    </FileFrame>
  );
}

function FileSkeleton({ path }: { path: string }): ReactNode {
  return (
    <FileFrame path={path} facts={<SkeletonText size="xs" width={FACTS_PENDING} />}>
      <Skeleton>
        <LogBlockSkeleton lines={TEXT_PENDING} />
      </Skeleton>
    </FileFrame>
  );
}

function Intro({ path }: { path: string }): ReactNode {
  const name = useAgentName();
  if (path !== '') return null;
  return (
    <Text size="xs" color="secondary">
      {`${name}’s own folder, as ${name} sees it. Metro’s files and the chat keys are not here.`}
    </Text>
  );
}

function Page({ path, crumbs, children }: { path: string; crumbs: Crumb[]; children: ReactNode }): ReactNode {
  return (
    <Column gap={GAP}>
      <Intro path={path} />
      <Crumbs crumbs={crumbs} />
      {children}
    </Column>
  );
}

function FilesSkeleton({ machine, path }: FilesProps): ReactNode {
  const crumbs = crumbsOf(machine, ROOT, path).map((crumb, at): PendingCrumb => (at === 0 ? { ...crumb, pending: ROOT_PENDING } : crumb));
  return (
    <Page path={path} crumbs={crumbs}>
      {FILE_NAME.test(path) ? <FileSkeleton path={path} /> : <FolderSkeleton />}
    </Page>
  );
}

export function Files({ machine, path }: FilesProps): ReactNode {
  const technical = useTechnicalDetails();
  const query = useBoxQuery(['agent-files', path], () => fetchAgentPath(path), { staleTime: 5_000, retry: false });
  useDocumentTitle('Files');
  if (query.data === undefined && query.error !== null) return <ErrorState title="Could not read that folder" text={queryError(query.error, 'The agent did not answer.')} onRetry={query.refetch} />;
  if (query.data === undefined) return <FilesSkeleton machine={machine} path={path} />;
  return (
    <Page path={path} crumbs={crumbsOf(machine, technical && query.data.root !== '' ? query.data.root : ROOT, path)}>
      {query.data.kind === 'folder' ? <FolderList machine={machine} answer={query.data} /> : <FileView answer={query.data} />}
    </Page>
  );
}
