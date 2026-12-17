import { type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { agentSeed, serverLabel, type BoxServer } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon } from '../Icon.js';
import { hideRailTip, topTip } from '../shell/RailTip.js';
import { useHover } from '../ui/hover.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import { mayAddAgent } from '../../lib/launch-steps.js';
import { go } from '../../lib/nav.js';

const TAB_RADIUS = 8;

const TAB_HEIGHT = AVATAR_SIZE.row + 16;
const NAME_MAX = 180;

const styles = StyleSheet.create({
  row: { flexGrow: 0 },
  tabs: { flexDirection: 'row', alignItems: 'flex-end', paddingRight: TAB_RADIUS },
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

function AgentTab({ box, picked, first, onPick }: { box: BoxServer; picked: boolean; first: boolean; onPick: (id: string) => void }): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const frame = StyleSheet.flatten([styles.tab, picked ? { backgroundColor: palette.border } : null]);
  const name = serverLabel(box);
  return (
    <Pressable accessibilityRole="tab" accessibilityLabel={name} accessibilityState={{ selected: picked }} onPress={() => { onPick(box.id); }} style={frame} {...hover}>
      {picked && !first ? <Curve side="before" /> : null}
      <AgentAvatar seed={agentSeed(box)} src={box.avatar} size={AVATAR_SIZE.row} />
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

export function AgentTabs({ boxes, picked, onPick }: { boxes: BoxServer[]; picked: string | null; onPick: (id: string) => void }): ReactNode {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" accessibilityRole="tablist" style={styles.row} contentContainerStyle={styles.tabs}>
      {boxes.map((box, at) => <AgentTab key={box.id} box={box} picked={box.id === picked} first={at === 0} onPick={onPick} />)}
      {mayAddAgent(activeAccount()?.role) ? <AddAgent /> : null}
    </ScrollView>
  );
}
