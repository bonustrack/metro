import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ModelSettings } from '@metro-labs/client/api/model';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { routeSteps } from '@metro-labs/client/api/model-route';
import type { GatewayWindow } from '@metro-labs/client/api/gateway-usage';
import { Filters } from './ModelFilters.js';
import { ChoiceList } from './ChoiceList.js';
import { Effort, Header, LockedModel, ROW_PAD, SearchRow } from './MenuParts.js';
import type { SettingsRead } from './ModelName.js';
import type { RowActions } from './ModelRow.js';
import { sameModel, type ChoiceScope, type ModelChoice } from '../../lib/chat-choice.js';
import { effortStep, useKeptChoice, type EffortChoice, type modelEffort } from '../../lib/chat-effort.js';
import type { ChatModelView } from '../../lib/chat-model.js';
import { favoriteModel, orderFavorites, useFavoriteModels } from '../../lib/chat-queries.js';
import { modelMenu, rowChoice, rowModel, usableAccounts, type MenuRow } from '../../lib/chat-model-menu.js';
import { zdrLine, type ZdrCover } from '../../lib/chat-zdr.js';
import { logError } from '../../lib/log.js';
import { useIsNarrow, useIsTouch } from '../../lib/media.js';
import { focusExpanded, focusModel, useMenuKeys } from '../../lib/menu-keys.js';
import { availability, nextUsageChange } from '../../lib/model-availability.js';
import { useGatewayWindows, useOrgModelsQuery } from '../../lib/model-queries.js';
import type { ModelFilters } from '../../lib/model-filters.js';
import { useModelLists } from '../../lib/model-lists.js';

const styles = StyleSheet.create({
  pane: { flex: 1, minWidth: 0, minHeight: 0 },
  list: { paddingTop: 4, paddingBottom: 16 },
});

export interface ChoiceFacts extends ReturnType<typeof modelEffort> {
  read: SettingsRead;
  shown: ChatModelView;
  live: ModelChoice;
  logo: string | null;
  routeName: string | null;
  zdr: ZdrCover;
  switchOf: (account: string) => string | null;
}

const LATEST_KEY = 'metro.chat.models.latest';
const CREDIT_KEY = 'metro.chat.models.credit';
const switchedOn = (key: string): boolean => readItem(key) !== 'off';
const keepSwitch = (key: string, on: boolean): void => { writeItem(key, on ? null : 'off'); };

function useFilters() {
  const [latest, keepLatest] = useKeptChoice(LATEST_KEY, switchedOn, keepSwitch);
  const [credit, keepCredit] = useKeptChoice(CREDIT_KEY, switchedOn, keepSwitch);
  const [choice, choose] = useState({ family: '', account: '' });
  const [zdrOnly, filter] = useState(false);
  const [query, change] = useState('');
  const filters = { ...choice, latest, credit };
  const active = choice.family !== '' || choice.account !== '' || zdrOnly;
  const update = (patch: Partial<ModelFilters>): void => {
    const next = { ...filters, ...patch };
    if (next.latest !== latest) keepLatest(next.latest);
    if (next.credit !== credit) keepCredit(next.credit);
    choose({ family: next.family, account: next.account });
  };
  const reset = (): void => {
    choose({ family: '', account: '' });
    filter(false);
    change('');
  };
  return { filters, active, update, reset, query, change, zdrOnly, filter };
}

const stepsOf = (settings: ModelSettings | undefined) => [...routeSteps(settings?.route ?? null), ...routeSteps(settings?.helpers?.route ?? null)];

function useReadingTime(windows: GatewayWindow[]): number {
  const [, update] = useState(0);
  const now = Date.now();
  const next = nextUsageChange(windows, now);
  useEffect(() => {
    if (!Number.isFinite(next)) return undefined;
    const timer = setTimeout(() => { update((tick) => tick + 1); }, Math.max(0, next - Date.now()));
    return () => { clearTimeout(timer); };
  }, [next]);
  return now;
}

function useStatus(settings: ModelSettings | undefined, full: boolean) {
  const org = useOrgModelsQuery();
  const windows = useGatewayWindows(true, full && org.isSuccess);
  const now = useReadingTime(windows);
  const accounts = new Map(settings?.connections.map((one) => [one.id, one]));
  const status = (row: MenuRow) => availability(accounts.get(row.account), row.id, settings?.runner ?? null, windows, now);
  return { now, status };
}

function useBrowse(settings: ModelSettings | undefined, facts: ChoiceFacts, full: boolean) {
  const [all, setAll] = useState(false);
  const search = useFilters();
  const { now, status } = useStatus(settings, full);
  const results = all || search.query.trim() !== '';
  const connections = settings?.connections ?? [];
  const lists = useModelLists(usableAccounts(connections).map((account) => account.id));
  const favorites = useFavoriteModels();
  const route = settings?.route;
  const known = favorites.data ?? (favorites.isError ? [] : null);
  const steps = stepsOf(settings);
  const menu = route == null ? null : modelMenu({ connections, lists, pick: facts.live, steps, route: route.primary, routeName: facts.routeName,
    query: search.query, zdrOnly: search.zdrOnly, filters: search.filters, favorites: known, spent: (row) => status(row).spent });
  return { ...search, now, status, all, setAll, results, menu, lists };
}

type Browse = ReturnType<typeof useBrowse>;

interface MenuProps {
  mode: 'effort' | 'full';
  scope: ChoiceScope;
  facts: ChoiceFacts;
  pick: ModelChoice;
  onModel: (pick: ModelChoice) => void;
  onEffort: (effort: EffortChoice) => void;
  close: () => void;
}

function usePanel(browse: Browse, props: MenuProps, own: RefObject<View | null>) {
  const { all, setAll, results } = browse;
  const [edit, setEdit] = useState(false);
  const [expanded, expand] = useState<string | null>(null);
  const [adjusting, adjust] = useState(props.mode === 'effort');
  const scroll = useRef<ScrollView>(null);
  const touch = useIsTouch();
  const top = (): void => {
    expand(null);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const change = (text: string): void => {
    top();
    if (!all && text.trim() === '') browse.reset();
    browse.change(text);
  };
  const update = (patch: Partial<ModelFilters>): void => { top(); browse.update(patch); };
  const reset = (): void => {
    top();
    browse.reset();
    if (!touch) focusModel(own, 'search');
  };
  const page = (catalog: boolean): void => {
    top();
    browse.reset();
    setEdit(false);
    setAll(catalog);
    adjust(false);
  };
  const open = (): void => {
    page(true);
    if (!touch) focusModel(own, 'search');
  };
  const back = (): void => {
    page(false);
    if (!touch) focusModel(own, 'all');
  };
  const escape = (): void => {
    if (expanded !== null) {
      focusExpanded(own);
      expand(null);
    } else if (adjusting) {
      adjust(false);
      focusModel(own, 'effort');
    } else if (edit) setEdit(false);
    else if (browse.query !== '' || browse.active) reset();
    else if (all) back();
    else props.close();
  };
  return { all, results, edit, expanded, expand, adjusting, adjust, scroll, change, update, page, open, back, escape, toggle: () => { setEdit(!edit); expand(null); } };
}

type Panel = ReturnType<typeof usePanel>;

function useRowActions(props: MenuProps, browse: Browse, panel: Panel, own: RefObject<View | null>): RowActions {
  const narrow = useIsNarrow();
  const touch = useIsTouch();
  const client = useQueryClient();
  const { now, status } = browse;
  const connections = props.facts.read.data?.connections ?? [];
  const onPick = (row: MenuRow): void => {
    if (status(row).reason !== null) return;
    const next = rowChoice(row);
    if (!sameModel(next, props.pick)) props.onModel(next);
    if (narrow) props.close();
    else {
      panel.page(false);
      if (!touch) focusModel(own, 'selected');
    }
  };
  const onStar = (row: MenuRow): void => {
    favoriteModel(client, rowModel(row), !row.favorite).catch(logError('favorite model'));
    if (panel.results) return;
    panel.expand(null);
    const favorites = browse.menu?.favorites;
    const index = favorites?.kind === 'models' ? favorites.rows.indexOf(row) : -1;
    if (!touch) focusModel(own, Math.max(0, index));
  };
  const onOrder = (rows: MenuRow[]): void => { orderFavorites(client, rows.map(rowModel)).catch(logError('favorite order')); };
  return { edit: panel.edit, all: panel.results, expanded: panel.expanded, connections, status, now, switchOf: props.facts.switchOf, onPick, onExpand: panel.expand, onStar, onOrder };
}

const searchable = ({ menu }: Browse): boolean => menu !== null && !menu.noAccount;

function usePanelKeys(own: RefObject<View | null>, panel: Panel, browse: Browse, props: MenuProps): void {
  const touch = useIsTouch();
  const ready = searchable(browse);
  useEffect(() => {
    if (!touch) focusModel(own, 'search');
  }, [touch, own, ready]);
  useMenuKeys(own, (key) => {
    if (key === 'Escape') panel.escape();
    else if ((key === 'ArrowRight' || key === 'ArrowLeft') && !props.facts.fixed) props.onEffort(effortStep(props.facts.levels, key === 'ArrowRight' ? 1 : -1));
    else return false;
    return true;
  });
}

function SearchTools({ panel, browse }: { panel: Panel; browse: Browse }): ReactNode {
  const { menu, query, filters, zdrOnly } = browse;
  const filter = (on: boolean): void => { browse.filter(on); panel.change(query); };
  return (
    <>
      <SearchRow query={query} count={panel.results ? menu?.count ?? null : null} change={panel.change} clear={() => { panel.change(''); }} filter={panel.results && menu?.zdrFilter === true} zdrOnly={zdrOnly} onFilter={filter} />
      {menu === null || !panel.results ? null : <Filters menu={menu} filters={filters} update={panel.update} />}
    </>
  );
}

export function ModelMenu(props: MenuProps): ReactNode {
  const { facts, scope, close } = props;
  const full = props.mode === 'full';
  const own = useRef<View>(null);
  const browse = useBrowse(full ? facts.read.data : undefined, facts, full);
  const panel = usePanel(browse, props, own);
  const actions = useRowActions(props, browse, panel, own);
  usePanelKeys(own, panel, browse, props);
  const line = zdrLine(scope, facts.zdr);
  const choose = (value: EffortChoice): void => {
    props.onEffort(value);
    panel.adjust(false);
    focusModel(own, 'effort');
  };
  return (
    <View ref={own} testID="model-picker" tabIndex={-1} accessibilityLabel="Model picker" style={styles.pane}>
      <Header full={full} all={panel.all} edit={panel.edit} toggle={panel.toggle} back={panel.back} close={close} />
      {searchable(browse) ? <SearchTools panel={panel} browse={browse} /> : null}
      <ScrollView ref={panel.scroll} style={styles.pane} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        {line === null ? null : <Column padding={{ x: ROW_PAD, y: 8 }}><Text size="xs" color="secondary">{line}</Text></Column>}
        {full ? <ChoiceList read={facts.read} menu={browse.menu} lists={browse.lists} actions={actions} open={panel.open} reveal={() => { panel.update({ latest: false, credit: false }); }} /> : <LockedModel shown={facts.shown} />}
      </ScrollView>
      <Effort levels={facts.levels} open={panel.adjusting} toggle={() => { panel.adjust(!panel.adjusting); }} choose={choose} />
    </View>
  );
}
