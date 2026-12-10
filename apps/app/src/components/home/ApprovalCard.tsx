import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Button } from '@stage-labs/kit/react-native/button';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { AccountGroup } from '@metro-labs/client/api/accounts';
import { approvalCard, lineTarget, type ApprovalCard as Card } from '@metro-labs/client/api/approval-card';
import { decideApproval, type Approval, type Decision } from '@metro-labs/client/api/approvals';
import { stationLabel } from '@metro-labs/client/api/attach';
import type { GroupedTool } from '@metro-labs/client/api/policy';
import { fetchSenderCards } from '@metro-labs/client/api/senders';
import { whenLabel } from '@metro-labs/client/api/when';
import { isApprovalId, routeHash } from '@metro-labs/client/route';
import type { Selection } from '@metro-labs/client/selection';
import { ConnectorFavicon, ConnectorFaviconSkeleton } from '../ConnectorFavicon.js';
import { Disclosure } from '../ui/Disclosure.js';
import { Icon } from '../Icon.js';
import { StationIcon } from '../StationIcon.js';
import { TextLink } from '../TextLink.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { useApprovalTitle, useNamedConnector } from '../../lib/approval-connector.js';
import { accountRow, approvalWhere, othersLine, ruleLine, type NamedConnector } from '../../lib/approval-note.js';
import { DECIDE_FAILED } from '../../lib/approval-page.js';
import { queryError, refresh, useBoxQuery } from '../../lib/queries.js';
import { useIsNarrow } from '../../lib/media.js';
import { SHRINK } from '../../lib/style.js';

const MARK = 24;
const FILE_ICON = 20;
const LABEL_WIDTH = 76;
const TITLE_LINES = 2;
const CARDS_STALE_MS = 5 * 60_000;

export interface ApprovalContext {
  agentId: string;
  groups: AccountGroup[];
  tools: Record<string, GroupedTool[]>;
  pending?: boolean;
}

interface Pending {
  sample: string;
}

type Line = string | null | Pending;

const pendingLine = (sample: string | null): Line => (sample === null ? null : { sample });

export function ApprovalMarkSkeleton(): ReactNode {
  return <ConnectorFaviconSkeleton size={MARK} />;
}

export function ApprovalMark({ card, connector }: { card: Card; connector: NamedConnector | null | undefined }): ReactNode {
  const palette = useKitPalette();
  if (card.station !== null) return <StationIcon station={card.station} size={MARK} />;
  if (card.connector !== null && connector === undefined) return <ApprovalMarkSkeleton />;
  if (card.connector !== null) return <ConnectorFavicon name={connector?.name ?? card.connector} url={connector?.url ?? ''} size={MARK} />;
  return <Icon name="hand" size={MARK} color={palette.text} />;
}

function promptAccount(approval: Approval): { station: string; account: string } {
  const prompt = lineTarget(approval.line);
  return { station: prompt?.station ?? '', account: prompt?.account ?? '' };
}

function useOthers(approval: Approval, context: ApprovalContext): Line {
  const { station, account } = promptAccount(approval);
  const approvers = accountRow(context.groups, station, account)?.approvers ?? [];
  const enabled = approvers.length > 0 && context.agentId !== '';
  const cards = useBoxQuery(['sender-cards', context.agentId, station, account, 'approvers'], () => fetchSenderCards(context.agentId, station, account), {
    enabled,
    staleTime: CARDS_STALE_MS,
    retry: false,
  });
  if (!enabled) return null;
  if (cards.isPending) return pendingLine(othersLine(approvers, approvers.map((id) => ({ id, name: id }))));
  return othersLine(approvers, cards.data ?? []);
}

function Fields({ rows }: { rows: Card['fields'] }): ReactNode {
  if (rows.length === 0) return null;
  return (
    <Column gap={6} margin={{ top: 20 }}>
      {rows.map((field) => (
        <Row key={field.label} gap={12} align="start">
          <Column width={LABEL_WIDTH}>
            <Text size="md" color="secondary" numberOfLines={1}>
              {field.label}
            </Text>
          </Column>
          <Text size="md" numberOfLines={2} style={SHRINK}>
            {field.value}
          </Text>
        </Row>
      ))}
    </Column>
  );
}

function Attachment({ card }: { card: Card }): ReactNode {
  const palette = useKitPalette();
  if (card.file === null) return null;
  const extra = card.moreFiles > 0 ? `+${String(card.moreFiles)} more` : null;
  return (
    <Row gap={10} align="center" margin={{ top: 16 }}>
      <Icon name="documentText" size={FILE_ICON} color={palette.text} />
      <Text size="md" numberOfLines={1} style={SHRINK}>
        {card.file.name}
      </Text>
      {[card.file.size, extra].map((part) =>
        part === null ? null : (
          <Text key={part} size="xs" color="secondary">
            {part}
          </Text>
        ),
      )}
    </Row>
  );
}

export function Everything({ rows }: { rows: readonly { label: string; value: string }[] }): ReactNode {
  if (rows.length === 0) return null;
  const names = rows.map((row) => row.label).join(', ');
  const body = rows.map((row) => `${row.label}: ${row.value}`).join('\n');
  return (
    <Column margin={{ top: 16 }}>
      <Disclosure summary={`Everything in this call: ${names}`} body={body} />
    </Column>
  );
}

export type Decide = (decision: Decision) => Promise<void>;

function useBoxDecide(id: string): Decide {
  const client = useQueryClient();
  return async (decision) => {
    await decideApproval(id, decision);
    await refresh(client, 'approvals');
  };
}

function useAnswer(decide: Decide): { busy: boolean; error: string | null; answer: (decision: Decision) => void } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const answer = (decision: Decision): void => {
    setBusy(true);
    setError(null);
    decide(decision)
      .catch((err: unknown) => {
        setError(queryError(err, DECIDE_FAILED));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return { busy, error, answer };
}

function Answers({ decide }: { decide: Decide }): ReactNode {
  const { busy, error, answer } = useAnswer(decide);
  return (
    <Column gap={10} margin={{ top: 16 }}>
      <Row gap={12}>
        <Column weight={1}>
          <Button size="lg" color="secondary" fullWidth disabled={busy} label="Deny" onPress={() => { answer('deny'); }} />
        </Column>
        <Column weight={1}>
          <Button size="lg" color="primary" fullWidth disabled={busy} label="Approve" onPress={() => { answer('allow'); }} />
        </Column>
      </Row>
      {error === null ? null : <Text size="md" color="danger">{error}</Text>}
    </Column>
  );
}

interface ApprovalCardProps {
  approval: Approval;
  context: ApprovalContext;
  details: Selection;
  decide?: Decide;
  connector?: NamedConnector;
}

function Details({ id, details }: { id: string; details: Selection }): ReactNode {
  if (!isApprovalId(id)) return null;
  return (
    <Column margin={{ top: 16 }}>
      <TextLink to={routeHash(details)}>See all details</TextLink>
    </Column>
  );
}

function Title({ title, sample }: { title: string | undefined; sample: string }): ReactNode {
  if (title === undefined) return <SkeletonText size="md" fontWeight="semibold" sample={sample} numberOfLines={TITLE_LINES} />;
  return (
    <Text size="md" fontWeight="semibold" numberOfLines={TITLE_LINES}>
      {title}
    </Text>
  );
}

function Where({ where }: { where: Line }): ReactNode {
  if (where === null) return null;
  if (typeof where !== 'string') return <SkeletonText size="xs" sample={where.sample} numberOfLines={1} />;
  return (
    <Text size="xs" color="secondary" numberOfLines={1}>
      {where}
    </Text>
  );
}

function Note({ note }: { note: string | Pending }): ReactNode {
  if (note === '') return null;
  return (
    <Column margin={{ top: 20 }}>
      {typeof note === 'string' ? (
        <Text size="xs" color="secondary">
          {note}
        </Text>
      ) : (
        <SkeletonText size="xs" sample={note.sample} />
      )}
    </Column>
  );
}

const contextPending = (card: Card, named: NamedConnector | null | undefined, context: ApprovalContext): boolean =>
  (card.connector !== null && named === undefined) || (card.station !== null && context.pending === true);

const lineText = (line: Line): string | null => (line === null || typeof line === 'string' ? line : line.sample);

const isPending = (line: Line): line is Pending => line !== null && typeof line !== 'string';

function ruleOf(card: Card, tool: string, context: ApprovalContext, named: NamedConnector | null | undefined): Line {
  const rule = ruleLine(card, tool, context.groups, context.tools, named);
  if (!contextPending(card, named, context)) return rule;
  return card.station === null ? pendingLine(rule) : { sample: `${stationLabel(card.station)} asks first.` };
}

function noteOf(parts: Line[]): string | Pending {
  const text = parts.map(lineText).filter((part) => part !== null).join(' ');
  return parts.some(isPending) ? { sample: text } : text;
}

function usePlaceLines(approval: Approval, card: Card, named: NamedConnector | null | undefined, context: ApprovalContext): { where: Line; note: string | Pending } {
  const others = useOthers(approval, context);
  const where = contextPending(card, named, context) ? pendingLine(approvalWhere(card, [], null)) : approvalWhere(card, context.groups, named);
  return { where, note: noteOf([ruleOf(card, approval.tool, context, named), others]) };
}

export function ApprovalCardView({ approval, context, details, decide, connector }: ApprovalCardProps): ReactNode {
  const palette = useKitPalette();
  const narrow = useIsNarrow();
  const boxDecide = useBoxDecide(approval.id);
  const card = approvalCard(approval);
  const named = useNamedConnector(card.connector, connector);
  const title = useApprovalTitle(approval, card, named);
  const { where, note } = usePlaceLines(approval, card, named, context);
  const rows = approval.requestedBy === null ? card.fields : [{ label: 'Asked by', value: approval.requestedBy }, ...card.fields];
  return (
    <Column surface="raised" radius={16} padding={narrow ? 20 : 24} accessibilityLabel={title === undefined ? 'Approval' : `Approval: ${title}`}>
      <Row align="start" gap={12}>
        <ApprovalMark card={card} connector={named} />
        <Column weight={1} minWidth={0} gap={2}>
          <Title title={title} sample={card.title} />
          <Where where={where} />
        </Column>
        <Text size="xs" color="secondary" numberOfLines={1}>
          {whenLabel(approval.requestedAt)}
        </Text>
      </Row>
      <Fields rows={rows} />
      {card.body === null ? null : (
        <Column margin={{ top: 16 }}>
          <Text size="md" color={palette.text} numberOfLines={3}>
            {card.body}
          </Text>
        </Column>
      )}
      <Attachment card={card} />
      <Everything rows={card.everything} />
      <Note note={note} />
      <Details id={approval.id} details={details} />
      <Answers decide={decide ?? boxDecide} />
    </Column>
  );
}
