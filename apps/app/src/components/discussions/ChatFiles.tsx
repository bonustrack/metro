import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { withAlpha } from '@stage-labs/kit/badge';
import { Card } from '@stage-labs/kit/react-native/card';
import { Column } from '@stage-labs/kit/react-native/column';
import { getImageSize, Image } from '@stage-labs/kit/react-native/image';
import { Modal } from '@stage-labs/kit/react-native/modal';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette, useKitScheme, type KitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatFile } from '@metro-labs/core/chat';
import { NotFoundError } from '@metro-labs/client/api/client';
import { Icon } from '../Icon.js';
import { Spinner } from '../Spinner.js';
import { RoundButton } from '../ui/RoundButton.js';
import { AudioFile, VideoFile } from './ChatMedia.js';
import { goneWords, NOT_SENT, useFileHeld, useFileSave } from './chat-file-read.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { fileLine, isInlineImage, mediaKind } from '../../lib/chat-files.js';
import { useHeldUri } from '../../lib/chat-file-view.js';
import { previewOf, uploadStateOf, useUploads, type UploadState } from '../../lib/chat-uploads.js';
import { logError } from '../../lib/log.js';
import { shapeColor } from '../../lib/theme.js';

const THUMB_WIDTH = 240;
const THUMB_HEIGHT = 180;
const IMAGE_MAX = 400;
const FILE_CARD_WIDTH = 320;
const FILE_TILE = 44;
const VIEW_PAD = 48;
const CLOSE_GAP = 16;
const BACKDROP_ALPHA = 0.92;
const WAITING_OPACITY = 0.5;

const styles = StyleSheet.create({
  thumb: { maxWidth: '100%', borderRadius: 10, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  unsized: { width: THUMB_WIDTH, height: THUMB_HEIGHT },
  fill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  center: { alignItems: 'center', justifyContent: 'center' },
  waiting: { opacity: WAITING_OPACITY },
  fileCard: { width: FILE_CARD_WIDTH, maxWidth: '100%' },
  pressed: { opacity: 0.85 },
  close: { position: 'absolute' },
});

function UploadMark({ state }: { state: UploadState | null }): ReactNode {
  const palette = useKitPalette();
  if (state === 'sending') return <Spinner />;
  return state === 'failed' ? <Icon name="exclamationCircle" size={ICON_SIZE.md} color={palette.danger} /> : null;
}

function Viewer({ uri, name, onClose }: { uri: string; name: string; onClose: () => void }): ReactNode {
  const palette = useKitPalette();
  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const box = StyleSheet.flatten([styles.fill, styles.center, { backgroundColor: withAlpha(palette.bg, BACKDROP_ALPHA) }]);
  const corner = StyleSheet.flatten([styles.close, { top: insets.top + CLOSE_GAP, right: insets.right + CLOSE_GAP }]);
  return (
    <Modal open onClose={onClose} animationType="none" fullBleedPanel>
      <Pressable accessibilityRole="button" accessibilityLabel="Close the image" onPress={onClose} style={box}>
        <Image url={uri} description={name} fit="contain" width={Math.max(0, screen.width - 2 * VIEW_PAD)} height={Math.max(0, screen.height - 2 * VIEW_PAD)} />
      </Pressable>
      <Column style={corner}>
        <RoundButton label="Close" icon="close" onPress={onClose} />
      </Column>
    </Modal>
  );
}

interface ShownImage {
  uri: string | null;
  failure: Error | null;
  retry: () => void;
}

function useImageUri(file: ChatFile, settled: boolean): ShownImage {
  const local = previewOf(file.id);
  const read = useFileHeld(file, local === null, settled);
  const fetched = useHeldUri(read.data);
  const retry = (): void => { read.refetch().catch(logError('chat image')); };
  if (local !== null) return { uri: local, failure: null, retry };
  const failure = read.error ?? (fetched === null ? new Error('The image could not be read.') : null);
  return { uri: fetched ?? null, failure, retry };
}

interface Measured {
  uri: string;
  ratio: number | null;
}

function useImageRatio(uri: string | null): number | null | undefined {
  const [measured, setMeasured] = useState<Measured | null>(null);
  useEffect(() => {
    if (uri === null) return undefined;
    let live = true;
    getImageSize(uri)
      .then((size) => {
        if (live) setMeasured({ uri, ratio: size.width > 0 && size.height > 0 ? size.width / size.height : null });
      })
      .catch((err: unknown) => {
        logError('chat image size')(err);
        if (live) setMeasured({ uri, ratio: null });
      });
    return () => {
      live = false;
    };
  }, [uri]);
  return measured !== null && measured.uri === uri ? measured.ratio : undefined;
}

const sized = (ratio: number | null | undefined): ViewStyle =>
  typeof ratio === 'number' ? { width: Math.round(Math.min(IMAGE_MAX, IMAGE_MAX * ratio)), aspectRatio: ratio } : styles.unsized;

const thumbFrame = (palette: KitPalette, loaded: boolean, state: UploadState | null, ratio?: number | null): ViewStyle =>
  StyleSheet.flatten([styles.thumb, sized(ratio), loaded ? null : { backgroundColor: shapeColor(palette) }, state === 'waiting' ? styles.waiting : null]);

interface BrokenProps {
  file: ChatFile;
  failure: Error;
  settled: boolean;
  state: UploadState | null;
  onRetry: () => void;
}

function BrokenImage({ file, failure, settled, state, onRetry }: BrokenProps): ReactNode {
  const palette = useKitPalette();
  const words = failure instanceof NotFoundError ? goneWords(settled, state) : 'Could not load this image. Tap to try again.';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${file.name}. ${words}`} onPress={onRetry} style={thumbFrame(palette, false, null)}>
      <Column align="center" gap={6} padding={12}>
        <Icon name="image" size={ICON_SIZE.lg} color={palette.sub} />
        <Text size="sm" numberOfLines={1}>{file.name}</Text>
        <Text size="xs" color="secondary">{words}</Text>
      </Column>
    </Pressable>
  );
}

function ImageFile({ file, state, settled }: { file: ChatFile; state: UploadState | null; settled: boolean }): ReactNode {
  const palette = useKitPalette();
  const { uri, failure, retry } = useImageUri(file, settled);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const ratio = useImageRatio(uri);
  if (failure !== null) return <BrokenImage file={file} failure={failure} settled={settled} state={state} onRetry={retry} />;
  const frame = thumbFrame(palette, loaded, state, ratio);
  return (
    <Fragment>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${file.name}`} disabled={uri === null || !loaded} onPress={() => { setOpen(true); }} style={frame}>
        {uri === null || ratio === undefined ? null : <Image url={uri} description={file.name} fit="cover" style={styles.fill} onLoad={() => { setLoaded(true); }} />}
        <UploadMark state={state} />
      </Pressable>
      {open && uri !== null ? <Viewer uri={uri} name={file.name} onClose={() => { setOpen(false); }} /> : null}
    </Fragment>
  );
}

function ChipMark({ busy, state }: { busy: boolean; state: UploadState | null }): ReactNode {
  const palette = useKitPalette();
  if (busy || state === 'sending') return <Spinner />;
  return state === 'failed' ? <Icon name="exclamationCircle" size={ICON_SIZE.lg} color={palette.danger} /> : <Icon name="file" size={ICON_SIZE.lg} color={palette.link} />;
}

function FileTile({ busy, state }: { busy: boolean; state: UploadState | null }): ReactNode {
  return (
    <Column width={FILE_TILE} height={FILE_TILE} radius="md" align="center" justify="center" surface="raised">
      <ChipMark busy={busy} state={state} />
    </Column>
  );
}

function FileChip({ file, state, settled }: { file: ChatFile; state: UploadState | null; settled: boolean }): ReactNode {
  const palette = useKitPalette();
  const scheme = useKitScheme();
  const { ready, busy, problem, save } = useFileSave(file, settled, state);
  const uploading = state === 'waiting' || state === 'sending' || state === 'failed';
  const off = busy || uploading || !ready;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Download ${file.name}`} disabled={off} onPress={save} style={({ pressed }) => [styles.fileCard, state === 'waiting' ? styles.waiting : null, pressed ? styles.pressed : null]}>
      <Card dark={scheme === 'dark'} background={palette.bg} padding={12}>
        <Row align="center" gap={12}>
          <FileTile busy={busy} state={state} />
          <Column weight={1} minWidth={0} gap={2}>
            <Text size="xs" fontWeight="semibold" numberOfLines={1}>{file.name}</Text>
            <Text size="2xs" color="secondary" numberOfLines={2}>{problem ?? (state === 'unsent' ? NOT_SENT : fileLine(file))}</Text>
          </Column>
        </Row>
      </Card>
    </Pressable>
  );
}

export function FileView({ file, state = null, settled = true }: { file: ChatFile; state?: UploadState | null; settled?: boolean }): ReactNode {
  if (isInlineImage(file.type)) return <ImageFile file={file} state={state} settled={settled} />;
  const kind = state === null ? mediaKind(file) : null;
  if (kind === 'video') return <VideoFile file={file} settled={settled} />;
  if (kind === 'audio') return <AudioFile file={file} settled={settled} />;
  return <FileChip file={file} state={state} settled={settled} />;
}

export function MessageFiles({ message, files, settled }: { message: string; files: readonly ChatFile[]; settled: boolean }): ReactNode {
  const uploads = useUploads(message);
  if (files.length === 0) return null;
  return (
    <Row wrap gap={8}>
      {files.map((file, index) => <FileView key={String(index)} file={file} state={uploadStateOf(uploads, file.id)} settled={settled} />)}
    </Row>
  );
}

export { ChatFileContext } from './chat-file-read.js';
