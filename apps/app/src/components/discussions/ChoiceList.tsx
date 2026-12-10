import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import type { UseQueryResult } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ModelSettings } from '@metro-labs/client/api/model';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { ChoiceRow, ROW_PAD, RowTag, rowHeight } from './MenuParts.js';
import { ZdrBadge, readFailed } from './ModelName.js';
import { accountName, type Account, type MenuGroup, type MenuRow, type ModelMenu } from '../../lib/chat-model-menu.js';
import { ZDR_SHORT, noMatchLine } from '../../lib/chat-zdr.js';
import { logError } from '../../lib/log.js';
import type { ListRead } from '../../lib/model-lists.js';
import { NO_SHRINK, SHRINK } from '../../lib/style.js';

const PLACEHOLDERS = [150, 110, 130] as const;
const RETRY_SLOP = 6;

const styles = StyleSheet.create({ list: { flexGrow: 0, flexShrink: 1, minHeight: 0 } });

interface ListState {
  menu: ModelMenu | null;
  lists: ReadonlyMap<string, ListRead>;
  zdrOnly: boolean;
  at: number | null;
  reveal: boolean;
}

function Line({ text }: { text: string }): ReactNode {
  return (
    <Row padding={{ x: ROW_PAD, y: 10 }}>
      <Text size="sm" color="secondary">{text}</Text>
    </Row>
  );
}

function Failed({ text, onRetry }: { text: string; onRetry: (() => void) | null }): ReactNode {
  return (
    <Row align="center" gap={12} wrap padding={{ x: ROW_PAD, y: 8 }}>
      <Text size="sm" color="danger" style={SHRINK}>{text}</Text>
      {onRetry === null ? null : <Button size="sm" color="secondary" label="Retry" hitSlop={RETRY_SLOP} onPress={onRetry} />}
    </Row>
  );
}

function Placeholders({ count, tall }: { count: number; tall: boolean }): ReactNode {
  return (
    <Skeleton>
      {PLACEHOLDERS.slice(0, count).map((width) => (
        <Row key={width} align="center" minHeight={rowHeight(tall)} padding={{ x: ROW_PAD }}>
          <SkeletonText size="sm" width={width} />
        </Row>
      ))}
    </Skeleton>
  );
}

function ActiveRow({ reveal, children }: { reveal: boolean; children: ReactNode }): ReactNode {
  const ref = useRef<View>(null);
  useEffect(() => {
    const node = ref.current;
    if (reveal && Platform.OS === 'web' && typeof HTMLElement !== 'undefined' && node instanceof HTMLElement) node.scrollIntoView({ block: 'nearest' });
  }, [reveal]);
  return <View ref={ref}>{children}</View>;
}

function GroupHead({ account, note }: { account: Account; note: boolean }): ReactNode {
  return (
    <Fragment>
      <Row align="center" gap={6} padding={{ x: ROW_PAD, top: 8, bottom: 2 }} accessibilityRole="header">
        <Text size="xs" color="secondary" numberOfLines={1} style={SHRINK}>{accountName(account)}</Text>
        {account.zdr ? <View style={NO_SHRINK}><ZdrBadge /></View> : null}
      </Row>
      {account.zdr && note ? (
        <Row padding={{ x: ROW_PAD, bottom: 4 }}>
          <Text size="2xs" color="secondary">{ZDR_SHORT}</Text>
        </Row>
      ) : null}
    </Fragment>
  );
}

export interface RowActions {
  tall: boolean;
  touch: boolean;
  onPick: (row: MenuRow) => void;
  onPoint: (at: number) => void;
}

interface ModelRowProps {
  row: MenuRow;
  at: number;
  state: ListState;
  actions: RowActions;
}

function ModelRow({ row, at, state, actions }: ModelRowProps): ReactNode {
  const active = state.at === at;
  return (
    <ActiveRow reveal={active && state.reveal}>
      <ChoiceRow label={row.label} checked={row.selected} lit={active && !actions.touch} tall={actions.tall} onPress={() => { actions.onPick(row); }}
        onPoint={actions.touch ? undefined : () => { actions.onPoint(at); }} trailing={row.context === '' ? null : <RowTag text={row.context} />}>
        <Text size="sm" numberOfLines={1} style={SHRINK}>{row.name}</Text>
        {row.main ? <RowTag text="Default" /> : null}
      </ChoiceRow>
    </ActiveRow>
  );
}

interface PaneProps {
  group: MenuGroup;
  offset: number;
  waiting: number;
  state: ListState;
  actions: RowActions;
}

function Pane({ group, offset, waiting, state, actions }: PaneProps): ReactNode {
  const pane = group.pane;
  if (pane.kind === 'loading') return <Placeholders count={waiting} tall={actions.tall} />;
  if (pane.kind === 'failed') return <Failed text={`Could not list the models of ${group.account.title}.`} onRetry={state.lists.get(group.account.id)?.retry ?? null} />;
  if (pane.rows.length === 0) return <Line text="No model is listed." />;
  return pane.rows.map((row, index) => <ModelRow key={row.id} row={row} at={offset + index} state={state} actions={actions} />);
}

const offsetOf = (menu: ModelMenu, index: number): number => menu.groups.slice(0, index).reduce((sum, group) => sum + (group.pane.kind === 'models' ? group.pane.rows.length : 0), menu.lead === null ? 0 : 1);

function Groups({ menu, state, actions, maxHeight }: { menu: ModelMenu; state: ListState; actions: RowActions; maxHeight: number }): ReactNode {
  const waiting = menu.groups.length > 1 ? 2 : 3;
  const frame = StyleSheet.flatten([styles.list, { maxHeight }]);
  return (
    <ScrollView style={frame} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
      {menu.lead === null ? null : <ModelRow row={menu.lead} at={0} state={state} actions={actions} />}
      {menu.groups.map((group, index) => (
        <Fragment key={group.account.id}>
          {group.head ? <GroupHead account={group.account} note={!menu.searching} /> : null}
          <Pane group={group} offset={offsetOf(menu, index)} waiting={waiting} state={state} actions={actions} />
        </Fragment>
      ))}
    </ScrollView>
  );
}

interface ChoiceListProps {
  read: UseQueryResult<ModelSettings>;
  state: ListState;
  actions: RowActions;
  maxHeight: number;
}

export function ChoiceList({ read, state, actions, maxHeight }: ChoiceListProps): ReactNode {
  if (read.data === undefined && !readFailed(read)) return <Placeholders count={3} tall={actions.tall} />;
  if (read.data === undefined) return <Failed text="Could not read this agent's models." onRetry={() => { read.refetch().catch(logError('model read')); }} />;
  const menu = state.menu;
  if (menu === null) return <Line text="No model is set up for this agent yet." />;
  if (menu.noAccount) return <Line text="No account of this agent's Gateway route is signed in." />;
  if (menu.noMatch) return <Line text={noMatchLine(state.zdrOnly)} />;
  return <Groups menu={menu} state={state} actions={actions} maxHeight={maxHeight} />;
}
