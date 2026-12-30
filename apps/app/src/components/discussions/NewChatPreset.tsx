import { type ReactNode } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { TAG_ICONS } from './ChatTags.js';
import { TAG_FIELDS } from '../../lib/chat-tags.js';
import { setNewChatPreset, type NewChatPreset } from '../../lib/new-chat-preset.js';
import { SHRINK } from '../../lib/style.js';

const HEIGHT = 38;

const styles = StyleSheet.create({ chip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: HEIGHT, paddingHorizontal: 10, flexShrink: 1, minWidth: 0 } });

export function PresetChip({ preset }: { preset: NewChatPreset }): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Remove the ${TAG_FIELDS[preset.kind].noun} ${preset.name}`} style={styles.chip} onPress={() => { setNewChatPreset(null); }} {...hover}>
      <Icon name={TAG_ICONS[preset.kind]} size={ICON_SIZE.sm} color={palette.sub} />
      <Text size="md" color={hovered ? 'link' : undefined} numberOfLines={1} style={SHRINK}>{preset.name}</Text>
      <Icon name="close" size={ICON_SIZE.sm} color={hovered ? palette.link : palette.sub} />
    </Pressable>
  );
}
