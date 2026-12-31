import { type ReactNode, useState } from 'react';
import { KeyboardAvoidingView, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { routeHash } from '@metro-labs/client/route';
import { type Selection } from '@metro-labs/client/selection';
import { PageScroll } from '../PageScroll.js';
import { Crumbs } from '../ui/PageHeader.js';
import { PaneResizeHandle } from './PaneResizeHandle.js';
import { MiniPane } from './MiniPane.js';
import { OwnBackContext } from './own-back.js';
import { useBannerSpace } from './OfflineBanner.js';
import { PaneFooter } from './PaneFooter.js';
import { PhoneFooter } from './PhoneFooter.js';
import { PhoneBackBar } from './PhonePane.js';
import { NewsRow, SettingsPane } from './SettingsPane.js';
import { RailTipLayer } from './RailTipLayer.js';
import { SwipeBack } from './SwipeBack.js';
import { SwipeTabs } from './SwipeTabs.js';
import { TopBarFrame } from './TopBar.js';
import { PHONE_TAB_TARGETS, type PhoneTab, isAdminSelection, isPhonePane, phoneBackLabel, phoneBackOf, phoneTabOf, shellSectionOf } from '../../lib/shell-sections.js';
import { useIsNarrow } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { useServersQuery } from '../../lib/queries.js';
import { side } from '../ui/edges.js';
import { CHAT_TOP_BAR, PAGE_PAD, PAGE_TOP, PHONE_PAD, WIDE_WIDTH } from '../ui/sizes.js';
import { useBoardShown } from '../../lib/board-shown.js';
import { boardPaneWidth, listPaneWidth } from '../../lib/pane-width.js';
import { useListPaneOpen } from '../../lib/list-pane-open.js';
import { belowBanner, screenLess, WEB, webOnly } from '../../lib/style.js';
import { useDocumentTitle } from '../../lib/title.js';

const DETAIL_MAX = WIDE_WIDTH + 2 * PAGE_PAD;
const DETAIL_BOTTOM = 96;
const PHONE_BOTTOM = 48;

const STICKY_LIST = webOnly({ position: 'sticky', top: belowBanner(), height: screenLess(), zIndex: 2 });
const FILL_VIEWPORT = webOnly({ minHeight: screenLess() });
const FULL_PANE = webOnly({ height: screenLess(0, 'dvh'), maxHeight: screenLess(0, 'dvh') });
const BELOW_TOP_BAR = webOnly({ minHeight: screenLess(CHAT_TOP_BAR) });

const styles = StyleSheet.create({ fill: { flex: 1 }, away: { display: 'none' }, under: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } });

interface AppShellProps {
  selection: Selection;
  onLock: () => void;
  list?: ReactNode;
  fluid?: boolean;
  dock?: boolean;
  bare?: boolean;
  tabPage?: (selection: Selection) => ReactNode;
  children: ReactNode;
}

function Sidebar({ selection, onLock, list, bare = false }: Pick<AppShellProps, 'selection' | 'onLock' | 'list' | 'bare'>): ReactNode {
  const palette = useKitPalette();
  const listWidth = listPaneWidth.use();
  const section = shellSectionOf(selection);
  const pane = list ?? <SettingsPane section={section} admin={isAdminSelection(selection)} />;
  return (
    <Column width={listWidth} border={{ right: side(palette.border) }} background={palette.bg} style={STICKY_LIST}>
      <Column weight={1} minHeight={0}>
        {bare ? null : pane}
      </Column>
      {!bare && section === 'chats' ? <NewsRow notice /> : null}
      <PaneFooter onLock={onLock} />
      <PaneResizeHandle pane={listPaneWidth} edge="right" />
    </Column>
  );
}

function BoardArea({ home, children }: { home: boolean; children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  const width = boardPaneWidth.use();
  return (
    <Column weight={home ? 1 : undefined} minWidth={0} width={home ? undefined : width} border={home ? undefined : { right: side(palette.border) }} background={palette.bg} style={STICKY_LIST}>
      {children}
      {home ? null : <PaneResizeHandle pane={boardPaneWidth} edge="right" />}
    </Column>
  );
}

function HomeTitle(): ReactNode {
  useDocumentTitle('Chats');
  return null;
}

const isMainPage = (selection: Selection): boolean => selection.kind === 'chat-home' || selection.kind === 'chat-new';

const dockFill = (dock: boolean, barless: boolean): typeof FILL_VIEWPORT | undefined => (dock ? (barless ? FILL_VIEWPORT : BELOW_TOP_BAR) : undefined);

function DesktopDetail({ selection, wide, dock = false, children }: Pick<AppShellProps, 'selection' | 'dock' | 'children'> & { wide: boolean }): ReactNode {
  const barless = isMainPage(selection);
  return (
    <Column weight={1} minWidth={0}>
      <TopBarFrame hidden={barless}>
        <PageScroll>
          <Column width="100%" maxWidth={wide || dock ? undefined : DETAIL_MAX} gap={24} padding={dock ? undefined : { x: PAGE_PAD, top: PAGE_TOP, bottom: DETAIL_BOTTOM }} style={dockFill(dock, barless)}>
            {children}
          </Column>
        </PageScroll>
      </TopBarFrame>
    </Column>
  );
}

function BoardShell({ selection, onLock, list, dock, children }: AppShellProps): ReactNode {
  const home = selection.kind === 'chat-home';
  return (
    <Row weight={1} align="start">
      <MiniPane selection={selection} board onLock={onLock} />
      <BoardArea home={home}>{list}</BoardArea>
      {home ? <HomeTitle /> : <DesktopDetail selection={selection} wide={false} dock={dock}>{children}</DesktopDetail>}
      <RailTipLayer />
    </Row>
  );
}

function ListShell({ selection, onLock, list, fluid = false, dock, bare, children }: AppShellProps): ReactNode {
  const open = useListPaneOpen();
  return (
    <Row weight={1} align="start">
      {open ? <Sidebar selection={selection} onLock={onLock} list={list} bare={bare} /> : <MiniPane selection={selection} onLock={onLock} />}
      <DesktopDetail selection={selection} wide={fluid || !open} dock={dock}>{children}</DesktopDetail>
      <RailTipLayer />
    </Row>
  );
}

function DesktopShell(props: AppShellProps): ReactNode {
  const board = useBoardShown() && props.bare !== true && shellSectionOf(props.selection) === 'chats';
  return board ? <BoardShell {...props} /> : <ListShell {...props} />;
}

const PHONE_TOP = 6;

const phoneBack = (selection: Selection): Selection | null => ('project' in selection ? null : phoneBackOf(selection));

function PhoneBack({ back }: { back: Selection | null }): ReactNode {
  const servers = useServersQuery().data;
  if (back === null) return null;
  return <Crumbs items={[{ label: phoneBackLabel(back, servers), href: routeHash(back) }]} />;
}

function PhonePage({ selection, dock, fill = false, children }: { selection: Selection; dock: boolean; fill?: boolean; children: ReactNode }): ReactNode {
  const insets = useSafeAreaInsets();
  const [own, setOwn] = useState(false);
  const back = own ? null : phoneBack(selection);
  if (dock)
    return (
      <Column weight={fill ? 1 : undefined} padding={{ top: insets.top }} style={FILL_VIEWPORT}>
        {back === null ? null : <PhoneBackBar to={routeHash(back)} label="Back to Chats" />}
        <OwnBackContext.Provider value={setOwn}>{children}</OwnBackContext.Provider>
      </Column>
    );
  return (
    <Column gap={24} padding={{ x: PHONE_PAD, top: insets.top + PHONE_TOP, bottom: PHONE_BOTTOM + (phoneTabOf(selection) === null ? insets.bottom : 0) }}>
      <Column>
        <PhoneBack back={back} />
      </Column>
      {children}
    </Column>
  );
}

function PaneBody({ menu, list }: { menu: boolean; list: ReactNode }): ReactNode {
  const insets = useSafeAreaInsets();
  return (
    <Column weight={1} minHeight={0} padding={{ top: insets.top }}>
      {menu ? <SettingsPane section={null} admin={false} /> : list}
    </Column>
  );
}

function BesidePage({ tab, tabPage }: { tab: PhoneTab; tabPage: (selection: Selection) => ReactNode }): ReactNode {
  const selection = PHONE_TAB_TARGETS[tab];
  if (isPhonePane(selection)) return <PaneBody menu={tab === 'settings'} list={tabPage(selection)} />;
  return <PhonePage selection={selection} dock={false}>{tabPage(selection)}</PhonePage>;
}

function TabSlide({ tab, off, tabPage, children }: { tab: PhoneTab | null; off?: boolean; tabPage: AppShellProps['tabPage']; children: ReactNode }): ReactNode {
  if (tab === null || tabPage === undefined) return children;
  return <SwipeTabs key={tab} tab={tab} off={off} beside={(at) => <BesidePage tab={at} tabPage={tabPage} />}>{children}</SwipeTabs>;
}

function PhonePane({ selection, list, tabPage }: Pick<AppShellProps, 'selection' | 'list' | 'tabPage'>): ReactNode {
  const palette = useKitPalette();
  const menu = selection.kind === 'menu';
  const tab = menu ? 'settings' : 'chats';
  const board = useBoardShown() && !menu;
  useDocumentTitle(menu ? 'Settings' : 'Chats');
  return (
    <Column weight={1} background={palette.bg} style={FULL_PANE}>
      <TabSlide tab={tab} off={board || phoneTabOf(selection) === null} tabPage={tabPage}>
        <PaneBody menu={menu} list={list} />
      </TabSlide>
      <PhoneFooter tab={tab} />
      <RailTipLayer />
    </Column>
  );
}

const backToChats = (): void => {
  go({ kind: 'chat-home' });
};

function PhoneChat({ selection, swipes, children }: { selection: Selection; swipes: boolean; children: ReactNode }): ReactNode {
  const above = useBannerSpace();
  const page = (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={above} style={styles.fill}>
      <PhonePage selection={selection} dock fill>{children}</PhonePage>
    </KeyboardAvoidingView>
  );
  if (selection.kind !== 'chat' || !swipes) return page;
  return <SwipeBack page={selection.id} off={selection.worker !== undefined} onBack={backToChats}>{page}</SwipeBack>;
}

function PhoneDetail({ selection, dock, swipes, bare, tabPage, children }: Pick<AppShellProps, 'selection' | 'tabPage' | 'children'> & { dock: boolean; swipes: boolean; bare: boolean }): ReactNode {
  if (dock && !WEB && (selection.kind === 'chat' || selection.kind === 'chat-new')) return <PhoneChat selection={selection} swipes={swipes}>{children}</PhoneChat>;
  const tab = bare ? null : phoneTabOf(selection);
  return (
    <Column weight={1}>
      <TabSlide tab={tab} tabPage={tabPage}>
        <PageScroll>
          <PhonePage selection={selection} dock={dock}>{children}</PhonePage>
        </PageScroll>
      </TabSlide>
      {tab === null ? null : <PhoneFooter tab={tab} />}
    </Column>
  );
}

function KeptPane({ shown, under, children }: { shown: boolean; under: boolean; children: ReactNode }): ReactNode {
  if (shown) return <View style={styles.fill}>{children}</View>;
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={under ? styles.under : styles.away}>
      {children}
    </View>
  );
}

const keepsPane = (list: ReactNode): boolean => !WEB && list !== null && list !== undefined;

const swipesBack = (selection: Selection, list: ReactNode): boolean => keepsPane(list) && selection.kind === 'chat';

const peeksUnder = (swipes: boolean, selection: Selection): boolean => swipes && selection.kind === 'chat' && selection.worker === undefined;

function PhoneShell({ selection, list, dock = false, bare = false, tabPage, children }: AppShellProps): ReactNode {
  const shown = isPhonePane(selection) && !bare;
  const swipes = !shown && swipesBack(selection, list);
  const peeks = peeksUnder(swipes, selection);
  if (WEB && shown) return <PhonePane selection={selection} list={list} tabPage={tabPage} />;
  return (
    <>
      {shown || keepsPane(list) ? (
        <KeptPane key="pane" shown={shown} under={peeks}>
          <PhonePane selection={selection} list={list} tabPage={tabPage} />
        </KeptPane>
      ) : null}
      {shown ? null : <PhoneDetail key="detail" selection={selection} dock={dock} swipes={swipes} bare={bare} tabPage={tabPage}>{children}</PhoneDetail>}
    </>
  );
}

export function AppShell(props: AppShellProps): ReactNode {
  return useIsNarrow() ? <PhoneShell {...props} /> : <DesktopShell {...props} />;
}
