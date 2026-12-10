import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View, type ViewStyle } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { DROPDOWN_MENU, DropdownMenuItem, DropdownMenuSeparator, useDropdownMenuText } from '@stage-labs/kit/react-native/menu';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text, type TextSizeToken } from '@stage-labs/kit/react-native/text';
import { SEARCH_INPUT_PROPS, TextField } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { withAlpha } from '@stage-labs/kit/badge';
import type { ConnectionRow } from '@metro-labs/client/api/model';
import { providerInfo } from '@metro-labs/client/api/providers';
import { ConnectorFaviconSkeleton } from '../ConnectorFavicon.js';
import { ProviderLogo } from '../ProviderLogo.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { LOGO, ZDR_NOTE, ZdrBadge } from './ModelName.js';
import type { ModelChoice } from '../../lib/chat-choice.js';
import { defaultItem, firstAt, menuStep, modelMenu, usableAccounts, type MenuGroup, type MenuMove, type Pane, type ReadyMenu, type Tab } from '../../lib/chat-model-menu.js';
import { useIsNarrow } from '../../lib/media.js';
import { useMenuKeys } from '../../lib/menu-keys.js';
import { useModelLists } from '../../lib/model-lists.js';
import { GROW, SHRINK } from '../../lib/style.js';

const LISTS_MAX = 240;
const MENU_WIDTH = 440;
const TABS_WIDTH = 168;
const PHONE_TABS = 136;
const PENDING_MODELS = [124, 108, 136, 96, 118, 104, 128];
const PENDING_TABS = [72, 60];
const PAD = { x: DROPDOWN_MENU.itemPadX, y: DROPDOWN_MENU.itemPadY } as const;

const styles = StyleSheet.create({
  body: { flexShrink: 1, minHeight: 0, maxHeight: LISTS_MAX },
  column: { flexGrow: 0, flexShrink: 1, maxHeight: LISTS_MAX },
  tabs: { flexGrow: 0, flexShrink: 1, width: TABS_WIDTH },
  phoneTabs: { flexGrow: 0, flexShrink: 1, width: PHONE_TABS },
  pane: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6 },
  item: { paddingHorizontal: DROPDOWN_MENU.itemPadX },
  line: { justifyContent: 'center' },
});

export interface MenuProps {
  connections: ConnectionRow[] | undefined;
  failed: boolean;
  pick: ModelChoice;
  route: string | null;
  routeConnection: string | null;
  room: number;
  onPick: (pick: ModelChoice) => void;
  close: () => void;
}

function Line({ text, tone = 'secondary' }: { text: string; tone?: 'secondary' | 'danger' }): ReactNode {
  return (
    <Row padding={PAD}>
      <Text size="sm" color={tone}>{text}</Text>
    </Row>
  );
}

interface MenuLine {
  size: TextSizeToken;
  frame: ViewStyle;
  line: ViewStyle;
}

function useMenuLine(): MenuLine {
  const text = useDropdownMenuText();
  const height = StyleSheet.flatten(text.style).lineHeight ?? DROPDOWN_MENU.lineHeight;
  const padY = height === DROPDOWN_MENU.sheetLineHeight ? DROPDOWN_MENU.sheetItemPadY : DROPDOWN_MENU.itemPadY;
  return { size: text.size ?? 'sm', frame: StyleSheet.flatten([styles.item, { paddingVertical: padY }]), line: StyleSheet.flatten([styles.line, { height }]) };
}

function ModelRowsSkeleton(): ReactNode {
  const menu = useMenuLine();
  return PENDING_MODELS.map((width) => (
    <View key={width} style={menu.frame}>
      <View style={menu.line}>
        <SkeletonText size={menu.size} width={width} />
      </View>
    </View>
  ));
}

function Placeholders(): ReactNode {
  return (
    <Skeleton>
      <ModelRowsSkeleton />
    </Skeleton>
  );
}

function TabName({ tab }: { tab: Tab }): ReactNode {
  return (
    <Fragment>
      <ProviderLogo provider={providerInfo(tab.provider)} size={LOGO} />
      <Column style={SHRINK}>
        <Text size="xs" numberOfLines={1}>{tab.title}</Text>
        {tab.detail === null ? null : <Text size="3xs" color="secondary" numberOfLines={1}>{tab.detail}</Text>}
      </Column>
      {tab.zdr ? <ZdrBadge /> : null}
    </Fragment>
  );
}

function TabSkeleton({ title }: { title: number }): ReactNode {
  return (
    <View style={styles.tab}>
      <ConnectorFaviconSkeleton size={LOGO} />
      <Column style={SHRINK}>
        <SkeletonText size="xs" width={title} />
      </Column>
    </View>
  );
}

function Tabs({ menu, onTab }: { menu: ReadyMenu; onTab: (tab: string) => void }): ReactNode {
  const palette = useKitPalette();
  const lit = { backgroundColor: withAlpha(palette.link, DROPDOWN_MENU.pressedAlpha) };
  return menu.tabs.map((tab) => (
    <Pressable key={tab.id} accessibilityRole="tab" accessibilityState={{ selected: tab.id === menu.tab }} accessibilityLabel={tab.detail === null ? tab.title : `${tab.title}, ${tab.detail}`} onPress={() => { onTab(tab.id); }} style={[styles.tab, tab.id === menu.tab ? lit : null]}>
      <TabName tab={tab} />
    </Pressable>
  ));
}

function ColumnsFrame({ tabs, children }: { tabs: ReactNode; children: ReactNode }): ReactNode {
  const narrow = useIsNarrow();
  return (
    <Row style={styles.body}>
      <ScrollView style={narrow ? styles.phoneTabs : styles.tabs} showsVerticalScrollIndicator={false}>
        {tabs}
      </ScrollView>
      <ScrollView style={styles.pane}>{children}</ScrollView>
    </Row>
  );
}

function ActiveRow({ active, children }: { active: boolean; children: ReactNode }): ReactNode {
  const ref = useRef<View>(null);
  useEffect(() => {
    const node = ref.current;
    if (active && Platform.OS === 'web' && typeof HTMLElement !== 'undefined' && node instanceof HTMLElement) node.scrollIntoView({ block: 'nearest' });
  }, [active]);
  return <View ref={ref}>{children}</View>;
}

interface PaneProps {
  group: MenuGroup;
  at: number;
  offset: number;
  choose: (pick: ModelChoice) => void;
}

function PaneRows({ group, at, offset, choose }: PaneProps): ReactNode {
  const pane: Pane = group.pane;
  if (pane.kind === 'loading') return <Placeholders />;
  if (pane.kind === 'failed') return <Line text={`Could not list the models of ${group.tab.title}.`} tone="danger" />;
  if (pane.rows.length === 0) return <Line text="No model is listed." />;
  return pane.rows.map((row, index) => (
    <ActiveRow key={row.id} active={at === offset + index + 1}>
      <DropdownMenuItem label={row.name} selected={row.selected} highlighted={at === offset + index + 1} onPress={() => { choose({ connection: row.account, model: row.id }); }} />
    </ActiveRow>
  ));
}

const offsetOf = (groups: readonly MenuGroup[], index: number): number => groups.slice(0, index).reduce((sum, group) => sum + (group.pane.kind === 'models' ? group.pane.rows.length : 0), 0);

function Results({ menu, at, choose }: { menu: ReadyMenu; at: number; choose: (pick: ModelChoice) => void }): ReactNode {
  if (menu.noMatch) return <Line text="No model matches your search." />;
  return (
    <ScrollView style={styles.column}>
      {menu.groups.map((group, index) => (
        <Fragment key={group.tab.id}>
          <Row align="center" gap={8} padding={{ x: DROPDOWN_MENU.itemPadX, top: 8, bottom: 2 }}>
            <TabName tab={group.tab} />
          </Row>
          <PaneRows group={group} at={at} offset={offsetOf(menu.groups, index)} choose={choose} />
        </Fragment>
      ))}
    </ScrollView>
  );
}

function Columns({ menu, at, onTab, choose }: { menu: ReadyMenu; at: number; onTab: (tab: string) => void; choose: (pick: ModelChoice) => void }): ReactNode {
  const group = menu.groups[0];
  return (
    <ColumnsFrame tabs={<Tabs menu={menu} onTab={onTab} />}>
      {group?.tab.zdr === true ? <Row padding={PAD}><Text size="3xs" color="secondary">{ZDR_NOTE}</Text></Row> : null}
      {group === undefined ? null : <PaneRows group={group} at={at} offset={0} choose={choose} />}
    </ColumnsFrame>
  );
}

function ColumnsSkeleton(): ReactNode {
  return (
    <ColumnsFrame tabs={<Skeleton>{PENDING_TABS.map((title) => <TabSkeleton key={title} title={title} />)}</Skeleton>}>
      <Placeholders />
    </ColumnsFrame>
  );
}

function Body({ menu, at, onTab, choose }: { menu: ReturnType<typeof modelMenu>; at: number; onTab: (tab: string) => void; choose: (pick: ModelChoice) => void }): ReactNode {
  if (menu.state === 'failed') return <Line text="Could not read this agent's models." tone="danger" />;
  if (menu.state === 'loading') return <ColumnsSkeleton />;
  if (menu.tabs.length === 0) return <Line text="No account of this agent's Gateway route is signed in." />;
  return menu.searching ? <Results menu={menu} at={at} choose={choose} /> : <Columns menu={menu} at={at} onTab={onTab} choose={choose} />;
}

function Search({ query, onQuery }: { query: string; onQuery: (query: string) => void }): ReactNode {
  const narrow = useIsNarrow();
  return (
    <Row padding={{ x: 8, top: 4, bottom: 4 }}>
      <TextField name="chat-model-search" value={query} placeholder="Search models" size="sm" autoFocus={!narrow} onChangeText={onQuery} style={GROW}
        inputProps={{ ...SEARCH_INPUT_PROPS, autoCapitalize: 'none', autoCorrect: false, spellCheck: false }} />
    </Row>
  );
}

const closeOn = (key: string): MenuMove | null => (key === 'Escape' ? { kind: 'close' } : null);

interface Cursor {
  tab: string | null;
  at: number | null;
}

export function ModelMenu({ connections, failed, pick, route, routeConnection, room, onPick, close }: MenuProps): ReactNode {
  const narrow = useIsNarrow();
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState<Cursor>({ tab: null, at: null });
  const lists = useModelLists(usableAccounts(connections ?? []).map((account) => account.id));
  const menu = modelMenu({ connections, failed, lists, pick, query, tab: cursor.tab, route: routeConnection });
  const at = menu.state === 'ready' ? Math.min(cursor.at ?? firstAt(menu), menu.rows.length) : 0;
  const choose = (next: ModelChoice): void => {
    close();
    onPick(next);
  };
  useMenuKeys((key) => {
    const move = menu.state === 'ready' ? menuStep(menu, at, key) : closeOn(key);
    if (move === null) return false;
    if (move.kind === 'close') close();
    else if (move.kind === 'pick') choose(move.pick);
    else setCursor({ tab: move.tab, at: move.at });
    return true;
  });
  const typed = (text: string): void => {
    setQuery(text);
    setCursor((now) => ({ tab: now.tab, at: text.trim() === '' ? null : 1 }));
  };
  return (
    <Column width={narrow ? '100%' : MENU_WIDTH} maxHeight={Math.max(room, 0)}>
      {menu.state === 'ready' && menu.searchable ? <Search query={query} onQuery={typed} /> : null}
      <DropdownMenuItem label={defaultItem(route)} selected={pick === null} highlighted={menu.state === 'ready' && at === 0} onPress={() => { choose(null); }} />
      <DropdownMenuSeparator />
      <Body menu={menu} at={at} onTab={(tab) => { setCursor({ tab, at: null }); }} choose={choose} />
    </Column>
  );
}
