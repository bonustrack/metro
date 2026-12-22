import type { ChatModel } from '@metro-labs/core/chat';
import type { ConnectionRow, ModelSettings } from '@metro-labs/client/api/model';
import type { ModelOption } from '@metro-labs/client/api/model-options';
import { pickRows, providerLabel, zdrOn, type PickRow } from '@metro-labs/client/api/providers';
import { nameIn } from '../components/AgentModel.js';
import { sameModel, type ModelChoice } from './chat-choice.js';
import type { ListRead } from './model-lists.js';

export interface Account {
  id: string;
  title: string;
  detail: string | null;
  zdr: boolean;
}

export interface MenuRow {
  account: string;
  id: string;
  name: string;
  context: string;
  main: boolean;
  selected: boolean;
  label: string;
  favorite: boolean;
  from: string | null;
}

export type Pane = { kind: 'loading' } | { kind: 'failed' } | { kind: 'models'; rows: MenuRow[] };

export interface MenuGroup {
  account: Account;
  pane: Pane;
}

export interface ModelMenu {
  favorites: Pane | null;
  lead: MenuRow | null;
  groups: MenuGroup[];
  rows: MenuRow[];
  searching: boolean;
  noMatch: boolean;
  noAccount: boolean;
  zdrFilter: boolean;
  count: number | null;
}

export interface MenuInput {
  connections: readonly ConnectionRow[];
  lists: ReadonlyMap<string, ListRead>;
  pick: ModelChoice;
  route: ChatModel | null;
  routeName: string | null;
  query: string;
  zdrOnly: boolean;
  favorites: readonly ChatModel[] | null;
}

export const usableAccounts = (connections: readonly ConnectionRow[]): ConnectionRow[] => connections.filter((c) => !c.signedOut);

export const chatConnections = (settings: Pick<ModelSettings, 'connections' | 'runner'>): ConnectionRow[] =>
  settings.runner === false ? settings.connections.filter((c) => c.provider !== 'gemini') : settings.connections;

export const withBoxRunner = (shared: ModelSettings | undefined, box: ModelSettings | undefined): ModelSettings | undefined =>
  shared === undefined ? box : { ...shared, runner: box?.runner ?? null };

const titleOf = (conn: ConnectionRow): string => (conn.label.trim() === '' ? providerLabel(conn.provider) : conn.label.trim());

function detailOf(conn: ConnectionRow, at: number, twins: ConnectionRow[]): string {
  const own = conn.account ?? conn.plan;
  const sameDetail = twins.filter((twin) => (twin.account ?? twin.plan) === own).length > 1;
  return own !== null && !sameDetail ? own : `Account ${String(at + 1)}`;
}

function accountOf(conn: ConnectionRow, accounts: readonly ConnectionRow[]): Account {
  const twins = accounts.filter((other) => titleOf(other) === titleOf(conn));
  const detail = twins.length > 1 ? detailOf(conn, twins.indexOf(conn), twins) : null;
  return { id: conn.id, title: titleOf(conn), detail, zdr: zdrOn(conn) };
}

export const accountName = (account: Account): string => (account.detail === null ? account.title : `${account.title} · ${account.detail}`);

const CONTEXT_WORD = ' context';

function sizeOf(context: string | undefined): string {
  if (context === undefined) return '';
  return context.endsWith(CONTEXT_WORD) ? context.slice(0, -CONTEXT_WORD.length) : context;
}

function menuRow(account: string, model: PickRow, main: boolean, favorite: boolean): MenuRow {
  const name = nameIn([model], model.id);
  const label = [name, main ? 'Default' : null, model.context ?? null].filter((part) => part !== null).join(', ');
  return { account, id: model.id, name, context: sizeOf(model.context), main, selected: model.current, label, favorite, from: null };
}

const wordsOf = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function rowsOf(conn: ConnectionRow, models: ModelOption[], input: MenuInput, account: Account): MenuRow[] {
  const chosen = input.pick ?? input.route;
  const current = chosen?.connection === conn.id ? chosen.model : '';
  const main = input.route?.connection === conn.id ? input.route.model : null;
  const favorite = (id: string): boolean => input.favorites?.some((one) => one.connection === conn.id && one.model === id) === true;
  const words = wordsOf(input.query).split(' ');
  const label = accountName(account);
  return pickRows({ models, connection: conn, query: '', current })
    .filter((model) => {
      const text = wordsOf(`${model.name} ${model.id} ${label}`);
      return words.every((word) => text.includes(word));
    })
    .map((model) => menuRow(conn.id, model, model.id === main, favorite(model.id)))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

function paneOf(conn: ConnectionRow, account: Account, input: MenuInput): Pane {
  const read = input.lists.get(conn.id);
  if (read?.failed === true) return { kind: 'failed' };
  if (read?.data === undefined) return { kind: 'loading' };
  return { kind: 'models', rows: rowsOf(conn, read.data, input, account) };
}

const paneRows = (pane: Pane | null): MenuRow[] => (pane?.kind === 'models' ? pane.rows : []);

const rowsIn = (groups: readonly MenuGroup[]): MenuRow[] => groups.flatMap((group) => paneRows(group.pane));

const matched = (group: MenuGroup): boolean => group.pane.kind !== 'models' || group.pane.rows.length > 0;

const LOADING: Pane = { kind: 'loading' };

type Found = Pick<ModelMenu, 'groups' | 'noMatch'>;

function searched(all: MenuGroup[]): Found {
  if (all.some((group) => group.pane.kind === 'loading')) return { groups: all.map((group) => ({ ...group, pane: LOADING })), noMatch: false };
  return { groups: all.filter(matched), noMatch: all.every((group) => !matched(group)) };
}

function groupsOf(input: MenuInput, accounts: readonly ConnectionRow[], zdrOnly: boolean): MenuGroup[] {
  return accounts.flatMap((conn) => {
    const account = accountOf(conn, accounts);
    if (zdrOnly && !account.zdr) return [];
    return [{ account, pane: input.favorites === null ? LOADING : paneOf(conn, account, input) }];
  });
}

function hidden(input: MenuInput, route: ChatModel, zdrOnly: boolean): boolean {
  const conn = input.connections.find((c) => c.id === route.connection);
  return zdrOnly && (conn === undefined || !zdrOn(conn));
}

function listedOrLoading(groups: readonly MenuGroup[], route: ChatModel): boolean {
  const pane = groups.find((group) => group.account.id === route.connection)?.pane;
  return pane?.kind === 'loading' || (pane?.kind === 'models' && pane.rows.some((row) => row.main));
}

function leadOf(input: MenuInput, groups: readonly MenuGroup[], zdrOnly: boolean): MenuRow | null {
  const { route, routeName: name } = input;
  if (groups.length === 0 || route === null || name === null || hidden(input, route, zdrOnly) || listedOrLoading(groups, route)) return null;
  const selected = input.pick === null || sameModel(input.pick, route);
  return { account: route.connection, id: route.model, name, context: '', main: true, selected, label: `${name}, Default`, favorite: false, from: null };
}

function favoritePane(favorites: readonly ChatModel[], groups: readonly MenuGroup[]): Pane | null {
  const rows: MenuRow[] = [];
  for (const favorite of favorites) {
    const group = groups.find((one) => one.account.id === favorite.connection);
    if (group?.pane.kind === 'loading') return LOADING;
    const row = group?.pane.kind === 'models' ? group.pane.rows.find((one) => one.id === favorite.model) : undefined;
    if (row !== undefined) rows.push(row);
  }
  return rows.length === 0 ? null : { kind: 'models', rows };
}

function withAccounts(rows: MenuRow[], groups: MenuGroup[]): void {
  const names = new Set<string>();
  const repeated = new Set<string>();
  for (const row of rows) {
    if (names.has(row.name)) repeated.add(row.name);
    names.add(row.name);
  }
  for (const group of groups) {
    for (const row of paneRows(group.pane)) {
      if (repeated.has(row.name)) row.from = accountName(group.account);
    }
  }
}

export function modelMenu(input: MenuInput): ModelMenu {
  const accounts = usableAccounts(input.connections);
  const zdrFilter = accounts.some(zdrOn) && !accounts.every(zdrOn);
  const zdrOnly = input.zdrOnly && zdrFilter;
  const all = groupsOf(input, accounts, zdrOnly);
  const searching = input.query.trim() !== '';
  const found = searching ? searched(all) : { groups: all, noMatch: false };
  const lead = searching ? null : leadOf(input, all, zdrOnly);
  const rows = [...(lead === null ? [] : [lead]), ...rowsIn(found.groups)];
  if (!searching) withAccounts(rows, found.groups);
  const favorites = searching || input.favorites === null ? null : favoritePane(input.favorites, all);
  const count = all.some((group) => group.pane.kind === 'loading') ? null : rows.length;
  return { ...found, favorites, lead, rows, searching, noAccount: accounts.length === 0, zdrFilter, count };
}

export const rowChoice = (row: MenuRow): ModelChoice => (row.main ? null : { connection: row.account, model: row.id });

export const rowModel = (row: MenuRow): ChatModel => ({ connection: row.account, model: row.id });
