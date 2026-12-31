import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import type { ConnectorIcon } from '@metro-labs/core/brands';
import { isRecord } from '@metro-labs/core/is-record';
import { deliversByWebhook, type RemoteEvent, type RemoteTool } from '@metro-labs/http/connector-tools';
import { EVENT_NAME_RE } from '@metro-labs/http/mcp-events';
import type { Database } from './database.js';
import { connectors, connectorTools } from './schema.js';

const FAILURE_MAX = 1000;
const CODE_MAX = 32;

export interface ToolFailure {
  code: string;
  message: string;
}

export interface ToolListing {
  tools: RemoteTool[] | null;
  icons: ConnectorIcon[];
  events: RemoteEvent[];
  listedAt: number;
  failure: ToolFailure | null;
  failedAt: number;
}

export type SavedListing = Omit<ToolListing, 'events'> & { events: RemoteEvent[] | null };

const isEvent = (value: unknown): value is RemoteEvent =>
  isRecord(value) && typeof value.name === 'string' && EVENT_NAME_RE.test(value.name) && typeof value.title === 'string' && typeof value.description === 'string'
  && Array.isArray(value.delivery) && value.delivery.every((mode) => typeof mode === 'string') && (value.sender === undefined || (isRecord(value.sender) && typeof value.sender.id === 'string'));

const isTool = (value: unknown): value is RemoteTool =>
  isRecord(value) && typeof value.name === 'string' && typeof value.title === 'string' && typeof value.description === 'string' && typeof value.readOnly === 'boolean';

const isIcon = (value: unknown): value is ConnectorIcon => isRecord(value) && typeof value.src === 'string' && value.src.startsWith('https://');

function listOf<T>(text: string | null, valid: (value: unknown) => value is T): T[] | null {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) && parsed.every(valid) ? parsed : null;
  } catch {
    return null;
  }
}

function listingOf(row: typeof connectorTools.$inferSelect): ToolListing {
  const tools = listOf(row.tools, isTool);
  const failure = row.failureCode === null || row.failure === null ? null : { code: row.failureCode, message: row.failure };
  return { tools, icons: listOf(row.icons, isIcon) ?? [], events: listOf(row.events, isEvent) ?? [], listedAt: tools === null ? 0 : (row.listedAt ?? 0), failure, failedAt: failure === null ? 0 : (row.failedAt ?? 0) };
}

export async function readToolListings(db: Database, connectors: string[]): Promise<Map<string, ToolListing>> {
  if (connectors.length === 0) return new Map();
  const rows = await db.select().from(connectorTools).where(inArray(connectorTools.connector, connectors));
  return new Map(rows.map((row) => [row.connector, listingOf(row)]));
}

export async function saveToolListing(db: Database, connector: string, listing: SavedListing): Promise<void> {
  const failure = listing.failure === null ? { failureCode: null, failure: null, failedAt: null } : { failureCode: listing.failure.code.slice(0, CODE_MAX), failure: listing.failure.message.slice(0, FAILURE_MAX), failedAt: listing.failedAt };
  const tools = listing.tools === null ? { tools: null, icons: null, listedAt: null } : { tools: JSON.stringify(listing.tools), icons: JSON.stringify(listing.icons), listedAt: listing.listedAt };
  const events = listing.tools === null || listing.events === null ? {} : { events: JSON.stringify(listing.events) };
  await db.insert(connectorTools).values({ connector, ...tools, ...events, ...failure }).onConflictDoUpdate({ target: connectorTools.connector, set: { ...tools, ...events, ...failure } });
}

export type ToolTitles = (connectors: readonly string[]) => Promise<Map<string, ReadonlyMap<string, string>>>;

const TITLES_KEPT = 500;

interface KeptTitles {
  listedAt: number;
  titles: ReadonlyMap<string, string>;
}

const titlesOf = (text: string | null): ReadonlyMap<string, string> => new Map((listOf(text, isTool) ?? []).map((tool) => [tool.name, tool.title]));

export function toolTitleReader(db: () => Database): ToolTitles {
  const kept = new Map<string, KeptTitles>();
  const keep = (connector: string, entry: KeptTitles): void => {
    kept.delete(connector);
    kept.set(connector, entry);
    for (const oldest of kept.keys()) {
      if (kept.size <= TITLES_KEPT) break;
      kept.delete(oldest);
    }
  };
  return async (wanted) => {
    const ids = [...new Set(wanted)];
    if (ids.length === 0) return new Map();
    const stamps = await db().select({ connector: connectorTools.connector, listedAt: connectorTools.listedAt }).from(connectorTools).where(inArray(connectorTools.connector, ids));
    const stale = stamps.filter((row) => kept.get(row.connector)?.listedAt !== (row.listedAt ?? 0)).map((row) => row.connector);
    if (stale.length > 0) {
      const rows = await db().select({ connector: connectorTools.connector, tools: connectorTools.tools, listedAt: connectorTools.listedAt }).from(connectorTools).where(inArray(connectorTools.connector, stale));
      for (const row of rows) keep(row.connector, { listedAt: row.listedAt ?? 0, titles: titlesOf(row.tools) });
    }
    return new Map(stamps.flatMap((row) => {
      const titles = kept.get(row.connector)?.titles;
      return titles === undefined ? [] : [[row.connector, titles] as const];
    }));
  };
}

function askedByReading(event: RemoteEvent, tools: RemoteTool[]): RemoteEvent {
  if (event.sender?.profile === undefined) return event;
  const { profile, ...sender } = event.sender;
  return { ...event, sender: tools.some((tool) => tool.name === profile.tool && tool.readOnly) ? { ...sender, profile } : sender };
}

export async function readOfferedEvents(db: Database, connectors: string[]): Promise<Map<string, RemoteEvent[]>> {
  if (connectors.length === 0) return new Map();
  const rows = await db.select({ connector: connectorTools.connector, events: connectorTools.events, tools: connectorTools.tools }).from(connectorTools).where(inArray(connectorTools.connector, connectors));
  return new Map(rows.map((row) => [row.connector, (listOf(row.events, isEvent) ?? []).filter(deliversByWebhook).map((event) => askedByReading(event, listOf(row.tools, isTool) ?? []))]));
}

export async function declaredIcons(db: Database, origin: string): Promise<ConnectorIcon[]> {
  const row = (
    await db
      .select({ icons: connectorTools.icons })
      .from(connectorTools)
      .innerJoin(connectors, eq(connectors.id, connectorTools.connector))
      .where(and(eq(connectors.url, origin), isNotNull(connectorTools.icons)))
      .orderBy(desc(connectorTools.listedAt))
      .limit(1)
  )[0];
  return listOf(row?.icons ?? null, isIcon) ?? [];
}
