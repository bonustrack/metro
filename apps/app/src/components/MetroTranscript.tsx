import { type ReactNode, useEffect, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Button } from '@stage-labs/kit/react-native/button';
import { Text } from '@stage-labs/kit/react-native/text';
import { fetchSessionPage } from '@metro-labs/client/api/agent-sessions';
import type { TranscriptEntry } from '@metro-labs/client/api/claude';
import { queryError } from '../lib/queries.js';
import { withNewest } from '../lib/transcript-merge.js';
import { atBottom, keepOffset, toBottom } from './chat-scroll.js';
import { Entry, Footer, LIVE_NOTE, TranscriptSkeleton, Turns } from './Transcript.js';
import { ErrorState } from './ui/ErrorState.js';

const POLL_MS = 4_000;

export function MetroTranscript({ agent, id }: { agent: string; id: string }): ReactNode {
  const [entries, setEntries] = useState<TranscriptEntry[] | null>(null);
  const [before, setBefore] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setEntries(null);
    setError(null);
    fetchSessionPage(agent, id, null)
      .then((page) => {
        if (cancelled) return;
        setEntries(page.entries);
        setBefore(page.before);
        toBottom();
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(queryError(err, 'Could not read the session.'));
      });
    return () => {
      cancelled = true;
    };
  }, [agent, id, attempt]);

  const loaded = entries !== null;
  useEffect(() => {
    if (!loaded) return;
    const timer = setInterval(() => {
      fetchSessionPage(agent, id, null)
        .then((page) => {
          setError(null);
          const follow = atBottom();
          setEntries((prev) => withNewest(prev ?? [], page.entries));
          if (follow) toBottom();
        })
        .catch((err: unknown) => {
          setError(queryError(err, 'Could not refresh the session.'));
        });
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [agent, id, loaded]);

  const earlier = (): void => {
    if (busy || before === null) return;
    setBusy(true);
    const restore = keepOffset();
    fetchSessionPage(agent, id, before)
      .then((page) => {
        setEntries((prev) => [...page.entries, ...(prev ?? [])]);
        setBefore(page.before);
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
        {before === null ? null : (
          <Row justify="center" padding={{ bottom: 8 }}>
            <Button size="md" color="secondary" loading={busy} label="Show earlier" onPress={earlier} />
          </Row>
        )}
        {entries.length === 0 ? <Text size="md" color="secondary">Nothing in this session yet.</Text> : entries.map((e, i) => <Entry key={e.uuid === '' ? `at-${String(i)}` : e.uuid} entry={e} />)}
        <Footer>
          <Text size="md" color="secondary">
            {String(entries.length)} turn{entries.length === 1 ? '' : 's'} shown{LIVE_NOTE}
          </Text>
        </Footer>
      </Turns>
    </Column>
  );
}
