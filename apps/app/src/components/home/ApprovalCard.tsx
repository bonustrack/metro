import { type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Button } from '@stage-labs/kit/react-native/button';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { approvalCard, type ApprovalCard as Card } from '@metro-labs/client/api/approval-card';
import { decideApproval, type Approval, type Decision } from '@metro-labs/client/api/approvals';
import { whenLabel } from '@metro-labs/client/api/when';
import { isApprovalId, routeHash } from '@metro-labs/client/route';
import type { Selection } from '@metro-labs/client/selection';
import { ConnectorFavicon, ConnectorFaviconSkeleton } from '../ConnectorFavicon.js';
import { Disclosure } from '../ui/Disclosure.js';
import { Icon } from '../Icon.js';
import { TextLink } from '../TextLink.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { useApprovalTitle, useNamedConnector } from '../../lib/approval-connector.js';
import { approvalWhere, ruleLine, type NamedConnector } from '../../lib/approval-note.js';
import { DECIDE_FAILED } from '../../lib/approval-page.js';
import { refresh } from '../../lib/queries.js';
import { useIsNarrow } from '../../lib/media.js';
import { SHRINK } from '../../lib/style.js';
import { useAction } from '../../lib/use-action.js';

const MARK = 24;
const FILE_ICON = 20;
const LABEL_WIDTH = 76;
const TITLE_LINES = 2;

export function ApprovalMarkSkeleton(): ReactNode {
  return <ConnectorFaviconSkeleton size={MARK} />;
}

export function ApprovalMark({ card, connector }: { card: Card; connector: NamedConnector | null | undefined }): ReactNode {
  const palette = useKitPalette();
  if (card.connector !== null && connector === undefined) return <ApprovalMarkSkeleton />;
  if (card.connector !== null) return <ConnectorFavicon name={connector?.name ?? card.connector} url={connector?.url ?? ''} size={MARK} />;
  return <Icon name="hand" size={MARK} color={palette.text} />;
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

function useBoxDecide({ id, video }: Approval): Decide {
  const client = useQueryClient();
  return async (decision) => {
    await decideApproval(id, decision, undefined, video?.quote);
    await refresh(client, 'approvals');
  };
}

function useAnswer(decide: Decide): { busy: boolean; error: string | null; answer: (decision: Decision) => void } {
  const { busy, error, run } = useAction();
  const answer = (decision: Decision): void => {
    run(() => decide(decision), DECIDE_FAILED);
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

interface SmallLine {
  text: string | null;
  pending: boolean;
}

function Where({ text, pending }: SmallLine): ReactNode {
  if (text === null) return null;
  if (pending) return <SkeletonText size="xs" sample={text} numberOfLines={1} />;
  return (
    <Text size="xs" color="secondary" numberOfLines={1}>
      {text}
    </Text>
  );
}

function Note({ text, pending }: SmallLine): ReactNode {
  if (text === null) return null;
  return (
    <Column margin={{ top: 20 }}>
      {pending ? (
        <SkeletonText size="xs" sample={text} />
      ) : (
        <Text size="xs" color="secondary">
          {text}
        </Text>
      )}
    </Column>
  );
}

export function ApprovalCardView({ approval, details, decide, connector }: ApprovalCardProps): ReactNode {
  const palette = useKitPalette();
  const narrow = useIsNarrow();
  const boxDecide = useBoxDecide(approval);
  const card = approvalCard(approval);
  const named = useNamedConnector(card.connector, connector);
  const title = useApprovalTitle(approval, card, named);
  const pending = card.connector !== null && named === undefined;
  const rows = approval.requestedBy === null ? card.fields : [{ label: 'Asked by', value: approval.requestedBy }, ...card.fields];
  return (
    <Column surface="raised" radius={16} padding={narrow ? 20 : 24} accessibilityLabel={title === undefined ? 'Approval' : `Approval: ${title}`}>
      <Row align="start" gap={12}>
        <ApprovalMark card={card} connector={named} />
        <Column weight={1} minWidth={0} gap={2}>
          <Title title={title} sample={card.title} />
          <Where text={approvalWhere(card, named)} pending={pending} />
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
      <Note text={ruleLine(card, named)} pending={pending} />
      <Details id={approval.id} details={details} />
      <Answers decide={decide ?? boxDecide} />
    </Column>
  );
}
