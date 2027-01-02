import { Fragment, type ReactNode, useContext, useEffect, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Card } from '@stage-labs/kit/react-native/card';
import { Column } from '@stage-labs/kit/react-native/column';
import { getImageSize, Image } from '@stage-labs/kit/react-native/image';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette, useKitScheme } from '@stage-labs/kit/react-native/theme-context';
import type { ChatFile } from '@metro-labs/core/chat';
import { Icon } from '../Icon.js';
import { Spinner } from '../Spinner.js';
import { AudioFile, VideoFile } from './ChatMedia.js';
import { BrokenImage, imageStyles, thumbFrame, useImageUri } from './ChatImage.js';
import { ChatFileContext, NOT_SENT, readsFiles, useFileSave } from './chat-file-read.js';
import { ImageViewer } from './ImageViewer.js';
import { FadeIn, ImageWait, layerStyles } from './ImageWait.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { fileLine, isInlineImage, mediaKind } from '../../lib/chat-files.js';
import { uploadStateOf, useUploads, type UploadState } from '../../lib/chat-uploads.js';
import { logError } from '../../lib/log.js';
import { mediaShape, rememberMediaShape } from '../../lib/media-shape.js';

const FILE_CARD_WIDTH = 320;
const FILE_TILE = 44;

const styles = StyleSheet.create({
  fileCard: { width: FILE_CARD_WIDTH, maxWidth: '100%' },
  pressed: { opacity: 0.85 },
});

function UploadMark({ state }: { state: UploadState | null }): ReactNode {
  const palette = useKitPalette();
  if (state === 'sending') return <Spinner />;
  return state === 'failed' ? <Icon name="exclamationCircle" size={ICON_SIZE.md} color={palette.danger} /> : null;
}

const SHAPE_SLACK = 0.02;

const ratioOf = (width: number | undefined, height: number | undefined): number | null =>
  width !== undefined && height !== undefined && width > 0 && height > 0 ? width / height : null;

const near = (one: number, other: number): boolean => Math.abs(one - other) <= other * SHAPE_SLACK;

function useImageRatio(file: ChatFile, uri: string | null): number | null | undefined {
  const [kept] = useState(() => mediaShape(file.id));
  const [measured, setMeasured] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    if (uri === null) return undefined;
    let live = true;
    getImageSize(uri)
      .then((size) => {
        const ratio = ratioOf(size.width, size.height);
        if (ratio !== null) rememberMediaShape(file.id, ratio);
        if (live) setMeasured(ratio);
      })
      .catch((err: unknown) => {
        logError('chat image size')(err);
        if (live) setMeasured(null);
      });
    return () => {
      live = false;
    };
  }, [uri, file.id]);
  const told = ratioOf(file.width, file.height) ?? kept;
  return told !== null && (typeof measured !== 'number' || near(measured, told)) ? told : measured;
}

function ImageFile({ file, state, settled }: { file: ChatFile; state: UploadState | null; settled: boolean }): ReactNode {
  const { uri, failure, retry } = useImageUri(file, settled, 'preview');
  const [loaded, setLoaded] = useState(false);
  const [shown, setShown] = useState(false);
  const [open, setOpen] = useState(false);
  const ratio = useImageRatio(file, uri);
  if (failure !== null) return <BrokenImage file={file} failure={failure} settled={settled} state={state} onRetry={retry} />;
  return (
    <Fragment>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${file.name}`} disabled={uri === null || !loaded} onPress={() => { setOpen(true); }} style={thumbFrame(state, ratio)}>
        {shown ? null : <ImageWait preview={file.preview} />}
        {uri === null || ratio === undefined ? null : (
          <FadeIn shown={loaded} onShown={() => { setShown(true); }}>
            <Image url={uri} description={file.name} fit="cover" style={layerStyles.fill} onLoad={() => { setLoaded(true); }} />
          </FadeIn>
        )}
        <UploadMark state={state} />
      </Pressable>
      {open && uri !== null ? <ImageViewer file={file} settled={settled} onClose={() => { setOpen(false); }} /> : null}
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
    <Pressable accessibilityRole="button" accessibilityLabel={ready ? `Download ${file.name}` : `${file.name}, ${fileLine(file)}`} disabled={off} onPress={save} style={({ pressed }) => [styles.fileCard, state === 'waiting' ? imageStyles.waiting : null, pressed ? styles.pressed : null]}>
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
  const source = useContext(ChatFileContext);
  if (!readsFiles(source)) return <FileChip file={file} state={state} settled={settled} />;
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
    <Row wrap align="start" gap={8}>
      {files.map((file, index) => <FileView key={String(index)} file={file} state={uploadStateOf(uploads, file.id)} settled={settled} />)}
    </Row>
  );
}

export { ChatFileContext };
