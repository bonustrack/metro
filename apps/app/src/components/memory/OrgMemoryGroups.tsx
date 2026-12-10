import { type ReactNode } from 'react';
import { Text } from '@stage-labs/kit/react-native/text';
import type { MemoryStore } from '@metro-labs/client/api/memory-stores';
import type { AgentMemoryUsage, OrgMemoryActivity } from '@metro-labs/client/api/memory-usage';
import type { Server } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { AgentFaceSkeleton } from '../connectors/AgentFace.js';
import { noteTitle } from '../memory-tree.js';
import { Dimmed } from '../skills/UsageParts.js';
import { Group, Groups } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { storeTarget } from '../../lib/memory-place.js';
import { NONE_QUIET, QUIET_NOTE, quietStep, readsWords } from '../../lib/memory-usage.js';
import { agentNameOf, mostReadLine, notReadShown, quietAgents, quietValue } from '../../lib/org-memory.js';

interface GroupsProps {
  usage: OrgMemoryActivity;
  servers: readonly Server[] | undefined;
}

interface RowShape {
  title: number;
  subtitle: number;
  value: number;
}

type Shapes = readonly [RowShape, ...RowShape[]];

const MOST_READ_SHOWN = 10;
const QUIET_GUESS = 3;

const MOST_READ_PENDING: Shapes = [
  { title: 72, subtitle: 184, value: 56 },
  { title: 104, subtitle: 168, value: 52 },
  { title: 56, subtitle: 196, value: 48 },
  { title: 88, subtitle: 176, value: 56 },
];

const QUIET_PENDING: Shapes = [
  { title: 56, subtitle: 204, value: 56 },
  { title: 48, subtitle: 156, value: 48 },
  { title: 64, subtitle: 180, value: 56 },
];

const collectionHref = (agent: string, path = ''): string => routeHash(storeTarget(agent, path));

export function AgentPicture({ agent, servers }: { agent: string; servers: readonly Server[] | undefined }): ReactNode {
  const server = servers?.find((one) => one.id === agent);
  return <AgentAvatar seed={server?.host ?? agent} src={server?.avatar ?? null} size={AVATAR_SIZE.row} />;
}

function AgentRow({ agent, servers, subtitle, value }: { agent: AgentMemoryUsage; servers: readonly Server[] | undefined; subtitle: string; value: string }): ReactNode {
  return <Item title={agentNameOf(agent, servers)} subtitle={subtitle} value={value} leading={<AgentPicture agent={agent.id} servers={servers} />} href={collectionHref(agent.id)} />;
}

function MostReadFrame({ children }: { children: ReactNode }): ReactNode {
  return <Group label="Most read">{children}</Group>;
}

function NotReadFrame({ children }: { children: ReactNode }): ReactNode {
  return (
    <Group label="Not read" note={QUIET_NOTE}>
      {children}
    </Group>
  );
}

function ReadsFrame({ dim, children }: { dim: boolean; children: ReactNode }): ReactNode {
  return (
    <Dimmed dim={dim}>
      <Groups>{children}</Groups>
    </Dimmed>
  );
}

function MostRead({ usage, servers }: GroupsProps): ReactNode {
  if (usage.mostRead.length === 0) return null;
  const nameOf = (id: string): string => agentNameOf(usage.agents.find((agent) => agent.id === id) ?? { id, name: null }, servers);
  return (
    <MostReadFrame>
      {usage.mostRead.map((note) => (
        <Item
          key={note.note}
          title={noteTitle(note.path)}
          subtitle={mostReadLine(note, nameOf(note.agent))}
          value={readsWords(note.reads)}
          leading={<AgentPicture agent={note.agent} servers={servers} />}
          href={collectionHref(note.agent, note.path)}
        />
      ))}
    </MostReadFrame>
  );
}

function NotRead({ usage, servers }: GroupsProps): ReactNode {
  if (!notReadShown(usage)) return null;
  const rows = quietAgents(usage);
  return (
    <NotReadFrame>
      {rows.length === 0 ? (
        <Text size="md" color="secondary">
          {NONE_QUIET}
        </Text>
      ) : (
        rows.map((row) => <AgentRow key={row.agent.id} agent={row.agent} servers={servers} subtitle={row.line} value={quietValue(row)} />)
      )}
    </NotReadFrame>
  );
}

export function ReadGroups({ usage, servers, dim }: GroupsProps & { dim: boolean }): ReactNode {
  if (usage.mostRead.length === 0 && !notReadShown(usage)) return null;
  return (
    <ReadsFrame dim={dim}>
      <MostRead usage={usage} servers={servers} />
      <NotRead usage={usage} servers={servers} />
    </ReadsFrame>
  );
}

type Stores = MemoryStore[] | null | undefined;

function mostReadRows(usage: OrgMemoryActivity | undefined, stores: Stores): number {
  if (usage !== undefined) return usage.mostRead.length;
  if (!Array.isArray(stores)) return MOST_READ_SHOWN;
  return Math.min(MOST_READ_SHOWN, stores.reduce((total, store) => total + store.notes, 0));
}

const anyQuietYet = (now: number): boolean => quietStep({ lastReadAt: null, addedAt: null }, now) !== null;

function quietRows(usage: OrgMemoryActivity | undefined, stores: Stores, now: number): number {
  if (usage !== undefined) return quietAgents(usage).length;
  if (!anyQuietYet(now)) return 0;
  return Array.isArray(stores) ? stores.filter((store) => store.ownAgent !== null && store.notes > 0).length : QUIET_GUESS;
}

function ReadRowsSkeleton({ shapes, rows }: { shapes: Shapes; rows: number }): ReactNode {
  return (
    <Skeleton>
      {Array.from({ length: rows }, (_, at) => {
        const shape = shapes[at % shapes.length] ?? shapes[0];
        return <ItemSkeleton key={at} title={shape.title} subtitle={shape.subtitle} value={shape.value} leading={<AgentFaceSkeleton />} chevron />;
      })}
    </Skeleton>
  );
}

function NotReadSkeleton({ rows }: { rows: number }): ReactNode {
  return (
    <NotReadFrame>
      {rows === 0 ? (
        <Skeleton>
          <SkeletonText size="md" sample={NONE_QUIET} />
        </Skeleton>
      ) : (
        <ReadRowsSkeleton shapes={QUIET_PENDING} rows={rows} />
      )}
    </NotReadFrame>
  );
}

export function ReadGroupsSkeleton({ usage, stores }: { usage: OrgMemoryActivity | undefined; stores: Stores }): ReactNode {
  const most = mostReadRows(usage, stores);
  const quiet = usage === undefined || notReadShown(usage);
  if (most === 0 && !quiet) return null;
  return (
    <ReadsFrame dim={false}>
      {most === 0 ? null : (
        <MostReadFrame>
          <ReadRowsSkeleton shapes={MOST_READ_PENDING} rows={most} />
        </MostReadFrame>
      )}
      {quiet ? <NotReadSkeleton rows={quietRows(usage, stores, Date.now())} /> : null}
    </ReadsFrame>
  );
}
