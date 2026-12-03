import type { ConnectionRow, Provider } from '@metro-labs/client/api/model';
import { pickRows, providerLabel } from '@metro-labs/client/api/providers';
import { nameIn } from '../components/AgentModel.js';
import type { ModelChoice } from './chat-choice.js';
import type { ListRead } from './model-lists.js';

export const SEARCH_FROM = 12;

export interface Tab {
  id: string;
  provider: Provider;
  title: string;
  detail: string | null;
  zdr: boolean;
}

export interface MenuRow {
  account: string;
  id: string;
  name: string;
  selected: boolean;
}

export type Pane = { kind: 'loading' } | { kind: 'failed' } | { kind: 'models'; rows: MenuRow[] };

export interface MenuGroup {
  tab: Tab;
  pane: Pane;
}

export interface ReadyMenu {
  state: 'ready';
  tabs: Tab[];
  tab: string | null;
  searching: boolean;
  searchable: boolean;
  groups: MenuGroup[];
  rows: MenuRow[];
  noMatch: boolean;
}

export type ModelMenu = { state: 'loading' } | { state: 'failed' } | ReadyMenu;

export interface MenuInput {
  connections: ConnectionRow[] | undefined;
  failed: boolean;
  lists: ReadonlyMap<string, ListRead>;
  pick: ModelChoice;
  query: string;
  tab: string | null;
  route: string | null;
}

export const usableAccounts = (connections: readonly ConnectionRow[]): ConnectionRow[] => connections.filter((c) => !c.signedOut);

const titleOf = (conn: ConnectionRow): string => (conn.label.trim() === '' ? providerLabel(conn.provider) : conn.label.trim());

function detailOf(conn: ConnectionRow, at: number, twins: ConnectionRow[]): string {
  const own = conn.account ?? conn.plan;
  const sameDetail = twins.filter((twin) => (twin.account ?? twin.plan) === own).length > 1;
  return own !== null && !sameDetail ? own : `Account ${String(at + 1)}`;
}

function tabOf(conn: ConnectionRow, accounts: readonly ConnectionRow[]): Tab {
  const twins = accounts.filter((other) => titleOf(other) === titleOf(conn));
  const detail = twins.length > 1 ? detailOf(conn, twins.indexOf(conn), twins) : null;
  return { id: conn.id, provider: conn.provider, title: titleOf(conn), detail, zdr: conn.zdr };
}

export function tabsOf(connections: readonly ConnectionRow[]): Tab[] {
  const accounts = usableAccounts(connections);
  return accounts.map((conn) => tabOf(conn, accounts));
}

export function openTab(tabs: readonly Tab[], pick: ModelChoice, route: string | null): string | null {
  const known = (id: string | null | undefined): id is string => tabs.some((tab) => tab.id === id);
  if (known(pick?.connection)) return pick.connection;
  if (known(route)) return route;
  return tabs[0]?.id ?? null;
}

function paneOf(conn: ConnectionRow, read: ListRead | undefined, input: MenuInput): Pane {
  if (read?.failed === true) return { kind: 'failed' };
  if (read?.data === undefined) return { kind: 'loading' };
  const current = input.pick?.connection === conn.id ? input.pick.model : '';
  const rows = pickRows({ models: read.data, connection: conn, query: input.query.trim(), current }).map((row) => ({ account: conn.id, id: row.id, name: nameIn([row], row.id), selected: row.current }));
  return { kind: 'models', rows };
}

const listed = (lists: ReadonlyMap<string, ListRead>): number => [...lists.values()].reduce((sum, read) => sum + (read.data?.length ?? 0), 0);

const rowsOf = (groups: readonly MenuGroup[]): MenuRow[] => groups.flatMap((group) => (group.pane.kind === 'models' ? group.pane.rows : []));

const matched = (group: MenuGroup): boolean => group.pane.kind !== 'models' || group.pane.rows.length > 0;

export function modelMenu(input: MenuInput): ModelMenu {
  if (input.failed) return { state: 'failed' };
  if (input.connections === undefined) return { state: 'loading' };
  const tabs = tabsOf(input.connections);
  const tab = tabs.some((t) => t.id === input.tab) ? input.tab : openTab(tabs, input.pick, input.route);
  const searching = input.query.trim() !== '';
  const accounts = usableAccounts(input.connections);
  const all = accounts.map((conn) => ({ tab: tabOf(conn, accounts), pane: paneOf(conn, input.lists.get(conn.id), input) }));
  const groups = searching ? all.filter(matched) : all.filter((group) => group.tab.id === tab);
  const noMatch = searching && all.every((group) => !matched(group));
  return { state: 'ready', tabs, tab, searching, searchable: listed(input.lists) > SEARCH_FROM, groups, rows: rowsOf(groups), noMatch };
}

export const firstAt = (menu: ReadyMenu): number => menu.rows.findIndex((row) => row.selected) + 1;

export type MenuMove = { kind: 'move'; tab: string | null; at: number } | { kind: 'pick'; pick: ModelChoice } | { kind: 'close' };

function tabMove(menu: ReadyMenu, by: number): MenuMove | null {
  if (menu.searching || menu.tabs.length === 0) return null;
  const now = menu.tabs.findIndex((tab) => tab.id === menu.tab);
  const next = menu.tabs[Math.min(menu.tabs.length - 1, Math.max(0, now + by))];
  return next === undefined ? null : { kind: 'move', tab: next.id, at: 1 };
}

function picked(menu: ReadyMenu, at: number): MenuMove {
  const row = at === 0 ? undefined : menu.rows[at - 1];
  return { kind: 'pick', pick: row === undefined ? null : { connection: row.account, model: row.id } };
}

const STEPS: Record<string, (menu: ReadyMenu, at: number) => MenuMove | null> = {
  ArrowDown: (menu, at) => ({ kind: 'move', tab: menu.tab, at: Math.min(at + 1, menu.rows.length) }),
  ArrowUp: (menu, at) => ({ kind: 'move', tab: menu.tab, at: Math.max(at - 1, 0) }),
  ArrowLeft: (menu) => tabMove(menu, -1),
  ArrowRight: (menu) => tabMove(menu, 1),
  Enter: picked,
  Escape: () => ({ kind: 'close' }),
};

export function menuStep(menu: ReadyMenu, at: number, key: string): MenuMove | null {
  const step = STEPS[key];
  return step === undefined ? null : step(menu, Math.min(Math.max(at, 0), menu.rows.length));
}

export const defaultItem = (route: string | null): string => (route === null ? 'Default' : `Default: ${route}`);
