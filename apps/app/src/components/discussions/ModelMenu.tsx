import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ModelSettings } from '@metro-labs/client/api/model';
import { PANE_GUTTER } from '../ui/sizes.js';
import { ChoiceList } from './ChoiceList.js';
import { Effort, Header, LockedModel, ROW_PAD, SearchRow } from './MenuParts.js';
import type { SettingsRead } from './ModelName.js';
import type { RowActions } from './ModelRow.js';
import { sameModel, type ChoiceScope, type ModelChoice } from '../../lib/chat-choice.js';
import { effortStep, type EffortChoice, type modelEffort } from '../../lib/chat-effort.js';
import type { ChatModelView } from '../../lib/chat-model.js';
import { favoriteModel, orderFavorites, useFavoriteModels } from '../../lib/chat-queries.js';
import { chatConnections, modelMenu, rowChoice, rowModel, usableAccounts, type MenuRow, type ModelMenu as Menu } from '../../lib/chat-model-menu.js';
import { zdrLine, type ZdrCover } from '../../lib/chat-zdr.js';
import { logError } from '../../lib/log.js';
import { useIsNarrow, useIsTouch } from '../../lib/media.js';
import { focusExpanded, focusModel, TOGGLE, useMenuKeys } from '../../lib/menu-keys.js';
import { useModelLists, type ListRead } from '../../lib/model-lists.js';

const styles = StyleSheet.create({
  pane: { flex: 1, minWidth: 0, minHeight: 0 },
  list: { paddingHorizontal: PANE_GUTTER - ROW_PAD, paddingTop: 4, paddingBottom: 16 },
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

interface Browse {
  menu: Menu | null;
  lists: ReadonlyMap<string, ListRead>;
  query: string;
  zdrOnly: boolean;
  change: (text: string) => void;
  filter: (on: boolean) => void;
}

function useBrowse(settings: ModelSettings | undefined, facts: ChoiceFacts): Browse {
  const [query, change] = useState('');
  const [zdrOnly, filter] = useState(false);
  const connections = settings === undefined ? [] : chatConnections(settings);
  const lists = useModelLists(usableAccounts(connections).map((account) => account.id));
  const favorites = useFavoriteModels();
  const route = settings?.route ?? null;
  const known = favorites.data ?? (favorites.isError ? [] : null);
  const menu = route === null ? null : modelMenu({ connections, lists, pick: facts.live, route: route.primary, routeName: facts.routeName, query, zdrOnly, favorites: known });
  return { menu, lists, query, zdrOnly, change, filter };
}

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
  const [all, setAll] = useState(false);
  const [edit, setEdit] = useState(false);
  const [expanded, expand] = useState<string | null>(null);
  const [adjusting, adjust] = useState(props.mode === 'effort');
  const scroll = useRef<ScrollView>(null);
  const touch = useIsTouch();
  const change = (text: string): void => {
    browse.change(text);
    expand(null);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const reset = (): void => {
    change('');
    browse.filter(false);
    if (!touch) focusModel(own, 'search');
  };
  const page = (catalog: boolean): void => {
    change('');
    browse.filter(false);
    setEdit(false);
    setAll(catalog);
    adjust(false);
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
    else if (browse.query !== '' || browse.zdrOnly) reset();
    else if (all) back();
    else props.close();
  };
  return { all, edit, expanded, expand, adjusting, adjust, scroll, change, reset, page, back, escape, toggle: () => { setEdit(!edit); expand(null); } };
}

type Panel = ReturnType<typeof usePanel>;

function useRowActions(props: MenuProps, browse: Browse, panel: Panel, own: RefObject<View | null>): RowActions {
  const narrow = useIsNarrow();
  const touch = useIsTouch();
  const client = useQueryClient();
  const onPick = (row: MenuRow): void => {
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
    if (panel.all) return;
    panel.expand(null);
    const favorites = browse.menu?.favorites;
    const index = favorites?.kind === 'models' ? favorites.rows.indexOf(row) : -1;
    if (!touch) focusModel(own, Math.max(0, index));
  };
  const onOrder = (rows: MenuRow[]): void => { orderFavorites(client, rows.map(rowModel)).catch(logError('favorite order')); };
  return { edit: panel.edit, all: panel.all, expanded: panel.expanded, connections: props.facts.read.data?.connections ?? [], switchOf: props.facts.switchOf, onPick, onExpand: panel.expand, onStar, onOrder };
}

function usePanelKeys(own: RefObject<View | null>, panel: Panel, browse: Browse, props: MenuProps): void {
  const touch = useIsTouch();
  const loading = browse.menu?.count === null;
  const opened = useRef(false);
  useEffect(() => {
    if (touch || opened.current || panel.all) return;
    if (loading) {
      own.current?.focus();
      return;
    }
    opened.current = true;
    focusModel(own, 'selected');
  }, [touch, own, loading, panel.all]);
  useMenuKeys(own, (key) => {
    if (key === 'Escape') panel.escape();
    else if (key === TOGGLE) browse.filter(!browse.zdrOnly);
    else if ((key === 'ArrowRight' || key === 'ArrowLeft') && !props.facts.fixed) props.onEffort(effortStep(props.facts.levels, key === 'ArrowRight' ? 1 : -1));
    else return false;
    return true;
  });
}

export function ModelMenu(props: MenuProps): ReactNode {
  const { facts, scope, close } = props;
  const full = props.mode === 'full';
  const own = useRef<View>(null);
  const browse = useBrowse(full ? facts.read.data : undefined, facts);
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
      {panel.all ? <SearchRow query={browse.query} count={browse.menu?.count ?? null} change={panel.change} clear={panel.reset} filter={browse.menu?.zdrFilter === true} zdrOnly={browse.zdrOnly} onFilter={browse.filter} /> : null}
      <ScrollView ref={panel.scroll} style={styles.pane} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        {line === null ? null : <Column padding={{ x: ROW_PAD, y: 8 }}><Text size="xs" color="secondary">{line}</Text></Column>}
        {full ? <ChoiceList read={facts.read} menu={browse.menu} lists={browse.lists} actions={actions} open={() => { panel.page(true); }} reset={panel.reset} /> : <LockedModel shown={facts.shown} />}
      </ScrollView>
      <Effort levels={facts.levels} open={panel.adjusting} toggle={() => { panel.adjust(!panel.adjusting); }} choose={choose} />
    </View>
  );
}
