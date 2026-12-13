import { type ReactNode } from 'react';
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
import { PaneFooter } from './PaneFooter.js';
import { SettingsPane } from './SettingsPane.js';
import { RailTipLayer } from './RailTipLayer.js';
import { TopBarFrame } from './TopBar.js';
import { isAdminSelection, isPhonePane, phoneBackLabel, phoneBackOf, shellSectionOf } from '../../lib/shell-sections.js';
import { useIsNarrow } from '../../lib/media.js';
import { useServersQuery } from '../../lib/queries.js';
import { side } from '../ui/edges.js';
import { CHAT_TOP_BAR, PAGE_PAD, PAGE_TOP, PHONE_PAD, WIDE_WIDTH } from '../ui/sizes.js';
import { listPaneWidth } from '../../lib/pane-width.js';
import { useListPaneOpen } from '../../lib/list-pane-open.js';
import { WEB, webOnly } from '../../lib/style.js';
import { useDocumentTitle } from '../../lib/title.js';

const DETAIL_MAX = WIDE_WIDTH + 2 * PAGE_PAD;
const DETAIL_BOTTOM = 96;
const PHONE_BOTTOM = 48;

const STICKY_LIST = webOnly({ position: 'sticky', top: 0, height: '100vh', zIndex: 2 });
const FILL_VIEWPORT = webOnly({ minHeight: '100vh' });
const FULL_PANE = webOnly({ height: '100dvh', maxHeight: '100dvh' });
const BELOW_TOP_BAR = webOnly({ minHeight: `calc(100vh - ${String(CHAT_TOP_BAR)}px)` });

const styles = StyleSheet.create({ fill: { flex: 1 }, away: { display: 'none' } });

interface AppShellProps {
  selection: Selection;
  onLock: () => void;
  list?: ReactNode;
  fluid?: boolean;
  dock?: boolean;
  bare?: boolean;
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
      <PaneFooter settings={section !== 'chats'} onLock={onLock} />
      <PaneResizeHandle pane={listPaneWidth} edge="right" />
    </Column>
  );
}

const isMainPage = (selection: Selection): boolean => selection.kind === 'chat-home' || selection.kind === 'chat-new';

const dockFill = (dock: boolean, barless: boolean): typeof FILL_VIEWPORT | undefined => (dock ? (barless ? FILL_VIEWPORT : BELOW_TOP_BAR) : undefined);

function DesktopShell({ selection, onLock, list, fluid = false, dock = false, bare, children }: AppShellProps): ReactNode {
  const open = useListPaneOpen();
  const barless = open && isMainPage(selection);
  return (
    <Row weight={1} align="start">
      {open ? <Sidebar selection={selection} onLock={onLock} list={list} bare={bare} /> : null}
      <Column weight={1} minWidth={0}>
        <TopBarFrame hidden={barless}>
          <PageScroll>
            <Column width="100%" maxWidth={fluid || dock || !open ? undefined : DETAIL_MAX} gap={24} padding={dock ? undefined : { x: PAGE_PAD, top: PAGE_TOP, bottom: DETAIL_BOTTOM }} style={dockFill(dock, barless)}>
              {children}
            </Column>
          </PageScroll>
        </TopBarFrame>
      </Column>
      <RailTipLayer />
    </Row>
  );
}

const PHONE_TOP = 6;

const phoneBack = (selection: Selection): Selection | null => ('project' in selection ? null : phoneBackOf(selection));

function PhoneBack({ selection }: { selection: Selection }): ReactNode {
  const servers = useServersQuery().data;
  const back = phoneBack(selection);
  if (back === null) return null;
  return <Crumbs items={[{ label: phoneBackLabel(back, servers), href: routeHash(back) }]} />;
}

function PhonePage({ selection, dock, fill = false, children }: { selection: Selection; dock: boolean; fill?: boolean; children: ReactNode }): ReactNode {
  const insets = useSafeAreaInsets();
  const top = insets.top + (dock && phoneBack(selection) === null ? 0 : PHONE_TOP);
  if (dock)
    return (
      <Column weight={fill ? 1 : undefined} padding={{ top }} style={FILL_VIEWPORT}>
        <Column padding={{ x: PHONE_PAD }}>
          <PhoneBack selection={selection} />
        </Column>
        {children}
      </Column>
    );
  return (
    <Column gap={24} padding={{ x: PHONE_PAD, top, bottom: insets.bottom + PHONE_BOTTOM }}>
      <Column>
        <PhoneBack selection={selection} />
      </Column>
      {children}
    </Column>
  );
}

function PhonePane({ selection, onLock, list }: Pick<AppShellProps, 'selection' | 'onLock' | 'list'>): ReactNode {
  const palette = useKitPalette();
  const insets = useSafeAreaInsets();
  const menu = selection.kind === 'menu';
  useDocumentTitle(menu ? 'Settings' : 'Chats');
  return (
    <Column weight={1} padding={{ top: insets.top, bottom: insets.bottom }} background={palette.bg} style={FULL_PANE}>
      <Column weight={1} minHeight={0}>
        {menu ? <SettingsPane section={null} admin={false} /> : list}
      </Column>
      <PaneFooter settings={menu} onLock={onLock} />
      <RailTipLayer />
    </Column>
  );
}

function PhoneDetail({ selection, dock, children }: { selection: Selection; dock: boolean; children: ReactNode }): ReactNode {
  if (dock && !WEB && selection.kind === 'chat')
    return (
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <PhonePage selection={selection} dock fill>{children}</PhonePage>
      </KeyboardAvoidingView>
    );
  return (
    <Column weight={1}>
      <PageScroll>
        <PhonePage selection={selection} dock={dock}>{children}</PhonePage>
      </PageScroll>
    </Column>
  );
}

const keepsPane = (list: ReactNode): boolean => !WEB && list !== null && list !== undefined;

function PhoneShell({ selection, onLock, list, dock = false, bare = false, children }: AppShellProps): ReactNode {
  const shown = isPhonePane(selection) && !bare;
  if (WEB && shown) return <PhonePane selection={selection} onLock={onLock} list={list} />;
  return (
    <>
      {shown || keepsPane(list) ? (
        <View key="pane" style={shown ? styles.fill : styles.away}>
          <PhonePane selection={selection} onLock={onLock} list={list} />
        </View>
      ) : null}
      {shown ? null : <PhoneDetail key="detail" selection={selection} dock={dock}>{children}</PhoneDetail>}
    </>
  );
}

export function AppShell(props: AppShellProps): ReactNode {
  return useIsNarrow() ? <PhoneShell {...props} /> : <DesktopShell {...props} />;
}
