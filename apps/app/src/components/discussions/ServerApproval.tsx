import { createContext, type ReactNode, useContext, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { approvalCard } from '@metro-labs/client/api/approval-card';
import type { Approval } from '@metro-labs/client/api/approvals';
import { VideoPicker } from './VideoPicker.js';
import { Everything } from '../home/ApprovalCard.js';
import { Icon } from '../Icon.js';
import { allSides } from '../ui/edges.js';
import { ErrorState } from '../ui/ErrorState.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { changeVideo, chatApproval, refreshApprovals, useChatApprovals } from '../../lib/agent-status.js';
import { approvalOfCall, chatApprovalTitle } from '../../lib/chat-connectors.js';
import { useOrgConnectorsQuery } from '../../lib/org-connector-queries.js';
import { queryError } from '../../lib/queries.js';
import { SHRINK } from '../../lib/style.js';
import { useAction } from '../../lib/use-action.js';

const TITLE_PENDING = 220;

interface ChatBox {
  host: string | null;
  agent: string;
  live: boolean | undefined;
  outside?: boolean;
  decide: (approval: string, allow: boolean, quote?: string) => Promise<string>;
}

export const ChatBoxContext = createContext<ChatBox>({ host: null, agent: '', live: false, decide: () => Promise.reject(new Error('This chat cannot answer approvals.')) });

interface Answered {
  approval: Approval;
  words: string;
}

function Answers({ busy, failed, onAnswer }: { busy: boolean; failed: string | null; onAnswer: (allow: boolean) => void }): ReactNode {
  return (
    <Column gap={8}>
      <Row gap={10} wrap>
        <Button variant="primary" size="sm" label="Approve and continue" disabled={busy} onPress={() => { onAnswer(true); }} />
        <Button color="secondary" size="sm" label="Deny" disabled={busy} onPress={() => { onAnswer(false); }} />
      </Row>
      {failed === null ? null : <Text size="sm" color="danger">{failed}</Text>}
    </Column>
  );
}

function CardPending(): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={8}>
      <Icon name="hand" size={ICON_SIZE.sm} color={palette.sub} />
      <SkeletonText size="md" width={TITLE_PENDING} />
    </Row>
  );
}

interface AskedProps {
  id: string;
  call: string;
}

export function ServerApproval({ id, call }: AskedProps): ReactNode {
  const { host } = useContext(ChatBoxContext);
  return host === null ? null : <Asked host={host} id={id} call={call} />;
}

function Asked({ host, id, call }: { host: string } & AskedProps): ReactNode {
  const box = useContext(ChatBoxContext);
  const [since] = useState(() => Date.now());
  const list = useChatApprovals(host, box.live === true);
  const connectors = useOrgConnectorsQuery(undefined, box.outside !== true);
  const [answered, setAnswered] = useState<Answered | null>(null);
  const approval = answered?.approval ?? chatApproval(list, box.live, id, since);
  if (approval === 'loading') return <CardPending />;
  if (approval === 'failed') return <ErrorState title="Could not read the approval" text={queryError(list.error, 'The agent did not answer.')} onRetry={list.refetch} />;
  if (approval === null || !approvalOfCall(approval, call)) return null;
  const title = chatApprovalTitle(approval, connectors, box.agent);
  return title === undefined ? <CardPending /> : <Card approval={approval} title={title} answered={answered} setAnswered={setAnswered} />;
}

interface CardProps {
  approval: Approval;
  title: string;
  answered: Answered | null;
  setAnswered: (value: Answered) => void;
}

function Card({ approval, title, answered, setAnswered }: CardProps): ReactNode {
  const palette = useKitPalette();
  const box = useContext(ChatBoxContext);
  const client = useQueryClient();
  const change = useAction();
  const { busy, error: failed, run } = useAction();
  const disabled = busy || change.busy;
  const pick = (model: string): void => {
    const { host } = box;
    if (host === null || disabled) return;
    change.run(async () => {
      try {
        await changeVideo(client, host, approval, model);
      } catch (err) {
        await refreshApprovals(client, host);
        throw err;
      }
    }, 'Could not check the price. Choose a model again.');
  };
  const answer = (allow: boolean): void => {
    if (disabled) return;
    run(() => box.decide(approval.id, allow, approval.video?.quote).then((words) => { setAnswered({ approval, words }); }), 'The answer did not reach the agent.');
  };
  return (
    <Column radius={12} border={allSides(palette.border)} padding={14} gap={10} background={palette.inputBg}>
      <Row align="center" gap={8}>
        <Icon name="hand" size={ICON_SIZE.sm} color={palette.link} />
        <Text size="md" fontWeight="semibold" style={SHRINK}>{approval.video ? 'Generate video' : title}</Text>
      </Row>
      {approval.video ? <VideoPicker approval={approval} disabled={disabled || answered !== null} changing={change.busy} pick={pick} /> : null}
      <Everything rows={approvalCard(approval).everything} />
      {answered === null ? <Answers busy={disabled} failed={change.error ?? failed} onAnswer={answer} /> : <Text size="sm" color="secondary">{answered.words}</Text>}
    </Column>
  );
}
