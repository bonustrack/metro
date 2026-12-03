import type { ConnectionRow, Provider } from '@metro-labs/client/api/model';
import { pickRows } from '@metro-labs/client/api/providers';
import { nameIn } from '../components/AgentModel.js';
import type { ModelChoice } from './chat-choice.js';
import type { ListRead } from './model-queries.js';

export const SEARCH_FROM = 12;

export interface MenuRow {
  id: string;
  name: string;
  selected: boolean;
}

interface GroupHead {
  id: string;
  provider: Provider;
  label: string;
}

export type MenuGroup = GroupHead & ({ kind: 'loading' } | { kind: 'failed' } | { kind: 'models'; rows: MenuRow[] });

export type ModelMenu = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; groups: MenuGroup[]; searchable: boolean; noMatch: boolean };

export interface MenuInput {
  connections: ConnectionRow[] | undefined;
  orgFailed: boolean;
  lists: ReadonlyMap<string, ListRead>;
  pick: ModelChoice;
  query: string;
}

export const usableAccounts = (connections: readonly ConnectionRow[]): ConnectionRow[] => connections.filter((c) => !c.signedOut);

function groupOf(conn: ConnectionRow, read: ListRead | undefined, input: MenuInput): MenuGroup {
  const head: GroupHead = { id: conn.id, provider: conn.provider, label: conn.label === '' ? conn.provider : conn.label };
  if (read?.failed === true) return { ...head, kind: 'failed' };
  if (read?.data === undefined) return { ...head, kind: 'loading' };
  const current = input.pick?.connection === conn.id ? input.pick.model : '';
  const rows = pickRows({ models: read.data, connection: conn, query: input.query.trim(), current }).map((row) => ({ id: row.id, name: nameIn([row], row.id), selected: row.current }));
  return { ...head, kind: 'models', rows };
}

const listed = (lists: ReadonlyMap<string, ListRead>): number => [...lists.values()].reduce((sum, read) => sum + (read.data?.length ?? 0), 0);

export function modelMenu(input: MenuInput): ModelMenu {
  if (input.orgFailed) return { state: 'failed' };
  if (input.connections === undefined) return { state: 'loading' };
  const searching = input.query.trim() !== '';
  const groups = usableAccounts(input.connections).map((conn) => groupOf(conn, input.lists.get(conn.id), input));
  const shown = searching ? groups.filter((group) => group.kind !== 'models' || group.rows.length > 0) : groups;
  const noMatch = searching && groups.every((group) => group.kind === 'models' && group.rows.length === 0);
  return { state: 'ready', groups: shown, searchable: listed(input.lists) > SEARCH_FROM, noMatch };
}

export const defaultItem = (route: string | null): string => (route === null ? 'Default' : `Default: ${route}`);
