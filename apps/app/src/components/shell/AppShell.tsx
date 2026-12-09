import { type ReactNode } from 'react';
import { KeyboardAvoidingView, StyleSheet } from 'react-native';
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
import { PaneToggle } from './PaneToggle.js';
import { SettingsPane } from './SettingsPane.js';
import { RailTipLayer } from './RailTipLayer.js';
import { isAdminSelection, isPhonePane, phoneBackLabel, phoneBackOf, shellSectionOf } from '../../lib/shell-sections.js';
import { useIsNarrow } from '../../lib/media.js';
import { useServersQuery } from '../../lib/queries.js';
import { side } from '../ui/edges.js';
import { PAGE_PAD, PAGE_TOP, PANE_GUTTER, PHONE_PAD, WIDE_WIDTH } from '../ui/sizes.js';
import { listPaneWidth } from '../../lib/pane-width.js';
import { useListPaneOpen } from '../../lib/list-pane-open.js';
import { WEB, webOnly } from '../../lib/style.js';
import { useDocumentTitle } from '../../lib/title.js';

const DETAIL_MAX = WIDE_WIDTH + 2 * PAGE_PAD;
const DETAIL_BOTTOM = 96;
const PHONE_BOTTOM = 48;

const STICKY_LIST = webOnly({ position: 'sticky', top: 0, height: '100vh', zIndex: 2 });
const FILL_VIEWPORT = webOnly({ minHeight: '100vh' });
const FULL_PANE = webOnly({ height: '100vh' });
const PANE_HEAD = 80;

const styles = StyleSheet.create({ fill: { flex: 1 } });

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
    <Column width={listWidth} border={{ right: side(palette.border) }} style={STICKY_LIST}>
      <Column weight={1} minHeight={0}>
        {bare ? null : pane}
      </Column>
      <PaneFooter settings={section !== 'chats'} onLock={onLock} />
      <PaneResizeHandle pane={listPaneWidth} edge="right" />
    </Column>
  );
}

function ClosedSidebar(): ReactNode {
  const palette = useKitPalette();
  return (
    <Column border={{ right: side(palette.border) }} style={STICKY_LIST}>
      <Row height={PANE_HEAD} align="center" padding={{ x: PANE_GUTTER }}>
        <PaneToggle />
      </Row>
    </Column>
  );
}

function DesktopShell({ selection, onLock, list, fluid = false, dock = false, bare, children }: AppShellProps): ReactNode {
  const open = useListPaneOpen();
  return (
    <Row weight={1} align="start">
      {open ? <Sidebar selection={selection} onLock={onLock} list={list} bare={bare} /> : <ClosedSidebar />}
      <Column weight={1} minWidth={0}>
        <PageScroll>
          <Column width="100%" maxWidth={fluid || dock ? undefined : DETAIL_MAX} gap={24} padding={dock ? undefined : { x: PAGE_PAD, top: PAGE_TOP, bottom: DETAIL_BOTTOM }} style={dock ? FILL_VIEWPORT : undefined}>
            {children}
          </Column>
        </PageScroll>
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
  const insets = useSafeAreaInsets();
  const menu = selection.kind === 'menu';
  useDocumentTitle(menu ? 'Settings' : 'Chats');
  return (
    <Column weight={1} padding={{ top: insets.top, bottom: insets.bottom }} style={FULL_PANE}>
      <Column weight={1} minHeight={0}>
        {menu ? <SettingsPane section={null} admin={false} /> : list}
      </Column>
      <PaneFooter settings={menu} onLock={onLock} />
      <RailTipLayer />
    </Column>
  );
}

function PhoneShell({ selection, onLock, list, dock = false, bare = false, children }: AppShellProps): ReactNode {
  if (isPhonePane(selection) && !bare) return <PhonePane selection={selection} onLock={onLock} list={list} />;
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

export function AppShell(props: AppShellProps): ReactNode {
  return useIsNarrow() ? <PhoneShell {...props} /> : <DesktopShell {...props} />;
}
