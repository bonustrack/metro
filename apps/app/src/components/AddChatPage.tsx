import { type ReactNode, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { offeredStations, supportedStation, type AttachResult } from '@metro-labs/client/api/attach';
import { agentsUrl } from '@metro-labs/client/api/client';
import { routeHash } from '@metro-labs/client/route';
import { AttachedAccount } from './AttachedAccount.js';
import { AttachSession } from './AttachSession.js';
import { StationForm, StationFormSkeleton } from './StationForm.js';
import { StationPicker, StationPickerSkeleton } from './StationPicker.js';
import { ErrorState } from './ui/ErrorState.js';
import { FocusFrame, FocusIntro, type FocusStep } from './ui/FocusFrame.js';
import { StateBlock } from './ui/StateBlock.js';
import { useAgentName } from '../lib/agent-hooks.js';
import { go } from '../lib/nav.js';
import { queryError, refreshAgents, useStationsQuery } from '../lib/queries.js';
import { useAttach } from '../lib/use-attach.js';

const TAIL = ['xmtp', 'webhook'];

const STEPS: FocusStep[] = [
  { id: 'pick', label: 'Channel' },
  { id: 'connect', label: 'Connect' },
  { id: 'done', label: 'Done' },
];

const rank = (station: string): number => TAIL.indexOf(station);

function orderStations(attachable: string[]): string[] {
  return offeredStations(attachable).sort((a, b) => rank(a) - rank(b));
}

const routedStation = (station: string | undefined): string | null => (station !== undefined && supportedStation(station) ? station : null);

interface FlowProps {
  project: string;
  agentId: string;
  attachable: string[];
  station: string | null;
}

function PickerIntro(): ReactNode {
  const name = useAgentName();
  return <FocusIntro title={`Where should ${name} be reachable?`} text="Pick a channel. Next, you sign in or paste its details." />;
}

function Picker({ project, known }: { project: string; known: string[] }): ReactNode {
  if (known.length === 0)
    return <StateBlock icon="chat" title="No channel to connect" text="This Metro offers no channel you can connect." action={{ label: 'Back to Channels', onPress: () => { go({ kind: 'chats', project }); } }} />;
  return (
    <>
      <PickerIntro />
      <StationPicker stations={known} hrefOf={(station) => routeHash({ kind: 'add-chat', project, station })} />
    </>
  );
}

function AddChatFlow({ project, agentId, attachable, station }: FlowProps): ReactNode {
  const client = useQueryClient();
  const [result, setResult] = useState<AttachResult | null>(null);
  const attach = useAttach(agentId);
  const known = orderStations(attachable);
  const picked = station !== null && known.includes(station) ? station : null;
  const pending = attach.started?.kind === 'pending' ? attach.started.session : null;
  const close = (): void => {
    attach.close();
    go({ kind: 'chats', project });
  };
  const done = (next: AttachResult): void => {
    setResult(next);
    refreshAgents(client);
  };
  useEffect(() => {
    if (attach.started?.kind === 'done') done(attach.started.result);
  }, [attach.started]);
  const back = (): void => {
    attach.clearError();
    go({ kind: 'add-chat', project });
  };
  const step = result !== null ? 'done' : pending !== null || picked !== null ? 'connect' : 'pick';
  const body = (): ReactNode => {
    if (result !== null) return <AttachedAccount result={result} onDismiss={close} />;
    if (pending !== null) return <AttachSession agentId={agentId} base={attach.base} identity={attach.identity} session={pending} onUpdate={attach.update} onDone={done} onClose={close} />;
    if (picked === null) return <Picker project={project} known={known} />;
    return <StationForm key={picked} station={picked} busy={attach.busy} error={attach.error} onBack={back} onStart={(fields) => { attach.start(picked, fields); }} />;
  };
  return (
    <FocusFrame title="Add channel" onClose={close} steps={STEPS} step={step} onStep={step === 'connect' && pending === null ? back : undefined}>
      {body()}
    </FocusFrame>
  );
}

function NotReady({ station, error, loading, retry }: { station: string | null; error: Error | null; loading: boolean; retry: () => unknown }): ReactNode {
  if (error !== null) return <ErrorState title="Could not load the channels" text={queryError(error, 'The agent did not answer.')} onRetry={retry} />;
  if (!loading) return <StateBlock spinner title="Getting ready" text="The agent shows here within seconds." />;
  if (station !== null) return <StationFormSkeleton station={station} />;
  return (
    <>
      <PickerIntro />
      <StationPickerSkeleton />
    </>
  );
}

export function AddChatPage({ project, station }: { project: string; station?: string }): ReactNode {
  const { data, error, refetch } = useStationsQuery();
  const close = (): void => {
    go({ kind: 'chats', project });
  };
  const agent = data?.agent;
  const routed = routedStation(station);
  if (data === undefined || agent === undefined || error !== null)
    return (
      <FocusFrame title="Add channel" onClose={close} steps={STEPS} step={routed === null ? 'pick' : 'connect'}>
        <NotReady station={routed} error={error} loading={data === undefined} retry={refetch} />
      </FocusFrame>
    );
  return <AddChatFlow key={`${agentsUrl()}/${agent.id}`} project={project} agentId={agent.id} attachable={data.attachable} station={station ?? null} />;
}
