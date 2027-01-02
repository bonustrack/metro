import { type ReactNode, useState } from 'react';
import { KeyboardAvoidingView, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { routeHash } from '@metro-labs/client/route';
import { type Selection } from '@metro-labs/client/selection';
import { PageScroll } from '../PageScroll.js';
import { PaneResizeHandle } from './PaneResizeHandle.js';
import { OwnBackContext } from './own-back.js';
import { useBannerSpace } from './OfflineBanner.js';
import { PhoneFooter } from './PhoneFooter.js';
import { PhoneFrame, StillPage } from './PhoneFrame.js';
import { PhoneBackBar } from './PhonePane.js';
import { SettingsPane } from './SettingsPane.js';
import { Rail } from './Rail.js';
import { RailTipLayer } from './RailTipLayer.js';
import { SwipeBack } from './SwipeBack.js';
import { SwipeTabs } from './SwipeTabs.js';
import { TopBarFrame } from './TopBar.js';
import { PHONE_TAB_TARGETS, type PhoneTab, isAdminSelection, isPhonePane, phoneBackOf, phoneTabOf, shellSectionOf } from '../../lib/shell-sections.js';
import { useListPaneOpen } from '../../lib/list-pane-open.js';
import { useIsNarrow } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { side } from '../ui/edges.js';
import { CHAT_TOP_BAR, PAGE_PAD, PAGE_TOP, PHONE_PAD, WIDE_WIDTH } from '../ui/sizes.js';
import { useBoardShown } from '../../lib/board-shown.js';
import { listPaneWidth } from '../../lib/pane-width.js';
import { belowBanner, screenLess, WEB, webOnly } from '../../lib/style.js';
import { useDocumentTitle } from '../../lib/title.js';

const DETAIL_MAX = WIDE_WIDTH + 2 * PAGE_PAD;
const DETAIL_BOTTOM = 96;
const PHONE_BOTTOM = 48;

const STICKY_LIST = webOnly({ position: 'sticky', top: belowBanner(), height: screenLess(), zIndex: 2 });
const FILL_VIEWPORT = webOnly({ minHeight: screenLess() });
const FULL_PANE = webOnly({ height: screenLess(0, 'dvh'), maxHeight: screenLess(0, 'dvh') });
const BELOW_TOP_BAR = webOnly({ minHeight: screenLess(CHAT_TOP_BAR) });

const styles = StyleSheet.create({ fill: { flex: 1 }, clip: { flex: 1, overflow: 'hidden' }, away: { display: 'none' }, under: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } });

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

function SidePane({ selection, list, bare = false, full }: Pick<AppShellProps, 'selection' | 'list' | 'bare'> & { full: boolean }): ReactNode {
  const palette = useKitPalette();
  const width = listPaneWidth.use();
  const pane = list ?? <SettingsPane section={shellSectionOf(selection)} admin={isAdminSelection(selection)} />;
  return (
    <Column weight={full ? 1 : undefined} minWidth={0} width={full ? undefined : width} border={full ? undefined : { right: side(palette.border) }} background={palette.bg} style={STICKY_LIST}>
      {bare ? null : pane}
      {full ? null : <PaneResizeHandle pane={listPaneWidth} edge="right" />}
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

function DesktopShell({ selection, onLock, list, fluid = false, dock, bare = false, children }: AppShellProps): ReactNode {
  const open = useListPaneOpen();
  const full = useBoardShown() && !bare && selection.kind === 'chat-home';
  return (
    <Row weight={1} align="start">
      <Rail selection={selection} bare={bare} closes={!bare && !full} onLock={onLock} />
      {open || full ? <SidePane selection={selection} list={list} bare={bare} full={full} /> : null}
      {full ? <HomeTitle /> : <DesktopDetail selection={selection} wide={fluid || !open} dock={dock}>{children}</DesktopDetail>}
      <RailTipLayer />
    </Row>
  );
}

const PHONE_TOP = 6;

const pagePadding = (insets: { top: number }): { x: number; top: number; bottom: number } => ({ x: PHONE_PAD, top: insets.top + PHONE_TOP, bottom: PHONE_BOTTOM });

function TabPage({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={24} padding={pagePadding(useSafeAreaInsets())}>{children}</Column>;
}

function DockPage({ selection, fill = false, children }: { selection: Selection; fill?: boolean; children: ReactNode }): ReactNode {
  const insets = useSafeAreaInsets();
  const [own, setOwn] = useState(false);
  const back = own ? null : phoneBackOf(selection);
  return (
    <Column weight={fill ? 1 : undefined} padding={{ top: insets.top }} style={FILL_VIEWPORT}>
      {back === null ? null : <PhoneBackBar to={routeHash(back)} label="Back to Chats" />}
      <OwnBackContext.Provider value={setOwn}>{children}</OwnBackContext.Provider>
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
  return <TabPage>{tabPage(selection)}</TabPage>;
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
      <DockPage selection={selection} fill>{children}</DockPage>
    </KeyboardAvoidingView>
  );
  if (selection.kind !== 'chat' || !swipes) return page;
  return <SwipeBack page={selection.id} off={selection.worker !== undefined} onBack={backToChats}>{page}</SwipeBack>;
}

function UnderPage({ to, tabPage }: { to: Selection; tabPage: (selection: Selection) => ReactNode }): ReactNode {
  const tab = phoneTabOf(to);
  if (tab === null) return <StillPage selection={to}>{tabPage(to)}</StillPage>;
  return (
    <>
      <View style={styles.clip}>
        <BesidePage tab={tab} tabPage={tabPage} />
      </View>
      <PhoneFooter tab={tab} />
    </>
  );
}

function PhoneDetail({ selection, dock, swipes, bare, tabPage, children }: Pick<AppShellProps, 'selection' | 'tabPage' | 'children'> & { dock: boolean; swipes: boolean; bare: boolean }): ReactNode {
  if (dock && !WEB && (selection.kind === 'chat' || selection.kind === 'chat-new')) return <PhoneChat selection={selection} swipes={swipes}>{children}</PhoneChat>;
  if (dock) return <PageScroll><DockPage selection={selection}>{children}</DockPage></PageScroll>;
  const tab = bare ? null : phoneTabOf(selection);
  if (tab === null) return <PhoneFrame selection={selection} under={(to) => (tabPage === undefined ? null : <UnderPage to={to} tabPage={tabPage} />)}>{children}</PhoneFrame>;
  return (
    <Column weight={1}>
      <TabSlide tab={tab} tabPage={tabPage}>
        <PageScroll>
          <TabPage>{children}</TabPage>
        </PageScroll>
      </TabSlide>
      <PhoneFooter tab={tab} />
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

const peeksUnder = (list: ReactNode, selection: Selection): boolean => keepsPane(list) && (selection.kind === 'chat' ? selection.worker === undefined : phoneBackOf(selection)?.kind === 'chat-home');

function PhoneShell({ selection, list, dock = false, bare = false, tabPage, children }: AppShellProps): ReactNode {
  const shown = isPhonePane(selection) && !bare;
  const swipes = swipesBack(selection, list);
  const peeks = peeksUnder(list, selection);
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
