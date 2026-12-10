import { type ReactNode, useEffect, useState } from 'react';
import { View } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { fetchBootView, type BootView } from '@metro-labs/client/api/launch';
import { whenLabel } from '@metro-labs/client/api/when';
import { type Server } from '@metro-labs/client/api/servers';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { AgentDeepPage } from './agent/AgentDeepPage.js';
import { ErrorState } from './ui/ErrorState.js';
import { Wide } from './ui/Layout.js';
import { LogBlock, LogBlockSkeleton } from './ui/LogBlock.js';
import { Skeleton, SkeletonText, type SkeletonWidth } from './ui/Skeleton.js';
import { StateBlock } from './ui/StateBlock.js';
import { useIsNarrow } from '../lib/media.js';
import { useServersQuery } from '../lib/queries.js';
import { useDocumentTitle } from '../lib/title.js';

const NOT_ISSUED = 'Metro did not issue this server, so there is no instance to read.';
const SUMMARY_PENDING = 694;
const SUMMARY_WRAPPED: readonly SkeletonWidth[] = ['100%', '60%'];
const LOG_LINES = 80;
const LOG_WIDTHS: readonly number[] = [130, 155, 440, 570, 180, 205, 210, 330, 110, 470, 165, 400, 120, 350, 135, 160];
const LOG_PENDING: readonly SkeletonWidth[] = Array.from({ length: LOG_LINES }, (_, index) => LOG_WIDTHS[index % LOG_WIDTHS.length] ?? 0);

interface BootLog {
  view: BootView | null;
  error: string | null;
  busy: boolean;
  refresh: () => void;
}

function summary(view: BootView): string {
  const when = view.at === null ? '' : ` Read ${whenLabel(view.at)}. AWS refreshes it every few minutes.`;
  if (view.lines.length === 0) return `The setup script has not printed anything yet.${when}`;
  if (view.finished) return `The setup script finished.${when}`;
  return `The setup script is still running, or stopped at the last line.${when}`;
}

function useBootLog(server: Server | undefined): BootLog {
  const [view, setView] = useState<BootView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const id = server?.id ?? null;
  const launched = server?.instanceId ?? null;
  useEffect(() => {
    if (id === null || launched === null) return undefined;
    let live = true;
    setBusy(true);
    setError(null);
    fetchBootView(id)
      .then((next) => {
        if (live) setView(next);
      })
      .catch((err: unknown) => {
        if (live) setError(err instanceof Error ? err.message : 'Could not read the launch log.');
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [id, launched, tick]);
  return { view, error, busy, refresh: () => { setTick((n) => n + 1); } };
}

function SummarySkeleton(): ReactNode {
  const narrow = useIsNarrow();
  const [room, setRoom] = useState<number | null>(null);
  const wraps = room === null ? narrow : room < SUMMARY_PENDING;
  return (
    <View onLayout={(event) => { setRoom(event.nativeEvent.layout.width); }}>
      <SkeletonText size="xs" width={wraps ? SUMMARY_WRAPPED : SUMMARY_PENDING} />
    </View>
  );
}

function subtitleOf(server: Server | undefined, log: BootLog): ReactNode {
  if (server?.instanceId === null) return undefined;
  if (log.view !== null) return summary(log.view);
  return log.error === null ? <SummarySkeleton /> : undefined;
}

function LogSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Wide>
        <LogBlockSkeleton lines={LOG_PENDING} />
      </Wide>
    </Skeleton>
  );
}

function Body({ server, log }: { server: Server | undefined; log: BootLog }): ReactNode {
  if (server === undefined) return <LogSkeleton />;
  if (server.instanceId === null) return <StateBlock icon="server" title="No launch log" text={NOT_ISSUED} />;
  if (log.error !== null) return <ErrorState title="Could not read the launch log" text={log.error} onRetry={log.refresh} />;
  if (log.view === null) return <LogSkeleton />;
  return (
    <Wide>
      <LogBlock lines={log.view.lines.length === 0 ? ['Nothing printed yet.'] : log.view.lines} maxHeight={null} />
    </Wide>
  );
}

export function LaunchLogPage({ project }: { project: string }): ReactNode {
  const servers = useServersQuery();
  const here = currentServer();
  const server = servers.data?.find((s) => s.id === here?.id);
  const log = useBootLog(server);
  useDocumentTitle('Launch log');
  const refresh = server?.instanceId === null || server === undefined ? undefined : <Button size="md" color="secondary" label="Refresh" loading={log.busy} disabled={log.busy} onPress={log.refresh} />;
  return (
    <AgentDeepPage project={project} tab="settings" trail={[{ label: 'Launch log' }]} title="Launch log" subtitle={subtitleOf(server, log)} action={refresh}>
      <Body server={server} log={log} />
    </AgentDeepPage>
  );
}
