import { type ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useAudioPlayback } from '@stage-labs/kit/react-native/audio-player';
import { Card } from '@stage-labs/kit/react-native/card';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette, useKitScheme } from '@stage-labs/kit/react-native/theme-context';
import { Video, type VideoSize } from '@stage-labs/kit/react-native/video';
import type { ChatFile } from '@metro-labs/core/chat';
import { Icon, type IconName } from '../Icon.js';
import { Spinner } from '../Spinner.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { fileProblem, useFileHeld, useFileSave, type FileSave } from './chat-file-read.js';
import { SeekBar } from './SeekBar.js';
import { clockWords, fileLine } from '../../lib/chat-files.js';
import { usePlayUri } from '../../lib/chat-file-view.js';
import { logError } from '../../lib/log.js';
import { rememberVideoShape, videoShape } from '../../lib/video-shape.js';

const CARD_WIDTH = 320;
const TILE = 44;
const SLOT = 24;
const MEDIA_MAX = 400;
const WIDE_MAX = 480;
const WIDE = 16 / 9;
const SIZE_WAIT_MS = 4000;
const UNREAD = 'The file could not be read.';

const styles = StyleSheet.create({
  card: { width: CARD_WIDTH, maxWidth: '100%' },
  slot: { width: SLOT, height: SLOT, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7 },
  unseen: { position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' },
});

const watchers = new Set<() => void>();
let active: string | null = null;

function activate(id: string | null): void {
  active = id;
  for (const watcher of watchers) watcher();
}

const watch = (watcher: () => void): (() => void) => {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
};

function useActive(id: string): boolean {
  const on = useSyncExternalStore(watch, () => active === id, () => false);
  useEffect(() => () => {
    if (active === id) activate(null);
  }, [id]);
  return on;
}

interface Loaded {
  uri: string | null;
  loading: boolean;
  problem: string | null;
  load: () => void;
}

function problemOf(failure: Error | null, uri: string | null | undefined, settled: boolean): string | null {
  if (failure !== null) return fileProblem(failure, settled, null);
  return uri === null ? UNREAD : null;
}

function useLoaded(file: ChatFile, settled: boolean, always = false): Loaded {
  const active = useActive(file.id);
  const wanted = always || active;
  const read = useFileHeld(file, wanted, settled);
  const uri = usePlayUri(wanted ? read.data : undefined, file);
  const failure = wanted && read.data === undefined ? read.error : null;
  const problem = problemOf(failure, uri, settled);
  const load = (): void => {
    if (!wanted) activate(file.id);
    else if (failure !== null) read.refetch().catch(logError('chat media'));
  };
  return { uri: uri ?? null, loading: wanted && problem === null && typeof uri !== 'string', problem, load };
}

function IconPress({ icon, label, color, busy = false, disabled = false, onPress }: { icon: IconName; label: string; color: string; busy?: boolean; disabled?: boolean; onPress: () => void }): ReactNode {
  if (busy)
    return (
      <View style={styles.slot}>
        <Spinner />
      </View>
    );
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} hitSlop={8} onPress={onPress} style={({ pressed }) => [styles.slot, pressed ? styles.pressed : null]}>
      <Icon name={icon} size={ICON_SIZE.md} color={color} />
    </Pressable>
  );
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

function AudioControls({ uri, name, onLength }: { uri: string; name: string; onLength: (ms: number) => void }): ReactNode {
  const palette = useKitPalette();
  const { playing, position, duration, toggle, seek } = useAudioPlayback(uri, { preload: true });
  const [scrub, setScrub] = useState<number | null>(null);
  const start = useRef(toggle);
  useEffect(() => {
    start.current().catch(logError('chat audio'));
  }, []);
  useEffect(() => {
    if (duration > 0) onLength(duration);
  }, [duration, onLength]);
  const shown = scrub === null ? position : scrub * duration;
  return (
    <Row align="center" gap={12}>
      <IconPress icon={playing ? 'pauseFilled' : 'playFilled'} label={playing ? 'Pause' : 'Play'} color={palette.link} onPress={() => { toggle().catch(logError('chat audio')); }} />
      <SeekBar progress={duration > 0 ? Math.min(1, shown / duration) : 0} enabled={duration > 0} label={`Seek ${name}`} onScrub={setScrub} onSeek={seek} />
      <Text size="2xs" color="secondary" numberOfLines={1}>{duration > 0 ? `${clockWords(shown)} / ${clockWords(duration)}` : clockWords(shown)}</Text>
    </Row>
  );
}

function AudioIdle({ name, loading, onPlay }: { name: string; loading: boolean; onPlay: () => void }): ReactNode {
  const palette = useKitPalette();
  const nothing = useCallback(() => undefined, []);
  return (
    <Row align="center" gap={12}>
      <IconPress icon="playFilled" label={`Play ${name}`} color={palette.link} busy={loading} onPress={onPlay} />
      <SeekBar progress={0} enabled={false} label={`Seek ${name}`} onScrub={nothing} onSeek={nothing} />
      <Text size="2xs" color="secondary" numberOfLines={1}>{clockWords(0)}</Text>
    </Row>
  );
}

export function AudioFile({ file, settled }: { file: ChatFile; settled: boolean }): ReactNode {
  const palette = useKitPalette();
  const scheme = useKitScheme();
  const media = useLoaded(file, settled);
  const saving = useFileSave(file, settled, null);
  const [length, setLength] = useState(0);
  const line = length > 0 ? `${clockWords(length)} · ${fileLine(file)}` : fileLine(file);
  return (
    <View style={styles.card}>
      <Card dark={scheme === 'dark'} background={palette.bg} padding={12}>
        <Column gap={8}>
          <Caption file={file} line={line} problem={saving.problem ?? media.problem} saving={saving} leading={<Tile icon="audio" />} />
          {media.uri === null ? <AudioIdle name={file.name} loading={media.loading} onPlay={media.load} /> : <AudioControls uri={media.uri} name={file.name} onLength={setLength} />}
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
  const media = useLoaded(file, settled, true);
  const saving = useFileSave(file, settled, null);
  const [ratio, onVideoSize] = useVideoShape(file.id, media.uri);
  const shown = media.uri !== null && ratio !== null;
  return (
    <Column gap={8} width="100%" maxWidth={shown ? Math.round(Math.min(WIDE_MAX, MEDIA_MAX * ratio)) : CARD_WIDTH}>
      {shown ? null : <VideoCard file={file} problem={media.problem} onRetry={media.load} />}
      {media.uri === null ? null : (
        <View style={shown ? null : styles.unseen}>
          <Video url={media.uri} aspectRatio={ratio ?? WIDE} fit="contain" onVideoSize={onVideoSize} accessibility={{ label: file.name }} />
        </View>
      )}
      {shown ? <Caption file={file} line={fileLine(file)} problem={saving.problem} saving={saving} /> : null}
    </Column>
  );
}
