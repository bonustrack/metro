import { Fragment, type ReactNode } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { SortableItem, SortableList, SortableScope } from '@stage-labs/kit/react-native/sortable';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { movedItems, type SortMove } from '@stage-labs/kit/sortable';
import { Icon } from '../Icon.js';
import { side } from '../ui/edges.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { HEAD_BOTTOM, HEAD_TOP } from './ChatSectionHead.js';
import { ROW_PAD } from './MenuParts.js';
import { ZdrBadge, type SettingsRead } from './ModelName.js';
import { ModelRow, rowId, type RowActions } from './ModelRow.js';
import { accountName, type Account, type MenuGroup, type MenuRow, type ModelMenu } from '../../lib/chat-model-menu.js';
import { ZDR_SHORT } from '../../lib/chat-zdr.js';
import type { ListRead } from '../../lib/model-lists.js';
import { SHRINK } from '../../lib/style.js';
import { hoverColor } from '../../lib/theme.js';

const PLACEHOLDERS = [150, 110, 130] as const;
const RETRY_SLOP = 6;
const FAVORITE_LIST = 'model-favorites';

const styles = StyleSheet.create({
  textAction: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  caption: { letterSpacing: 1, textTransform: 'uppercase' },
  next: { flexDirection: 'row', paddingHorizontal: ROW_PAD, alignItems: 'center', gap: 10, minHeight: 42 },
});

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

function Placeholders(): ReactNode {
  return (
    <Skeleton>
      {PLACEHOLDERS.map((width) => (
        <Row key={width} align="center" minHeight={60} padding={{ x: ROW_PAD }}>
          <SkeletonText size="sm" width={width} />
        </Row>
      ))}
    </Skeleton>
  );
}

function Caption({ title, account }: { title: string; account?: Account }): ReactNode {
  return (
    <Row align="center" gap={6} padding={{ x: ROW_PAD, top: HEAD_TOP, bottom: HEAD_BOTTOM }} accessibilityRole="header">
      <Text size="2xs" color="secondary" numberOfLines={1} style={[styles.caption, SHRINK]}>{title}</Text>
      {account?.zdr === true ? <ZdrBadge /> : null}
    </Row>
  );
}

function AllModels({ open, count }: { open: () => void; count: number | null }): ReactNode {
  const palette = useKitPalette();
  const [over, hover] = useHover();
  return (
    <Column padding={{ top: 10 }} gap={8}>
      <Row border={{ top: side(palette.border) }} />
      <Pressable accessibilityRole="button" accessibilityLabel={count === null ? 'All models' : `All models, ${String(count)}`} onPress={open} testID="all-models"
        style={[styles.next, over && { backgroundColor: hoverColor(palette) }]} {...hover}>
        <Icon name="layers" size={18} color={palette.text} />
        <Column weight={1}><Text size="md">All models</Text></Column>
        <Row align="center" gap={6}>
          <Text size="sm" color="secondary">{count}</Text>
          <Icon name="chevronRight" size={ICON_SIZE.sm} color={palette.sub} />
        </Row>
      </Pressable>
    </Column>
  );
}

function Empty({ all, reset }: { all: boolean; reset: () => void }): ReactNode {
  return (
    <Column gap={6} align="center" padding={{ x: 16, y: 28 }}>
      <Text size="md">{all ? 'No models found' : 'No favorites yet'}</Text>
      <Text size="sm" color="text">{all ? 'Try another name or clear your filters.' : 'Star a model in All models to keep it here.'}</Text>
      {all ? <Pressable accessibilityRole="button" accessibilityLabel="Show all models" onPress={reset} style={styles.textAction}>
        <Text size="sm">Show all models</Text>
      </Pressable> : null}
    </Column>
  );
}

function FavoriteRows({ rows, actions }: { rows: MenuRow[]; actions: RowActions }): ReactNode {
  const palette = useKitPalette();
  const ids = rows.map(rowId);
  const onMove = (move: SortMove): void => { actions.onOrder(movedItems(rows, null, move.fromIndex, move.toIndex).source); };
  return (
    <SortableScope>
      <SortableList listId={FAVORITE_LIST} itemIds={ids} indicator="shift" keyboard={false} touchAction="pan-y" onMove={onMove}>
        {rows.map((row) => (
          <SortableItem key={rowId(row)} itemId={rowId(row)}>
            {({ dragging }) => <Column background={dragging ? palette.border : undefined}><ModelRow row={row} actions={actions} /></Column>}
          </SortableItem>
        ))}
      </SortableList>
    </SortableScope>
  );
}

interface GroupProps {
  menu: ModelMenu;
  actions: RowActions;
  lists: ReadonlyMap<string, ListRead>;
}

function AccountRows({ group, actions, read }: { group: MenuGroup; actions: RowActions; read: ListRead | undefined }): ReactNode {
  const { account, pane } = group;
  if (pane.kind === 'loading') return <Placeholders />;
  if (pane.kind === 'failed') return <Failed text={`Could not list the models of ${account.title}.`} onRetry={read?.retry ?? null} />;
  if (pane.rows.length === 0) return <Line text="No model is listed." />;
  return pane.rows.map((row) => <ModelRow key={row.id} row={row} actions={actions} />);
}

function Catalog({ menu, actions, lists }: GroupProps): ReactNode {
  return (
    <>
      {menu.lead === null ? null : <><Caption title="Default" /><ModelRow row={menu.lead} actions={actions} lead /></>}
      {menu.groups.map((group) => (
        <Fragment key={group.account.id}>
          <Caption title={accountName(group.account)} account={group.account} />
          {group.account.zdr && !menu.searching ? <Line text={ZDR_SHORT} /> : null}
          <AccountRows group={group} actions={actions} read={lists.get(group.account.id)} />
        </Fragment>
      ))}
    </>
  );
}

function Favorites({ menu, actions, open }: Pick<GroupProps, 'menu' | 'actions'> & { open: () => void }): ReactNode {
  const selected = menu.rows.find((row) => row.selected && !row.favorite);
  const waiting = menu.favorites?.kind === 'loading' || (menu.favorites === null && menu.count === null);
  return (
    <>
      {selected === undefined ? null : <><Caption title="Selected" /><ModelRow row={selected} actions={actions} lead={selected === menu.lead} /></>}
      {waiting ? <Placeholders /> : menu.favorites?.kind === 'models' ? (
        <>
          <Caption title="Favorites" />
          <FavoriteRows rows={menu.favorites.rows} actions={actions} />
        </>
      ) : <Empty all={false} reset={open} />}
      <AllModels open={open} count={menu.count} />
    </>
  );
}

interface ChoiceListProps extends Omit<GroupProps, 'menu'> {
  menu: ModelMenu | null;
  read: SettingsRead;
  open: () => void;
  reveal: () => void;
}

function hiddenWords({ older, spent }: ModelMenu['hidden']): string {
  const versions = older === 0 ? [] : [`${String(older)} older ${older === 1 ? 'version' : 'versions'}`];
  const empty = spent === 0 ? [] : [`${String(spent)} ${spent === 1 ? 'model' : 'models'} without credit`];
  return `${[...versions, ...empty].join(' and ')} hidden`;
}

function HiddenNotice({ menu, reveal }: { menu: ModelMenu; reveal: () => void }): ReactNode {
  return (
    <Row align="center" justify="spaceBetween" gap={8} padding={{ x: ROW_PAD }}>
      <Text size="sm" style={SHRINK}>{hiddenWords(menu.hidden)}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Show hidden models" onPress={reveal} style={styles.textAction}>
        <Text size="sm" color="link">Show all</Text>
      </Pressable>
    </Row>
  );
}

function Results({ menu, actions, lists, open, reveal }: GroupProps & Pick<ChoiceListProps, 'open' | 'reveal'>): ReactNode {
  const notice = menu.hidden.older + menu.hidden.spent === 0 ? null : <HiddenNotice menu={menu} reveal={reveal} />;
  if (menu.noMatch && notice === null) return <Empty all reset={open} />;
  return (
    <>
      {menu.searching ? notice : null}
      <Catalog menu={menu} actions={actions} lists={lists} />
      {menu.searching ? null : notice}
    </>
  );
}

export function ChoiceList({ read, menu, actions, lists, open, reveal }: ChoiceListProps): ReactNode {
  if (read.data === undefined && !read.failed) return <Placeholders />;
  if (read.data === undefined) return <Failed text="Could not read this agent's models." onRetry={read.retry} />;
  if (menu === null) return <Line text="No model is set up for this agent yet." />;
  if (menu.noAccount) return <Line text="No account of this agent's Gateway route is signed in." />;
  if (!actions.all) return <Favorites menu={menu} actions={actions} open={open} />;
  return <Results menu={menu} actions={actions} lists={lists} open={open} reveal={reveal} />;
}
