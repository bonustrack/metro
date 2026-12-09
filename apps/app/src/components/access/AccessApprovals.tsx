import { type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { decideAccessApproval, type AccessApproval } from '@metro-labs/client/api/access';
import { approvalCard } from '@metro-labs/client/api/approval-card';
import type { Decision } from '@metro-labs/client/api/approvals';
import { activeAccount } from '@metro-labs/client/auth/account';
import type { ApprovalOwner } from '../approval/ApprovalFrame.js';
import { ApprovalScreen, type ApprovalShown, type ApprovalSource } from '../approval/ApprovalPage.js';
import { ApprovalCardView, ApprovalMark, type ApprovalContext } from '../home/ApprovalCard.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group } from '../ui/Group.js';
import { ACCESS_HOME, ACCESS_TITLE, accessApprovalLink, accessConnector, APP_RUNS, type ConnectorsRead } from '../../lib/own-access.js';
import { refreshAccessApprovals, useAccessApprovals } from '../../lib/access-queries.js';
import type { NamedConnector } from '../../lib/approval-note.js';
import { useOrgConnectorsQuery } from '../../lib/org-connector-queries.js';
import { queryError } from '../../lib/queries.js';

const CARD_GAP = 16;
const NO_CONTEXT: ApprovalContext = { agentId: '', groups: [], tools: {} };
const WAITING_NOTE = { member: 'Asked from your own tools. Nothing runs until you approve it.', admin: 'Asked by members from their own tools, you included. Nothing runs until it is approved.' } as const;

function useAccessOwner(): ApprovalOwner {
  const user = activeAccount()?.user;
  return { name: ACCESS_TITLE, seed: user?.id ?? 'account', src: user?.picture ?? null, home: ACCESS_HOME, runs: APP_RUNS };
}

function shownOf(found: AccessApproval, named: NamedConnector | null | undefined): ApprovalShown {
  const card = approvalCard(found.approval);
  return { approval: found.approval, where: named === undefined ? undefined : (named?.name ?? card.connector), connector: named, mark: <ApprovalMark card={card} connector={named} /> };
}

export function AccessApprovalPage({ id }: { id: string }): ReactNode {
  const client = useQueryClient();
  const owner = useAccessOwner();
  const approvals = useAccessApprovals();
  const connectors = useOrgConnectorsQuery();
  const source: ApprovalSource<AccessApproval> = {
    read: { data: approvals.data === null ? [] : approvals.data, error: approvals.error },
    retry: approvals.refetch,
    pick: (list) => list.find((one) => one.approval.id === id),
    show: (found) => shownOf(found, accessConnector(found, connectors)),
    send: (decision) => decideAccessApproval(id, decision),
    refresh: () => refreshAccessApprovals(client),
  };
  return <ApprovalScreen owner={owner} source={source} />;
}

function Card({ found, connectors }: { found: AccessApproval; connectors: ConnectorsRead }): ReactNode {
  const client = useQueryClient();
  const decide = async (decision: Decision): Promise<void> => {
    await decideAccessApproval(found.approval.id, decision);
    await refreshAccessApprovals(client);
  };
  return <ApprovalCardView approval={found.approval} context={NO_CONTEXT} details={accessApprovalLink(found.approval.id)} decide={decide} connector={accessConnector(found, connectors) ?? undefined} />;
}

interface WaitingProps {
  approvals: AccessApproval[];
  error: unknown;
  retry: () => unknown;
  connectors: ConnectorsRead;
}

export function WaitingForYou({ approvals, error, retry, connectors }: WaitingProps): ReactNode {
  if (approvals.length === 0 && (error === null || error === undefined)) return null;
  return (
    <Group label="Waiting for you" note={WAITING_NOTE[activeAccount()?.role === 'admin' ? 'admin' : 'member']}>
      <Column gap={CARD_GAP} padding={{ y: 14 }}>
        {error === null || error === undefined ? null : <ErrorState title="Could not check for new approvals" text={queryError(error, 'Metro did not answer.')} onRetry={retry} />}
        {approvals.map((found) => (
          <Card key={found.approval.id} found={found} connectors={connectors} />
        ))}
      </Column>
    </Group>
  );
}
