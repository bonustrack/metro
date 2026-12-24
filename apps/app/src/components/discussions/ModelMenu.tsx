import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ModelSettings } from '@metro-labs/client/api/model';
import { routeSteps } from '@metro-labs/client/api/model-route';
import type { GatewayWindow } from '@metro-labs/client/api/gateway-usage';
import { ModelRail } from './ModelRail.js';
import { ChoiceList } from './ChoiceList.js';
import { Effort, Header, LockedModel, ROW_PAD, SearchRow } from './MenuParts.js';
import type { SettingsRead } from './ModelName.js';
import type { RowActions } from './ModelRow.js';
import { sameModel, type ChoiceScope, type ModelChoice } from '../../lib/chat-choice.js';
import { effortStep, type EffortChoice, type modelEffort } from '../../lib/chat-effort.js';
import type { ChatModelView } from '../../lib/chat-model.js';
import { favoriteModel, orderFavorites, useFavoriteModels } from '../../lib/chat-queries.js';
import { modelMenu, rowChoice, rowModel, usableAccounts, type MenuRow } from '../../lib/chat-model-menu.js';
import { zdrLine, type ZdrCover } from '../../lib/chat-zdr.js';
import { logError } from '../../lib/log.js';
import { useIsNarrow, useIsTouch } from '../../lib/media.js';
import { focusExpanded, focusModel, useMenuKeys } from '../../lib/menu-keys.js';
import { availability, nextUsageChange } from '../../lib/model-availability.js';
import { useGatewayWindows, useOrgModelsQuery } from '../../lib/model-queries.js';
import { ALL_PLACE, FAVORITES_PLACE, type ModelFilters } from '../../lib/model-filters.js';
import { useModelLists } from '../../lib/model-lists.js';

const styles = StyleSheet.create({
  body: { flex: 1, minHeight: 0, flexDirection: 'row' },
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

function useFilters() {
  const [place, move] = useState(FAVORITES_PLACE);
  const [revealed, reveal] = useState(false);
  const [zdrOnly, filter] = useState(false);
  const [query, type] = useState('');
  const searching = query.trim() !== '';
  const shown = searching ? ALL_PLACE : place;
  const family = shown === FAVORITES_PLACE || shown === ALL_PLACE ? '' : shown;
  const filters: ModelFilters = { family, latest: !revealed, credit: !revealed };
  const change = (text: string): void => {
    if (text.trim() === '') reveal(false);
    type(text);
  };
  const go = (to: string): void => {
    move(to);
    reveal(false);
    filter(false);
    type('');
  };
  return { filters, place, shown, searching, go, query, change, reveal, zdrOnly: zdrOnly && shown !== FAVORITES_PLACE, filter };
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
  const search = useFilters();
  const { now, status } = useStatus(settings, full);
  const results = search.shown !== FAVORITES_PLACE;
  const connections = settings?.connections ?? [];
  const lists = useModelLists(usableAccounts(connections).map((account) => account.id));
  const favorites = useFavoriteModels();
  const route = settings?.route;
  const known = favorites.data ?? (favorites.isError ? [] : null);
  const steps = stepsOf(settings);
  const menu = route == null ? null : modelMenu({ connections, lists, pick: facts.live, steps, route: route.primary, routeName: facts.routeName,
    query: search.query, zdrOnly: search.zdrOnly, filters: search.filters, favorites: known, spent: (row) => status(row).spent });
  return { ...search, now, status, results, menu, lists };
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
  const [edit, setEdit] = useState(false);
  const [expanded, expand] = useState<string | null>(null);
  const scroll = useRef<ScrollView>(null);
  const touch = useIsTouch();
  const top = (): void => {
    expand(null);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const change = (text: string): void => { top(); browse.change(text); };
  const go = (place: string): void => {
    top();
    setEdit(false);
    browse.go(place);
  };
  const open = (place: string): void => {
    go(place);
    if (!touch) focusModel(own, 'search');
  };
  const escape = (): void => {
    if (expanded !== null) {
      focusExpanded(own);
      expand(null);
    } else if (edit) setEdit(false);
    else if (browse.searching) open(browse.place);
    else if (browse.place !== FAVORITES_PLACE) open(FAVORITES_PLACE);
    else props.close();
  };
  return { edit, expanded, expand, scroll, change, go, open, escape, toggle: () => { setEdit(!edit); expand(null); } };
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
      if (browse.searching) panel.go(FAVORITES_PLACE);
      if (!touch) focusModel(own, 'selected');
    }
  };
  const onStar = (row: MenuRow): void => {
    favoriteModel(client, rowModel(row), !row.favorite).catch(logError('favorite model'));
    if (browse.results) return;
    panel.expand(null);
    const favorites = browse.menu?.favorites;
    const index = favorites?.kind === 'models' ? favorites.rows.indexOf(row) : -1;
    if (!touch) focusModel(own, Math.max(0, index));
  };
  const onOrder = (rows: MenuRow[]): void => { orderFavorites(client, rows.map(rowModel)).catch(logError('favorite order')); };
  return { edit: panel.edit, all: browse.results, logos: browse.shown === ALL_PLACE, expanded: panel.expanded, connections, status, now, switchOf: props.facts.switchOf, onPick, onExpand: panel.expand, onStar, onOrder };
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
  const { menu, query, zdrOnly, results } = browse;
  const filter = (on: boolean): void => { browse.filter(on); panel.change(query); };
  return <SearchRow query={query} count={results ? menu?.count ?? null : null} change={panel.change} clear={() => { panel.change(''); }} filter={results && menu?.zdrFilter === true} zdrOnly={zdrOnly} onFilter={filter} />;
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
  const ready = searchable(browse);
  return (
    <View ref={own} testID="model-picker" tabIndex={-1} accessibilityLabel="Model picker" style={styles.pane}>
      <Header full={full} edit={panel.edit} toggle={panel.toggle} close={close} />
      <View style={styles.body}>
        {ready ? <ModelRail families={browse.menu?.families ?? []} place={browse.shown} go={panel.open} /> : null}
        <View style={styles.pane}>
          {ready ? <SearchTools panel={panel} browse={browse} /> : null}
          <ScrollView ref={panel.scroll} style={styles.pane} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
            {line === null ? null : <Column padding={{ x: ROW_PAD, y: 8 }}><Text size="xs" color="secondary">{line}</Text></Column>}
            {full ? <ChoiceList read={facts.read} menu={browse.menu} lists={browse.lists} actions={actions} open={() => { panel.open(ALL_PLACE); }} reveal={() => { browse.reveal(true); }} /> : <LockedModel shown={facts.shown} />}
          </ScrollView>
          <Effort levels={facts.levels} choose={props.onEffort} />
        </View>
      </View>
    </View>
  );
}
