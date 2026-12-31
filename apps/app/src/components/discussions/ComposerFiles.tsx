import { type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Image } from '@stage-labs/kit/react-native/image';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { hideRailTip, topTip } from '../shell/RailTip.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { isInlineImage, sizeWords, type PickedFile } from '../../lib/chat-files.js';
import { SHRINK } from '../../lib/style.js';

const THUMB = 32;
const CHIP_MAX = 240;
const ATTACH = 38;

const styles = StyleSheet.create({
  attach: { width: ATTACH, height: ATTACH, borderRadius: ATTACH / 2, alignItems: 'center', justifyContent: 'center' },
  thumb: { width: THUMB, height: THUMB, borderRadius: 6 },
  dim: { opacity: 0.4 },
  open: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
});

export function AttachButton({ disabled, onPick }: { disabled: boolean; onPick: () => void }): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const frame = ({ pressed }: { pressed: boolean }): ViewStyle => StyleSheet.flatten([styles.attach, pressed ? { backgroundColor: palette.border } : null, disabled ? styles.dim : null]);
  const shown = topTip('Attach');
  const enter = (event: { currentTarget: unknown }): void => {
    hover.onHoverIn();
    shown.onHoverIn(event);
  };
  const leave = (): void => {
    hover.onHoverOut();
    hideRailTip();
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Attach files" disabled={disabled} onPress={onPick} onPressIn={hideRailTip} onHoverIn={enter} onHoverOut={leave} style={frame}>
      <Icon name="plus" size={ICON_SIZE.lg} color={hovered && !disabled ? palette.link : palette.text} />
    </Pressable>
  );
}

function Thumb({ file }: { file: PickedFile }): ReactNode {
  const palette = useKitPalette();
  if (file.preview !== null && isInlineImage(file.type)) return <Image url={file.preview} description="" fit="cover" style={styles.thumb} />;
  return (
    <Column width={THUMB} height={THUMB} align="center" justify="center">
      <Icon name={file.preview === null ? 'file' : 'playFilled'} size={ICON_SIZE.md} color={palette.sub} />
    </Column>
  );
}

function PickedChip({ file, onOpen, onRemove }: { file: PickedFile; onOpen: () => void; onRemove: () => void }): ReactNode {
  const palette = useKitPalette();
  const shown = (
    <>
      <Thumb file={file} />
      <Column minWidth={0} style={SHRINK}>
        <Text size="xs" fontWeight="semibold" numberOfLines={1}>{file.name}</Text>
        <Text size="3xs" color="secondary">{sizeWords(file.size)}</Text>
      </Column>
    </>
  );
  return (
    <Row align="center" gap={8} radius={8} padding={{ left: 6, right: 4, y: 4 }} background={palette.inputBg} maxWidth={CHIP_MAX}>
      {file.preview === null ? (
        <View style={styles.open}>{shown}</View>
      ) : (
        <Pressable accessibilityRole="button" accessibilityLabel={`Open ${file.name}`} onPress={onOpen} style={({ pressed }) => [styles.open, pressed ? styles.pressed : null]}>{shown}</Pressable>
      )}
      <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${file.name}`} hitSlop={6} onPress={onRemove}>
        <Icon name="close" size={ICON_SIZE.sm} color={palette.sub} />
      </Pressable>
    </Row>
  );
}

export function PickedChips({ files, onOpen, onRemove }: { files: readonly PickedFile[]; onOpen: (key: string) => void; onRemove: (key: string) => void }): ReactNode {
  if (files.length === 0) return null;
  return (
    <Row wrap gap={8} padding={{ bottom: 4 }}>
      {files.map((file) => <PickedChip key={file.key} file={file} onOpen={() => { onOpen(file.key); }} onRemove={() => { onRemove(file.key); }} />)}
    </Row>
  );
}
