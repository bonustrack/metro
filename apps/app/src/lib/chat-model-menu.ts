import type { ChatModel } from '@metro-labs/core/chat';
import type { ConnectionRow, ModelSettings } from '@metro-labs/client/api/model';
import type { ModelOption } from '@metro-labs/client/api/model-options';
import type { EffortLevel } from '@metro-labs/client/api/model-route';
import { pickRows, providerLabel, zdrOn, type PickRow } from '@metro-labs/client/api/providers';
import { nameIn } from '../components/AgentModel.js';
import { sameModel, type ModelChoice } from './chat-choice.js';
import { effortStep, type EffortChoice } from './chat-effort.js';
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
  head: boolean;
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
  start: number | null;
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

function rowsOf(conn: ConnectionRow, models: ModelOption[], input: MenuInput): MenuRow[] {
  const chosen = input.pick ?? input.route;
  const current = chosen?.connection === conn.id ? chosen.model : '';
  const main = input.route?.connection === conn.id ? input.route.model : null;
  const favorite = (id: string): boolean => input.favorites?.some((one) => one.connection === conn.id && one.model === id) === true;
  return pickRows({ models, connection: conn, query: input.query.trim(), current }).map((model) => menuRow(conn.id, model, model.id === main, favorite(model.id)));
}

function paneOf(conn: ConnectionRow, read: ListRead | undefined, input: MenuInput): Pane {
  if (read?.failed === true) return { kind: 'failed' };
  if (read?.data === undefined) return { kind: 'loading' };
  return { kind: 'models', rows: rowsOf(conn, read.data, input) };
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

function startOf(searching: boolean, rows: MenuRow[]): number | null {
  const at = searching ? 0 : rows.findIndex((row) => row.selected);
  return at === -1 || rows.length === 0 ? null : at;
}

function groupsOf(input: MenuInput, accounts: readonly ConnectionRow[], zdrOnly: boolean): MenuGroup[] {
  return accounts.flatMap((conn) => {
    const account = accountOf(conn, accounts);
    return zdrOnly && !account.zdr ? [] : [{ account, head: accounts.length > 1 || account.zdr, pane: paneOf(conn, input.lists.get(conn.id), input) }];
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
  if (route === null || name === null || hidden(input, route, zdrOnly) || listedOrLoading(groups, route)) return null;
  const selected = input.pick === null || sameModel(input.pick, route);
  return { account: route.connection, id: route.model, name, context: '', main: true, selected, label: `${name}, Default`, favorite: false, from: null };
}

function favoritePane(favorites: readonly ChatModel[], groups: readonly MenuGroup[]): Pane | null {
  const rows: MenuRow[] = [];
  for (const favorite of favorites) {
    const group = groups.find((one) => one.account.id === favorite.connection);
    if (group?.pane.kind === 'loading') return LOADING;
    const row = group?.pane.kind === 'models' ? group.pane.rows.find((one) => one.id === favorite.model) : undefined;
    if (group !== undefined && row !== undefined) rows.push({ ...row, from: group.head ? accountName(group.account) : null });
  }
  return rows.length === 0 ? null : { kind: 'models', rows };
}

function withoutFavorites(groups: readonly MenuGroup[]): MenuGroup[] {
  return groups.flatMap((group) => {
    if (group.pane.kind !== 'models' || !group.pane.rows.some((row) => row.favorite)) return [group];
    const rows = group.pane.rows.filter((row) => !row.favorite);
    return rows.length === 0 ? [] : [{ ...group, pane: { kind: 'models', rows } }];
  });
}

type Sections = Found & Pick<ModelMenu, 'favorites'>;

function sectionsOf(favorites: readonly ChatModel[] | null, all: MenuGroup[], searching: boolean): Sections {
  if (searching) return { ...searched(all), favorites: null };
  const pane = favorites === null ? null : favoritePane(favorites, all);
  return { groups: pane === null ? all : withoutFavorites(all), noMatch: false, favorites: pane };
}

export function modelMenu(input: MenuInput): ModelMenu {
  const accounts = usableAccounts(input.connections);
  const zdrFilter = accounts.some(zdrOn) && !accounts.every(zdrOn);
  const zdrOnly = input.zdrOnly && zdrFilter;
  const listed = groupsOf(input, accounts, zdrOnly);
  const all = input.favorites === null ? listed.map((group) => ({ ...group, pane: LOADING })) : listed;
  const searching = input.query.trim() !== '';
  const found = sectionsOf(input.favorites, all, searching);
  const lead = searching || accounts.length === 0 ? null : leadOf(input, all, zdrOnly);
  const rows = [...paneRows(found.favorites), ...(lead === null ? [] : [lead]), ...rowsIn(found.groups)];
  return { ...found, lead, rows, searching, noAccount: accounts.length === 0, zdrFilter, start: startOf(searching, rows) };
}

export const leadAt = (menu: ModelMenu): number => paneRows(menu.favorites).length;

export const offsetOf = (menu: ModelMenu, index: number): number =>
  menu.groups.slice(0, index).reduce((sum, group) => sum + paneRows(group.pane).length, leadAt(menu) + (menu.lead === null ? 0 : 1));

export const rowChoice = (row: MenuRow): ModelChoice => (row.main ? null : { connection: row.account, model: row.id });

export const rowModel = (row: MenuRow): ChatModel => ({ connection: row.account, model: row.id });

export type LevelsView = 'none' | 'flyout' | 'page';

export interface KeyState {
  menu: ModelMenu | null;
  at: number | null;
  effort: EffortChoice;
  main: EffortLevel | null;
  fixed: boolean;
  levels: LevelsView;
}

type ChoiceMove = { kind: 'move'; at: number } | { kind: 'pick'; row: MenuRow } | { kind: 'effort'; effort: EffortChoice } | { kind: 'back' } | { kind: 'close' };

const EFFORT_KEYS: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };

const ROW_KEYS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

function moved(menu: ModelMenu, at: number | null, by: number): ChoiceMove | null {
  if (menu.rows.length === 0) return null;
  return { kind: 'move', at: at === null ? 0 : Math.min(menu.rows.length - 1, Math.max(0, at + by)) };
}

function entered(menu: ModelMenu | null, at: number | null): ChoiceMove {
  const row = at === null ? undefined : menu?.rows[at];
  return row === undefined ? { kind: 'close' } : { kind: 'pick', row };
}

export function choiceStep(state: KeyState, key: string): ChoiceMove | null {
  const effortBy = EFFORT_KEYS[key];
  if (effortBy !== undefined) return state.fixed ? null : { kind: 'effort', effort: effortStep(state.effort, effortBy, state.main) };
  if (key === 'Escape') return state.levels === 'none' ? { kind: 'close' } : { kind: 'back' };
  const page = state.levels === 'page';
  if (key === 'Enter') return page ? { kind: 'close' } : entered(state.menu, state.at);
  const rowBy = ROW_KEYS[key];
  return rowBy === undefined || page || state.menu === null ? null : moved(state.menu, state.at, rowBy);
}

export type RowKey = Pick<MenuRow, 'account' | 'id'>;

export function cursorAt(menu: ModelMenu | null, key: RowKey | null): number | null {
  if (menu === null) return null;
  const at = key === null ? -1 : menu.rows.findIndex((row) => row.account === key.account && row.id === key.id);
  return at === -1 ? menu.start : at;
}
