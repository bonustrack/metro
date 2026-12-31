import { type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Card } from '@stage-labs/kit/react-native/card';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette, useKitScheme } from '@stage-labs/kit/react-native/theme-context';
import type { VideoSize } from '@stage-labs/kit/react-native/video';
import type { ChatFile } from '@metro-labs/core/chat';
import { location } from '@metro-labs/client/platform';
import { Icon, type IconName } from '../Icon.js';
import { Spinner } from '../Spinner.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ChatFileContext, fileProblem, useFileHeld, useFileSave, type FileSave } from './chat-file-read.js';
import { AudioControls } from './AudioControls.js';
import { ChatVideo } from './ChatVideo.js';
import { IconPress } from './IconPress.js';
import { openAudio, showAudioCard, toggleAudio, useAudioOf, type AudioState } from '../../lib/audio-stage.js';
import { clockWords, fileLine } from '../../lib/chat-files.js';
import { usePlayUri, type Held } from '../../lib/chat-file-view.js';
import { logError } from '../../lib/log.js';
import { rememberVideoShape, videoShape } from '../../lib/video-shape.js';

const CARD_WIDTH = 320;
const TILE = 44;
const MEDIA_MAX = 400;
const WIDE_MAX = 480;
const WIDE = 16 / 9;
const SIZE_WAIT_MS = 4000;
const UNREAD = 'The file could not be read.';

const styles = StyleSheet.create({
  card: { width: CARD_WIDTH, maxWidth: '100%' },
  pressed: { opacity: 0.7 },
});

interface Loaded {
  held: Held | undefined;
  uri: string | null;
  problem: string | null;
  load: () => void;
}

function problemOf(failure: Error | null, uri: string | null | undefined, settled: boolean): string | null {
  if (failure !== null) return fileProblem(failure, settled, null);
  return uri === null ? UNREAD : null;
}

function useLoaded(file: ChatFile, settled: boolean): Loaded {
  const read = useFileHeld(file, true, settled);
  const held = read.data;
  const uri = usePlayUri(held, file);
  const failure = held === undefined ? read.error : null;
  const load = (): void => {
    if (failure !== null) read.refetch().catch(logError('chat media'));
  };
  return { held, uri: uri ?? null, problem: problemOf(failure, uri, settled), load };
}

function Download({ file, saving }: { file: ChatFile; saving: FileSave }): ReactNode {
  const palette = useKitPalette();
  return <IconPress icon="download" label={`Download ${file.name}`} color={palette.sub} busy={saving.busy} disabled={!saving.ready} onPress={saving.save} />;
}

function Words({ file, line, problem }: { file: ChatFile; line: string; problem: string | null }): ReactNode {
  return (
    <Column weight={1} minWidth={0} gap={2}>
      <Text size="xs" fontWeight="semibold" numberOfLines={1}>{file.name}</Text>
      <Text size="2xs" color={problem === null ? 'secondary' : 'danger'} numberOfLines={2}>{problem ?? line}</Text>
    </Column>
  );
}

function Caption({ file, line, problem, saving, leading }: { file: ChatFile; line: string; problem: string | null; saving: FileSave; leading?: ReactNode }): ReactNode {
  return (
    <Row align="center" gap={12}>
      {leading}
      <Words file={file} line={line} problem={problem} />
      <Download file={file} saving={saving} />
    </Row>
  );
}

function Tile({ icon, busy = false }: { icon: IconName; busy?: boolean }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column width={TILE} height={TILE} radius="md" align="center" justify="center" surface="raised">
      {busy ? <Spinner /> : <Icon name={icon} size={ICON_SIZE.lg} color={icon === 'exclamationCircle' ? palette.danger : palette.link} />}
    </Column>
  );
}

function useAudioLength(audio: AudioState | null): number {
  const [length, setLength] = useState(0);
  const duration = audio?.duration ?? 0;
  useEffect(() => {
    if (duration > 0) setLength(duration);
  }, [duration]);
  return length;
}

export function AudioFile({ file, settled }: { file: ChatFile; settled: boolean }): ReactNode {
  const palette = useKitPalette();
  const scheme = useKitScheme();
  const source = useContext(ChatFileContext);
  const audio = useAudioOf(file.id);
  const saving = useFileSave(file, settled, null);
  const length = useAudioLength(audio);
  useLayoutEffect(() => showAudioCard(file.id), [file.id]);
  const play = (): void => {
    if (audio === null) openAudio({ file, settled, source, back: location().hash() });
    else toggleAudio();
  };
  const line = length > 0 ? `${clockWords(length)} · ${fileLine(file)}` : fileLine(file);
  return (
    <View style={styles.card}>
      <Card dark={scheme === 'dark'} background={palette.bg} padding={12}>
        <Column gap={8}>
          <Caption file={file} line={line} problem={saving.problem ?? audio?.problem ?? null} saving={saving} leading={<Tile icon="audio" />} />
          <Row align="center" gap={8}>
            <AudioControls audio={audio} name={file.name} onPlay={play} />
          </Row>
        </Column>
      </Card>
    </View>
  );
}

function VideoCard({ file, problem, onRetry }: { file: ChatFile; problem: string | null; onRetry: () => void }): ReactNode {
  const palette = useKitPalette();
  const scheme = useKitScheme();
  const loading = problem === null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={loading ? `Loading ${file.name}` : `Load ${file.name} again`} disabled={loading} onPress={onRetry} style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}>
      <Card dark={scheme === 'dark'} background={palette.bg} padding={12}>
        <Row align="center" gap={12}>
          <Tile icon="exclamationCircle" busy={loading} />
          <Words file={file} line={fileLine(file)} problem={problem} />
        </Row>
      </Card>
    </Pressable>
  );
}

function useVideoShape(file: string, uri: string | null): [number | null, (size: VideoSize) => void] {
  const [ratio, setRatio] = useState(() => videoShape(file));
  useEffect(() => {
    if (uri === null) return undefined;
    const timer = setTimeout(() => { setRatio((now) => now ?? WIDE); }, SIZE_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [uri]);
  const onVideoSize = useCallback((size: VideoSize) => {
    const next = size.width / size.height;
    rememberVideoShape(file, next);
    setRatio(next);
  }, [file]);
  return [ratio, onVideoSize];
}

export function VideoFile({ file, settled }: { file: ChatFile; settled: boolean }): ReactNode {
  const media = useLoaded(file, settled);
  const saving = useFileSave(file, settled, null);
  const [ratio, onVideoSize] = useVideoShape(file.id, media.uri);
  const shown = media.uri !== null && ratio !== null;
  return (
    <Column gap={8} width="100%" maxWidth={shown ? Math.round(Math.min(WIDE_MAX, MEDIA_MAX * ratio)) : CARD_WIDTH}>
      {shown ? null : <VideoCard file={file} problem={media.problem} onRetry={media.load} />}
      {media.uri === null || media.held === undefined ? null : <ChatVideo file={file} held={media.held} uri={media.uri} ratio={ratio} shown={shown} onVideoSize={onVideoSize} />}
      {shown ? <Caption file={file} line={fileLine(file)} problem={saving.problem} saving={saving} /> : null}
    </Column>
  );
}
