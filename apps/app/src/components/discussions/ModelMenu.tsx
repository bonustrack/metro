import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { StyleSheet, View, type TextInput, type ViewStyle } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { DROPDOWN_MENU, DropdownMenu, DropdownMenuSeparator } from '@stage-labs/kit/react-native/menu';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ModelSettings } from '@metro-labs/client/api/model';
import type { EffortLevel } from '@metro-labs/client/api/model-route';
import type { MenuSide } from '../Dropdown.js';
import { ChoiceList, type RowActions } from './ChoiceList.js';
import { EffortBack, EffortLevels, EffortRow, LockedModel, ROW_PAD, SearchRow, useFieldFocus, type Search } from './MenuParts.js';
import type { SettingsRead } from './ModelName.js';
import { sameModel, type ChoiceScope, type ModelChoice } from '../../lib/chat-choice.js';
import type { EffortChoice } from '../../lib/chat-effort.js';
import type { ChatModelView } from '../../lib/chat-model.js';
import { favoriteModel, orderFavorites, useFavoriteModels } from '../../lib/chat-queries.js';
import { chatConnections, choiceStep, cursorAt, modelMenu, rowChoice, rowModel, usableAccounts, type LevelsView, type MenuRow, type ModelMenu as Menu, type RowKey } from '../../lib/chat-model-menu.js';
import { zdrLine, type ZdrCover } from '../../lib/chat-zdr.js';
import { logError } from '../../lib/log.js';
import { useIsTouch } from '../../lib/media.js';
import { TOGGLE, useMenuKeys } from '../../lib/menu-keys.js';
import { useModelLists, type ListRead } from '../../lib/model-lists.js';

const MENU_WIDTH = 320;
const FLYOUT_WIDTH = 212;
const FLYOUT_WIDE = 252;
const FLYOUT_GAP = 6;
const LIST_MAX = 300;
const SHEET_LIST_MAX = 420;
const OPEN_AFTER = 150;
const CLOSE_AFTER = 250;

const styles = StyleSheet.create({
  panel: { width: MENU_WIDTH, paddingHorizontal: 6 },
  sheet: { width: '100%', paddingHorizontal: 12 },
  left: { position: 'absolute', bottom: -DROPDOWN_MENU.padY, right: '100%', marginRight: FLYOUT_GAP },
  right: { position: 'absolute', bottom: -DROPDOWN_MENU.padY, left: '100%', marginLeft: FLYOUT_GAP },
  fill: { alignSelf: 'stretch', paddingHorizontal: 6 },
});

export interface ChoiceFacts {
  read: SettingsRead;
  shown: ChatModelView;
  live: ModelChoice;
  logo: string | null;
  routeName: string | null;
  zdr: ZdrCover;
  main: EffortLevel | null;
  fixed: boolean;
  switchOf: (account: string) => string | null;
}

interface Browse extends Search {
  at: number | null;
  reveal: boolean;
  menu: Menu | null;
  lists: ReadonlyMap<string, ListRead>;
  move: (at: number, reveal: boolean) => void;
}

interface Cursor {
  key: RowKey | null;
  reveal: boolean;
}

const OPENED: Cursor = { key: null, reveal: true };

function useBrowse(settings: ModelSettings | undefined, facts: ChoiceFacts): Browse {
  const field = useRef<TextInput>(null);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(OPENED);
  const [zdrOnly, setZdrOnly] = useState(false);
  const lists = useModelLists(settings === undefined ? [] : usableAccounts(chatConnections(settings)).map((account) => account.id));
  const favorites = useFavoriteModels();
  const route = settings?.route ?? null;
  const known = favorites.data ?? (favorites.isError ? [] : null);
  const menu = settings === undefined || route === null ? null : modelMenu({ connections: chatConnections(settings), lists, pick: facts.live, route: route.primary, routeName: facts.routeName, query, zdrOnly, favorites: known });
  const at = cursorAt(menu, cursor.key);
  useFieldFocus(field);
  return {
    query,
    zdrOnly,
    at,
    reveal: cursor.reveal,
    menu,
    lists,
    field,
    type: (text) => { setQuery(text); setCursor(OPENED); },
    filter: (on) => { setZdrOnly(on); setCursor(OPENED); },
    move: (to, reveal) => {
      const row = menu?.rows[to];
      if (row !== undefined && (to !== at || reveal !== cursor.reveal)) setCursor({ key: { account: row.account, id: row.id }, reveal });
    },
  };
}

interface Levels {
  open: boolean;
  set: (open: boolean) => void;
  later: (open: boolean) => void;
  cancel: () => void;
}

interface Timer {
  id: ReturnType<typeof setTimeout>;
  to: boolean;
}

function useLevels(): Levels {
  const [open, setOpen] = useState(false);
  const timer = useRef<Timer | null>(null);
  const cancel = (): void => {
    if (timer.current !== null) clearTimeout(timer.current.id);
    timer.current = null;
  };
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current.id);
  }, []);
  const later = (next: boolean): void => {
    if (timer.current?.to === next) return;
    cancel();
    if (next !== open) timer.current = { to: next, id: setTimeout(() => { timer.current = null; setOpen(next); }, next ? OPEN_AFTER : CLOSE_AFTER) };
  };
  return { open, set: (next) => { cancel(); setOpen(next); }, later, cancel };
}

interface Choose {
  model: (row: MenuRow) => void;
  effort: (next: EffortChoice, closing: boolean) => void;
}

interface KeysInput {
  browse: Browse;
  effort: EffortChoice;
  main: EffortLevel | null;
  fixed: boolean;
  levels: LevelsView;
  choose: Choose;
  back: () => void;
  close: () => void;
}

function useChoiceKeys({ browse, effort, main, fixed, levels, choose, back, close }: KeysInput, own: RefObject<View | null>): void {
  const touch = useIsTouch();
  useMenuKeys((key) => {
    if (touch) return false;
    if (key === TOGGLE) {
      browse.filter(!browse.zdrOnly);
      return true;
    }
    const move = choiceStep({ menu: browse.menu, at: browse.at, effort, main, fixed, levels }, key);
    if (move === null) return false;
    if (move.kind === 'move') browse.move(move.at, true);
    else if (move.kind === 'pick') choose.model(move.row);
    else if (move.kind === 'effort') choose.effort(move.effort, false);
    else if (move.kind === 'back') back();
    else close();
    return true;
  }, own);
}

export interface MenuProps {
  mode: 'effort' | 'full';
  scope: ChoiceScope;
  facts: ChoiceFacts;
  pick: ModelChoice;
  effort: EffortChoice;
  room: number;
  side: MenuSide;
  onModel: (pick: ModelChoice) => void;
  onEffort: (effort: EffortChoice) => void;
  close: () => void;
}

function levelsOf(open: boolean, page: boolean): LevelsView {
  if (!open) return 'none';
  return page ? 'page' : 'flyout';
}

interface BodyProps {
  props: MenuProps;
  browse: Browse;
  view: LevelsView;
  levels: Levels;
  actions: RowActions;
  choose: Choose;
}

function ZdrLine({ scope, cover }: { scope: ChoiceScope; cover: ZdrCover }): ReactNode {
  const line = zdrLine(scope, cover);
  if (line === null) return null;
  return (
    <Row padding={{ x: ROW_PAD, bottom: 4 }}>
      <Text size="2xs" color="secondary">{line}</Text>
    </Row>
  );
}

const searchable = (read: SettingsRead, menu: Menu | null): boolean => (menu === null ? read.data === undefined && !read.failed : !menu.noAccount);

function Models({ props, browse, view, levels, actions }: BodyProps): ReactNode {
  const { facts, effort } = props;
  const hovers = props.side !== 'sheet' && !actions.touch;
  return (
    <>
      {searchable(facts.read, browse.menu) ? <SearchRow browse={browse} filter={browse.menu?.zdrFilter === true} tall={actions.tall} /> : null}
      <ZdrLine scope={props.scope} cover={facts.zdr} />
      <ChoiceList read={facts.read} state={browse} actions={actions} maxHeight={props.side === 'sheet' ? SHEET_LIST_MAX : LIST_MAX} />
      {facts.fixed ? null : (
        <>
          <DropdownMenuSeparator />
          <EffortRow effort={effort} main={facts.main} open={view !== 'none'} tall={actions.tall} onOpen={() => { levels.set(true); }}
            onHover={hovers ? (on) => { if (on) levels.later(true); else levels.cancel(); } : undefined} />
        </>
      )}
    </>
  );
}

function Body(body: BodyProps): ReactNode {
  const { props, view, levels, actions, choose } = body;
  const pickEffort = (next: EffortChoice): void => { choose.effort(next, true); };
  if (view === 'page')
    return (
      <>
        <EffortBack tall={actions.tall} onBack={() => { levels.set(false); }} />
        <EffortLevels effort={props.effort} main={props.facts.main} tall={actions.tall} onPick={pickEffort} />
      </>
    );
  if (props.mode === 'effort')
    return (
      <>
        <LockedModel shown={props.facts.shown} />
        <EffortLevels effort={props.effort} main={props.facts.main} tall={actions.tall} onPick={pickEffort} />
      </>
    );
  return <Models {...body} />;
}

function choose({ pick, effort, onModel, onEffort, close }: MenuProps): Choose {
  return {
    model: (row) => {
      const next = rowChoice(row);
      if (!sameModel(next, pick)) onModel(next);
      close();
    },
    effort: (next, closing) => {
      if (next !== effort) onEffort(next);
      if (closing) close();
    },
  };
}

interface FlyoutProps {
  effort: EffortChoice;
  main: EffortLevel | null;
  side: 'left' | 'right';
  onPick: (effort: EffortChoice) => void;
  onEnter: () => void;
}

function Flyout({ effort, main, side, onPick, onEnter }: FlyoutProps): ReactNode {
  const frame = StyleSheet.flatten([side === 'left' ? styles.left : styles.right, { width: main === 'asked' ? FLYOUT_WIDE : FLYOUT_WIDTH }]);
  return (
    <View style={frame} onPointerEnter={onEnter}>
      <DropdownMenu style={styles.fill}>
        <EffortLevels effort={effort} main={main} tall={false} onPick={onPick} />
      </DropdownMenu>
    </View>
  );
}

export function ModelMenu(props: MenuProps): ReactNode {
  const touch = useIsTouch();
  const own = useRef<View>(null);
  const levels = useLevels();
  const browse = useBrowse(props.mode === 'full' ? props.facts.read.data : undefined, props.facts);
  const sheet = props.side === 'sheet';
  const view = levelsOf(levels.open, sheet || touch);
  const chosen = choose(props);
  const client = useQueryClient();
  const star = (row: MenuRow): void => { favoriteModel(client, rowModel(row), !row.favorite).catch(logError('favorite model')); };
  const order = (rows: MenuRow[]): void => { orderFavorites(client, rows.map(rowModel)).catch(logError('favorite order')); };
  const actions: RowActions = { tall: sheet || touch, touch, switchOf: props.facts.switchOf, onPick: chosen.model, onPoint: (at) => { browse.move(at, false); levels.later(false); }, onStar: star, onOrder: order };
  useChoiceKeys({ browse, effort: props.effort, main: props.facts.main, fixed: props.facts.fixed, levels: view, choose: chosen, back: () => { levels.set(false); }, close: props.close }, own);
  const frame: ViewStyle = StyleSheet.flatten([sheet ? styles.sheet : styles.panel, sheet ? null : { maxHeight: Math.max(props.room - 2 * DROPDOWN_MENU.padY, 0) }]);
  return (
    <View ref={own} style={frame}>
      <Body props={props} browse={browse} view={view} levels={levels} actions={actions} choose={chosen} />
      {view === 'flyout' && props.side !== 'sheet' ? <Flyout effort={props.effort} main={props.facts.main} side={props.side} onPick={(next) => { chosen.effort(next, true); }} onEnter={levels.cancel} /> : null}
    </View>
  );
}
