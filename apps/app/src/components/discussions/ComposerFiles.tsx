import { type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Image } from '@stage-labs/kit/react-native/image';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon, type IconName } from '../Icon.js';
import { hideRailTip, topTip } from '../shell/RailTip.js';
import { useHover } from '../ui/hover.js';
import { Skeleton, SkeletonBlock } from '../ui/Skeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { sizeWords, type PickedFile } from '../../lib/chat-files.js';
import { PICK_SOURCES, type PickSource } from '../../lib/chat-pick.js';
import { SHRINK } from '../../lib/style.js';

const THUMB = 32;
const CHIP_MAX = 240;
const ATTACH = 38;
const PULL = -12;
const ICON_RADIUS = Math.round(ICON_SIZE.lg / 4);

const styles = StyleSheet.create({
  attach: { width: ATTACH, height: ATTACH, borderRadius: ATTACH / 2, alignItems: 'center', justifyContent: 'center' },
  pull: { marginRight: PULL },
  thumb: { width: THUMB, height: THUMB, borderRadius: 6 },
  dim: { opacity: 0.4 },
});

const SOURCE_BUTTONS: Record<PickSource, { label: string; tip: string; icon: IconName }> = {
  files: { label: 'Attach files', tip: 'Attach', icon: 'plus' },
  photos: { label: 'Attach photos', tip: 'Image', icon: 'image' },
};

const SOURCE_ORDER: readonly PickSource[] = ['files', 'photos'];

const SOURCES = SOURCE_ORDER.filter((source) => PICK_SOURCES.includes(source));

const pulled = (index: number): boolean => index < SOURCES.length - 1;

interface AttachProps {
  source: PickSource;
  pull: boolean;
  disabled: boolean;
  onPick: (source: PickSource) => void;
}

function AttachButton({ source, pull, disabled, onPick }: AttachProps): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const frame = ({ pressed }: { pressed: boolean }): ViewStyle => StyleSheet.flatten([styles.attach, pressed ? { backgroundColor: palette.border } : null, pull ? styles.pull : null, disabled ? styles.dim : null]);
  const { label, tip, icon } = SOURCE_BUTTONS[source];
  const shown = topTip(tip);
  const enter = (event: { currentTarget: unknown }): void => {
    hover.onHoverIn();
    shown.onHoverIn(event);
  };
  const leave = (): void => {
    hover.onHoverOut();
    hideRailTip();
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={() => { onPick(source); }} onPressIn={hideRailTip} onHoverIn={enter} onHoverOut={leave} style={frame}>
      <Icon name={icon} size={ICON_SIZE.lg} color={hovered && !disabled ? palette.link : palette.text} />
    </Pressable>
  );
}

export function AttachButtons({ disabled, onPick }: { disabled: boolean; onPick: (source: PickSource) => void }): ReactNode {
  return (
    <Row align="center">
      {SOURCES.map((source, index) => <AttachButton key={source} source={source} pull={pulled(index)} disabled={disabled} onPick={onPick} />)}
    </Row>
  );
}

function AttachSlot({ pull }: { pull: boolean }): ReactNode {
  return (
    <View style={StyleSheet.flatten([styles.attach, pull ? styles.pull : null])}>
      <SkeletonBlock width={ICON_SIZE.lg} height={ICON_SIZE.lg} radius={ICON_RADIUS} />
    </View>
  );
}

export function AttachPlaceholder(): ReactNode {
  return (
    <Skeleton>
      <Row align="center">
        {SOURCES.map((source, index) => <AttachSlot key={source} pull={pulled(index)} />)}
      </Row>
    </Skeleton>
  );
}

function PickedChip({ file, onRemove }: { file: PickedFile; onRemove: () => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={8} radius={8} padding={{ left: 6, right: 4, y: 4 }} background={palette.inputBg} maxWidth={CHIP_MAX}>
      {file.preview === null ? (
        <Column width={THUMB} height={THUMB} align="center" justify="center">
          <Icon name="file" size={ICON_SIZE.md} color={palette.sub} />
        </Column>
      ) : (
        <Image url={file.preview} description="" fit="cover" style={styles.thumb} />
      )}
      <Column minWidth={0} style={SHRINK}>
        <Text size="xs" fontWeight="semibold" numberOfLines={1}>{file.name}</Text>
        <Text size="3xs" color="secondary">{sizeWords(file.size)}</Text>
      </Column>
      <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${file.name}`} hitSlop={6} onPress={onRemove}>
        <Icon name="close" size={ICON_SIZE.sm} color={palette.sub} />
      </Pressable>
    </Row>
  );
}

export function PickedChips({ files, onRemove }: { files: readonly PickedFile[]; onRemove: (key: string) => void }): ReactNode {
  if (files.length === 0) return null;
  return (
    <Row wrap gap={8} padding={{ bottom: 4 }}>
      {files.map((file) => <PickedChip key={file.key} file={file} onRemove={() => { onRemove(file.key); }} />)}
    </Row>
  );
}
