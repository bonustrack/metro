import { type ReactNode, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { BLOCK_RADIUS_DEFAULT, FONT_SIZE } from '@stage-labs/kit/tokens';
import { Button } from '@stage-labs/kit/react-native/button';
import { Text } from '@stage-labs/kit/react-native/text';
import { ConnectorFaviconSkeleton } from './ConnectorFavicon.js';
import { MarkdownBlock } from './MarkdownBlock.js';
import { StationIcon } from './StationIcon.js';
import { parseChannelMessage } from './channel-message.js';
import { atBottom, keepOffset, toBottom } from './chat-scroll.js';
import { pollTranscript } from './transcript-poll.js';
import { fetchTranscript, type Block, type TranscriptEntry } from '@metro-labs/client/api/claude';
import { whenLabel } from '@metro-labs/client/api/when';
import { queryError } from '../lib/queries.js';
import { Disclosure, DisclosureSkeleton } from './ui/Disclosure.js';
import { ErrorState } from './ui/ErrorState.js';
import { Skeleton, SkeletonText, type SkeletonWidth } from './ui/Skeleton.js';
import { MESSAGE_LINE } from './ui/sizes.js';
import { allSides } from './ui/edges.js';
import { NO_SHRINK } from '../lib/style.js';
import { useTechnicalDetails } from '../lib/technical.js';

const PAGE = 20;
const BUBBLE_WIDTH = '85%';
const SENDER_ICON = 16;
const TEXT_SIZE = 'lg';

interface EntryPending {
  id: string;
  user: boolean;
  station: boolean;
  sender: number;
  fill?: boolean;
  lines?: readonly SkeletonWidth[];
  tool?: number;
}

const ENTRIES_PENDING: readonly EntryPending[] = [
  { id: 'message', user: true, station: true, sender: 319, lines: [280] },
  { id: 'call', user: false, station: false, sender: 236, tool: 248 },
  { id: 'result', user: true, station: false, sender: 213, tool: 64 },
  { id: 'reply', user: false, station: false, sender: 236, fill: true, lines: ['100%', '100%', '38%'] },
];
const COUNT_PENDING = 61;
export const LIVE_NOTE = ' · updates every few seconds while the session runs';

const styles = StyleSheet.create({
  line: { height: MESSAGE_LINE, justifyContent: 'center' },
});

function summaryOf(input: string): string {
  const line = input.split('\n').find((l) => /"(command|description|file_path|pattern|query|url|prompt)"/.test(l));
  return (line ?? input).replace(/^\s*"[a-z_]+":\s*/, '').replace(/^"|",?$/g, '').slice(0, 120);
}

function BlockView({ block }: { block: Block }): ReactNode {
  if (block.kind === 'text') {
    const message = parseChannelMessage(block.text);
    const text = message === null ? block.text : message.text;
    if (text.trim() === '') return <Text size="md" color="secondary">(no text)</Text>;
    return <MarkdownBlock text={text} size={FONT_SIZE[TEXT_SIZE]} lineHeight={MESSAGE_LINE} />;
  }
  if (block.kind === 'tool_use')
    return (
      <Disclosure summary={`${block.name} · ${summaryOf(block.input)}`} body={block.input} />
    );
  if (block.kind === 'tool_result')
    return (
      <Disclosure summary={block.isError ? 'Result (error)' : 'Result'} body={block.text} danger={block.isError} />
    );
  return (
    <Text size="md" color="secondary">
      {block.kind === 'thinking' ? 'thinking…' : '(image)'}
    </Text>
  );
}

interface Sender {
  label: string;
  station: string | null;
}

function senderOf(entry: TranscriptEntry): Sender {
  if (entry.role !== 'user') return { label: 'Claude', station: null };
  const first = entry.blocks.find((b) => b.kind === 'text');
  const message = first?.kind === 'text' ? parseChannelMessage(first.text) : null;
  if (message === null) return { label: 'You', station: null };
  const who = message.from ?? message.station ?? 'chat';
  return { label: message.line === null ? who : `${who} · ${message.line}`, station: message.station };
}

function EntryFrame({ user, fill = false, head, children }: { user: boolean; fill?: boolean; head: ReactNode; children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row justify={user ? 'start' : 'end'} padding={{ y: 4 }}>
      <Column gap={4} maxWidth={BUBBLE_WIDTH} width={fill ? BUBBLE_WIDTH : undefined}>
        <Row align="center" gap={6}>
          {head}
        </Row>
        <Column background={user ? palette.inputBg : undefined} border={user ? undefined : allSides(palette.border)} radius={BLOCK_RADIUS_DEFAULT} padding={{ x: 12, y: 8 }} gap={6}>
          {children}
        </Column>
      </Column>
    </Row>
  );
}

export function Entry({ entry }: { entry: TranscriptEntry }): ReactNode {
  const technical = useTechnicalDetails();
  const user = entry.role === 'user';
  const sender = senderOf(entry);
  const when = entry.at === null ? '' : ` · ${technical ? new Date(entry.at).toLocaleString() : whenLabel(entry.at)}`;
  const head = (
    <>
      {sender.station === null ? null : <StationIcon station={sender.station} size={SENDER_ICON} />}
      <Text size="md" color="secondary" numberOfLines={1}>
        {sender.label}
        {when}
      </Text>
    </>
  );
  return (
    <EntryFrame user={user} head={head}>
      {entry.blocks.map((b, i) => (
        <BlockView key={`${entry.uuid}-${String(i)}`} block={b} />
      ))}
    </EntryFrame>
  );
}

function TextLines({ widths }: { widths: readonly SkeletonWidth[] }): ReactNode {
  return (
    <View>
      {widths.map((width, index) => (
        <View key={`${String(index)}:${String(width)}`} style={styles.line}>
          <SkeletonText size={TEXT_SIZE} width={width} />
        </View>
      ))}
    </View>
  );
}

function EntrySkeleton({ entry }: { entry: EntryPending }): ReactNode {
  const head = (
    <>
      {entry.station ? <ConnectorFaviconSkeleton size={SENDER_ICON} /> : null}
      <SkeletonText size="md" width={entry.sender} />
    </>
  );
  return (
    <EntryFrame user={entry.user} fill={entry.fill} head={head}>
      {entry.tool === undefined ? <TextLines widths={entry.lines ?? []} /> : <DisclosureSkeleton width={entry.tool} />}
    </EntryFrame>
  );
}

export function Turns({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={4}>{children}</Column>;
}

export function Footer({ children }: { children: ReactNode }): ReactNode {
  return (
    <Row justify="center" align="start" padding={{ top: 8 }}>
      {children}
    </Row>
  );
}

export function TranscriptSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Turns>
        {ENTRIES_PENDING.map((entry) => <EntrySkeleton key={entry.id} entry={entry} />)}
        <Footer>
          <View style={NO_SHRINK}>
            <SkeletonText size="md" width={COUNT_PENDING} />
          </View>
          <Text size="md" color="secondary">
            {LIVE_NOTE}
          </Text>
        </Footer>
      </Turns>
    </Skeleton>
  );
}

interface TranscriptProps {
  project: string;
  id: string;
}

export function Transcript({ project, id }: TranscriptProps): ReactNode {
  const [entries, setEntries] = useState<TranscriptEntry[] | null>(null);
  const [from, setFrom] = useState(0);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const seen = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setEntries(null);
    setError(null);
    fetchTranscript(project, id, 0, 1)
      .then(async (probe) => {
        const start = Math.max(0, probe.total - PAGE);
        const page = await fetchTranscript(project, id, start, PAGE);
        if (cancelled) return;
        setEntries(page.entries);
        setFrom(start);
        setTotal(page.total);
        seen.current = page.next ?? page.total;
        toBottom();
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(queryError(err, 'Could not read the session.'));
      });
    return () => {
      cancelled = true;
    };
  }, [project, id, attempt]);

  useEffect(() => {
    if (entries === null) return;
    return pollTranscript(
      seen.current,
      (offset) => fetchTranscript(project, id, offset, PAGE),
      (page) => {
        setError(null);
        setTotal(page.total);
        seen.current = page.next ?? page.total;
        if (page.entries.length === 0) return;
        const follow = atBottom();
        setEntries((prev) => [...(prev ?? []), ...page.entries]);
        if (follow) toBottom();
      },
      (err) => { setError(queryError(err, 'Could not refresh the session.')); },
    );
  }, [project, id, entries === null]);

  const earlier = (): void => {
    if (busy || from === 0) return;
    setBusy(true);
    const start = Math.max(0, from - PAGE);
    const restore = keepOffset();
    fetchTranscript(project, id, start, from - start)
      .then((page) => {
        setEntries((prev) => [...page.entries, ...(prev ?? [])]);
        setFrom(start);
        restore();
      })
      .catch((err: unknown) => {
        setError(queryError(err, 'Could not read earlier turns.'));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  if (entries === null)
    return error === null ? <TranscriptSkeleton /> : <ErrorState title="Could not read the conversation" text={error} onRetry={() => { setAttempt((n) => n + 1); }} />;
  return (
    <Column>
      {error === null ? null : <Text size="xs" color="danger">{error}</Text>}
      <Turns>
        {from > 0 ? (
          <Row justify="center" padding={{ bottom: 8 }}>
            <Button
              size="md"
              color="secondary"
              loading={busy}
              label={`Show earlier (${String(from)} more)`}
              onPress={earlier}
            />
          </Row>
        ) : null}
        {entries.length === 0 ? (
          <Text size="md" color="secondary">Nothing in this session yet.</Text>
        ) : (
          entries.map((e) => <Entry key={e.uuid} entry={e} />)
        )}
        <Footer>
          <Text size="md" color="secondary">
            {String(total)} turn{total === 1 ? '' : 's'}{LIVE_NOTE}
          </Text>
        </Footer>
      </Turns>
    </Column>
  );
}
