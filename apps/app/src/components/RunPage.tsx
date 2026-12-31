import { useState, type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { AgentSummary } from '@metro-labs/client/api/client';
import type { ClaudeSessionStatus } from '@metro-labs/client/api/claude-box';
import type { ModelSettings } from '@metro-labs/client/api/model';
import { daemonBase } from '@metro-labs/client/auth/daemon';
import { routeHash } from '@metro-labs/client/route';
import type { RunView } from '@metro-labs/client/selection';
import { queryError, useAgentQuery, useClaudeSessionQuery } from '../lib/queries.js';
import { useModelQuery } from '../lib/model-queries.js';
import { useIsNarrow } from '../lib/media.js';
import { go } from '../lib/nav.js';
import { belowBanner, webOnly } from '../lib/style.js';
import { useDocumentTitle } from '../lib/title.js';
import { useNow } from '../lib/use-now.js';
import { runAccessDenied } from '../lib/run-cache.js';
import { AgentDeepPage } from './agent/AgentDeepPage.js';
import { Readable, Wide } from './ui/Layout.js';
import { RoundButton } from './ui/RoundButton.js';
import { FACTS_WIDTH, WIDE_WIDTH } from './ui/sizes.js';
import { rightNow, runSummary } from '../lib/right-now.js';
import { RunCurrent } from './run/Current.js';
import { DETAIL_TITLE, RunDetail } from './run/Details.js';
import { selectedModel } from './run/SessionDetails.js';
import { RunTimeline, useTimeline } from './run/Timeline.js';
import { runKey, stamp, type RunEntry } from './run/model.js';
import { freshness, sdkEntries, sessionIdentity } from './run/session.js';

const RAIL_GAP = 56;
const STICKY = webOnly({ position: 'sticky', top: belowBanner(24) });

const newestFirst = (entries: RunEntry[]): RunEntry[] => [...entries].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));

function runScope(status: ClaudeSessionStatus | undefined): string {
  const activity = status?.activity;
  return activity === null || activity === undefined ? 'none' : sessionIdentity(activity);
}

function snapshotLabel(status: ClaudeSessionStatus | undefined): string {
  const activity = status?.activity;
  return activity === null || activity === undefined ? 'No SDK snapshot yet' : `SDK snapshot ${stamp(activity.updatedAt)}`;
}

function visibleModel(model: ModelSettings | undefined, error: Error | null, refused: boolean): ModelSettings | undefined {
  return error !== null || refused ? undefined : model;
}

function useRunSources(agentError: Error | null, now: number) {
  const session = useClaudeSessionQuery({ live: true });
  const model = useModelQuery();
  const refused = [session.error, model.error, agentError].some(runAccessDenied);
  const status = refused ? undefined : session.data;
  return {
    session, status, state: freshness(status, now, session.isError), settings: visibleModel(model.data, model.error, refused),
    entries: newestFirst(sdkEntries(status, now, session.isError)), scope: runScope(status),
  };
}

type RunSources = ReturnType<typeof useRunSources>;

function AgentNotice({ error, pending }: { error: Error | null; pending: boolean }): ReactNode {
  if (error !== null) return <Text size="xs" color="danger">{queryError(error, 'Could not read this agent.')}</Text>;
  return <Text size="xs" color="secondary">{pending ? 'Loading…' : 'Waiting for the agent.'}</Text>;
}

interface AgentState {
  agent: AgentSummary | null | undefined;
  agentError: Error | null;
  agentPending: boolean;
}

function RunFacts({ agent, data, agentError, agentPending }: AgentState & { data: RunSources }): ReactNode {
  return <Column gap={10}>
    <Text size="xs" color="secondary">{agent?.name ?? 'Agent'} · Selected model: {selectedModel(data.settings)} · {snapshotLabel(data.status)} · {data.state}</Text>
    {(agent === undefined || agent === null) && <AgentNotice error={agentError} pending={agentPending} />}
  </Column>;
}

function DetailRail({ project, view, children }: { project: string; view: RunView | undefined; children: ReactNode }): ReactNode {
  const shown = view ?? 'session';
  return (
    <Column gap={16}>
      <Row align="center" justify="spaceBetween" gap={12} minHeight={40}>
        <Text size="md" fontWeight="semibold">{DETAIL_TITLE[shown]}</Text>
        {shown === 'session' ? null : <RoundButton label="Close details" icon="close" ghost onPress={() => { go({ kind: 'run', project }); }} />}
      </Row>
      {children}
    </Column>
  );
}

interface BodyProps extends AgentState {
  project: string;
  view: RunView | undefined;
  id: string | undefined;
  data: RunSources;
  now: number;
  initialWorker: string;
  onActivity: (worker: string) => void;
}

function RunBody({ project, view, id, data, now, initialWorker, onActivity, ...agent }: BodyProps): ReactNode {
  const narrow = useIsNarrow();
  const timeline = useTimeline(data.entries, now, initialWorker);
  const open = (next: RunView, target?: string): void => {
    go(target === undefined ? { kind: 'run', project, view: next } : { kind: 'run', project, view: next, id: runKey(target) });
  };
  const detail = <RunDetail view={view ?? 'session'} id={id} entries={data.entries} filtered={timeline.filtered} status={data.status} settings={data.settings} state={data.state}
    now={now} disconnected={data.session.isError} onEvent={(target) => { open('event', target); }} onActivity={onActivity} />;
  if (narrow && view !== undefined)
    return (
      <AgentDeepPage project={project} tab="home" trail={[{ label: 'Right now', href: routeHash({ kind: 'run', project }) }, { label: DETAIL_TITLE[view] }]} title={DETAIL_TITLE[view]}>
        <Readable>{detail}</Readable>
      </AgentDeepPage>
    );
  const main = (
    <>
      <RunFacts {...agent} data={data} />
      <RunCurrent status={data.status} now={now} disconnected={data.session.isError} onSession={() => { open('session'); }} onHelper={(helper) => { open('worker', helper); }} />
      <RunTimeline data={timeline} entries={data.entries} onSelect={(target) => { open('event', target); }} />
    </>
  );
  const explain = <Text size="xs" onPress={() => { open('about'); }} accessibilityRole="button">What is shown here?</Text>;
  return (
    <AgentDeepPage project={project} tab="home" trail={[{ label: 'Right now' }]} title="Right now" subtitle={data.status === undefined ? undefined : runSummary(rightNow(data.status, now))} action={explain}>
      {narrow ? (
        <Wide gap={40}>{main}</Wide>
      ) : (
        <Row align="start" gap={RAIL_GAP} width="100%" maxWidth={WIDE_WIDTH} testID="run-page">
          <Column weight={1} minWidth={0} gap={40}>{main}</Column>
          <Column width={FACTS_WIDTH} style={STICKY}>
            <DetailRail project={project} view={view}>{detail}</DetailRail>
          </Column>
        </Row>
      )}
    </AgentDeepPage>
  );
}

function RunData({ project, view, id, ...agent }: AgentState & { project: string; view: RunView | undefined; id: string | undefined }): ReactNode {
  const now = useNow();
  const data = useRunSources(agent.agentError, now);
  const [focus, setFocus] = useState({ worker: 'All', revision: 0, scope: '' });
  const initialWorker = focus.scope === data.scope ? focus.worker : 'All';
  const activity = (worker: string): void => {
    setFocus((current) => ({ worker, revision: current.revision + 1, scope: data.scope }));
    go({ kind: 'run', project });
  };
  return <RunBody key={`${data.scope}:${String(focus.revision)}`} project={project} view={view} id={id} data={data} now={now} initialWorker={initialWorker} onActivity={activity} {...agent} />;
}

export function RunPage({ project, view, id }: { project: string; view?: RunView; id?: string }): ReactNode {
  const agent = useAgentQuery();
  useDocumentTitle(view === undefined ? 'Right now' : DETAIL_TITLE[view]);
  return <RunData key={daemonBase()} project={project} view={view} id={id} agent={runAccessDenied(agent.error) ? undefined : agent.data} agentError={agent.error} agentPending={agent.isPending} />;
}
