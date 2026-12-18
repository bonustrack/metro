import { type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SortableItem, SortableList, SortableScope } from '@stage-labs/kit/react-native/sortable';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { movedItems, type SortMove } from '@stage-labs/kit/sortable';
import { agentSeed, serverLabel, type BoxServer } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { AgentAvatar } from '../AgentAvatar.js';
import { ClosedDot } from './AgentClosed.js';
import { Icon } from '../Icon.js';
import { hideRailTip, topTip } from '../shell/RailTip.js';
import { useHover } from '../ui/hover.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import { chatGate, useBoxStatus } from '../../lib/chat-queries.js';
import { mayAddAgent } from '../../lib/launch-steps.js';
import { go } from '../../lib/nav.js';

const TAB_RADIUS = 8;

const TAB_HEIGHT = AVATAR_SIZE.row + 16;
const NAME_MAX = 180;
const TAB_LIST = 'new-chat-agents';

const styles = StyleSheet.create({
  row: { flexGrow: 0 },
  tabs: { flexDirection: 'row', alignItems: 'flex-end', paddingLeft: 2 * TAB_RADIUS, paddingRight: TAB_RADIUS },
  list: { alignItems: 'flex-end' },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 8, height: TAB_HEIGHT, paddingLeft: 10, paddingRight: 14, borderTopLeftRadius: TAB_RADIUS, borderTopRightRadius: TAB_RADIUS },
  name: { flexShrink: 1, minWidth: 0, maxWidth: NAME_MAX },
  add: { width: TAB_HEIGHT, height: TAB_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  curve: { position: 'absolute', bottom: 0, width: TAB_RADIUS, height: TAB_RADIUS },
  before: { left: -TAB_RADIUS },
  after: { right: -TAB_RADIUS },
  cut: { width: TAB_RADIUS, height: TAB_RADIUS },
  cutBefore: { borderBottomRightRadius: TAB_RADIUS },
  cutAfter: { borderBottomLeftRadius: TAB_RADIUS },
});

function Curve({ side }: { side: 'before' | 'after' }): ReactNode {
  const palette = useKitPalette();
  const fill = StyleSheet.flatten([styles.curve, styles[side], { backgroundColor: palette.border }]);
  const cut = StyleSheet.flatten([styles.cut, side === 'before' ? styles.cutBefore : styles.cutAfter, { backgroundColor: palette.bg }]);
  return (
    <View pointerEvents="none" style={fill}>
      <View style={cut} />
    </View>
  );
}

function useClosedWhy(box: BoxServer): string | null {
  const gate = chatGate(box, useBoxStatus(box.host));
  return gate.kind === 'closed' ? gate.why : null;
}

function AgentTab({ box, picked, onPick }: { box: BoxServer; picked: boolean; onPick: (id: string) => void }): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const why = useClosedWhy(box);
  const frame = StyleSheet.flatten([styles.tab, picked ? { backgroundColor: palette.border } : null]);
  const name = serverLabel(box);
  const enter = (event: { currentTarget: unknown }): void => {
    hover.onHoverIn();
    if (why !== null) topTip(why).onHoverIn(event);
  };
  const leave = (): void => {
    hover.onHoverOut();
    hideRailTip();
  };
  return (
    <Pressable accessibilityRole="tab" accessibilityLabel={name} accessibilityHint={why ?? undefined} aria-selected={picked} onPress={() => { hideRailTip(); onPick(box.id); }} onPressIn={hideRailTip} style={frame} onHoverIn={enter} onHoverOut={leave}>
      {picked ? <Curve side="before" /> : null}
      <View>
        <AgentAvatar seed={agentSeed(box)} src={box.avatar} size={AVATAR_SIZE.row} />
        {why === null ? null : <ClosedDot ring={picked ? palette.border : undefined} />}
      </View>
      <Text size="md" color={picked || hovered ? 'link' : 'secondary'} fontWeight={picked ? 'semibold' : undefined} numberOfLines={1} style={styles.name}>{name}</Text>
      {picked ? <Curve side="after" /> : null}
    </Pressable>
  );
}

function AddAgent(): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const tip = topTip('New agent');
  const enter = (event: { currentTarget: unknown }): void => {
    hover.onHoverIn();
    tip.onHoverIn(event);
  };
  const leave = (): void => {
    hover.onHoverOut();
    hideRailTip();
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="New agent" onPress={() => { hideRailTip(); go({ kind: 'launch' }); }} onHoverIn={enter} onHoverOut={leave} style={styles.add}>
      <Icon name="plus" size={ICON_SIZE.md} color={hovered ? palette.link : palette.sub} />
    </Pressable>
  );
}

interface AgentTabsProps {
  boxes: BoxServer[];
  picked: string | null;
  onPick: (id: string) => void;
  onOrder: (ids: string[]) => void;
}

export function AgentTabs({ boxes, picked, onPick, onOrder }: AgentTabsProps): ReactNode {
  const ids = boxes.map((box) => box.id);
  const onMove = (move: SortMove): void => {
    const next = movedItems(ids, null, move.fromIndex, move.toIndex).source;
    if (next.join() !== ids.join()) onOrder(next);
  };
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" accessibilityRole="tablist" style={styles.row} contentContainerStyle={styles.tabs}>
      <SortableScope>
        <SortableList listId={TAB_LIST} itemIds={ids} direction="horizontal" indicator="shift" keyboard={false} touchAction="pan-x" onMove={onMove} style={styles.list}>
          {boxes.map((box) => (
            <SortableItem key={box.id} listId={TAB_LIST} itemId={box.id}>
              <AgentTab box={box} picked={box.id === picked} onPick={onPick} />
            </SortableItem>
          ))}
        </SortableList>
      </SortableScope>
      {mayAddAgent(activeAccount()?.role) ? <AddAgent /> : null}
    </ScrollView>
  );
}
