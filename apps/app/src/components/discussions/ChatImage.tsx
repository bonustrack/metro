import { type ReactNode } from 'react';
import { Pressable, StyleSheet, type ViewStyle } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatFile } from '@metro-labs/core/chat';
import type { ChatFileSize } from '@metro-labs/client/api/chat-files';
import { NotFoundError } from '@metro-labs/client/api/client';
import { Icon } from '../Icon.js';
import { goneWords, useFileHeld } from './chat-file-read.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { useHeldUri } from '../../lib/chat-file-view.js';
import { previewOf, type UploadState } from '../../lib/chat-uploads.js';
import { logError } from '../../lib/log.js';
import { shapeColor } from '../../lib/theme.js';

const THUMB_WIDTH = 240;
const THUMB_HEIGHT = 180;
const IMAGE_MAX = 400;
const WAITING_OPACITY = 0.5;

export const imageStyles = StyleSheet.create({
  thumb: { maxWidth: '100%', borderRadius: 10, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  unsized: { width: THUMB_WIDTH, height: THUMB_HEIGHT },
  waiting: { opacity: WAITING_OPACITY },
});

interface ShownImage {
  uri: string | null;
  failure: Error | null;
  retry: () => void;
}

export function useImageUri(file: ChatFile, settled: boolean, size: ChatFileSize): ShownImage {
  const local = previewOf(file.id);
  const read = useFileHeld(file, local === null, settled, size);
  const fetched = useHeldUri(read.data);
  const retry = (): void => { read.refetch().catch(logError('chat image')); };
  if (local !== null) return { uri: local, failure: null, retry };
  const failure = read.error ?? (fetched === null ? new Error('The image could not be read.') : null);
  return { uri: fetched ?? null, failure, retry };
}

const sized = (ratio: number | null | undefined): ViewStyle =>
  typeof ratio === 'number' ? { width: Math.round(Math.min(IMAGE_MAX, IMAGE_MAX * ratio)), aspectRatio: ratio } : imageStyles.unsized;

export const thumbFrame = (state: UploadState | null, ratio?: number | null): ViewStyle =>
  StyleSheet.flatten([imageStyles.thumb, sized(ratio), state === 'waiting' ? imageStyles.waiting : null]);

interface BrokenProps {
  file: ChatFile;
  failure: Error;
  settled: boolean;
  state: UploadState | null;
  onRetry: () => void;
}

export function BrokenImage({ file, failure, settled, state, onRetry }: BrokenProps): ReactNode {
  const palette = useKitPalette();
  const words = failure instanceof NotFoundError ? goneWords(settled, state) : 'Could not load this image. Tap to try again.';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${file.name}. ${words}`} onPress={onRetry} style={StyleSheet.flatten([thumbFrame(null), { backgroundColor: shapeColor(palette) }])}>
      <Column align="center" gap={6} padding={12}>
        <Icon name="image" size={ICON_SIZE.lg} color={palette.sub} />
        <Text size="sm" numberOfLines={1}>{file.name}</Text>
        <Text size="xs" color="secondary">{words}</Text>
      </Column>
    </Pressable>
  );
}
