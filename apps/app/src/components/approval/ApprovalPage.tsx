import { type ReactNode, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Button } from '@stage-labs/kit/react-native/button';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { approvalCard, type ApprovalCard } from '@metro-labs/client/api/approval-card';
import type { Approval, Decision } from '@metro-labs/client/api/approvals';
import { Icon, type IconName } from '../Icon.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, GroupSkeleton } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { LogBlock, LogBlockSkeleton } from '../ui/LogBlock.js';
import { Skeleton, SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { side } from '../ui/edges.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ApprovalMarkSkeleton } from '../home/ApprovalCard.js';
import { ApprovalShell, useApprovalGap, type ApprovalOwner } from './ApprovalFrame.js';
import { useApprovalTitle } from '../../lib/approval-connector.js';
import type { NamedConnector } from '../../lib/approval-note.js';
import { ANSWER_IDLE, approvalPageState, DECIDE_FAILED, GONE_WORDS, resultWords, runAnswer, type AnswerState, type Answering, type ApprovalRead } from '../../lib/approval-page.js';
import { logError } from '../../lib/log.js';
import { go } from '../../lib/nav.js';
import { queryError } from '../../lib/queries.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { useDocumentTitle } from '../../lib/title.js';
import { timeOf } from '../../lib/when-words.js';

const BUTTON_HEIGHT = 48;
const PENDING = {
  title: 230,
  place: { title: 120, subtitle: 60 },
  asked: 160,
  tool: 130,
  everything: 154,
  fields: [
    { label: 28, value: 240 },
    { label: 30, value: 170 },
  ],
  received: 134,
  request: ['100%', '55%'],
} as const;

type FactName = 'asked' | 'by' | 'tool';

const FACT: Record<FactName, { label: string; icon: IconName }> = {
  asked: { label: 'Asked', icon: 'clock' },
  by: { label: 'Asked by', icon: 'key' },
  tool: { label: 'Tool', icon: 'processor' },
};

export interface ApprovalShown {
  approval: Approval;
  where: string | null | undefined;
  connector: NamedConnector | null | undefined;
  mark: ReactNode;
}

export interface ApprovalSource<T> {
  read: ApprovalRead<T>;
  retry: () => unknown;
  pick: (items: T[]) => T | undefined;
  show: (item: T) => ApprovalShown;
  send: (decision: Decision) => Promise<void>;
  refresh: () => Promise<void>;
}

interface Answers<T> {
  answering: Answering<T>;
  busy: Decision | null;
  error: string | null;
  answer: (item: T, decision: Decision) => void;
}

function useAnswers<T>(send: (decision: Decision) => Promise<void>, refresh: () => Promise<void>): Answers<T> {
  const [state, setState] = useState<AnswerState<T>>(ANSWER_IDLE);
  const update = (patch: Partial<AnswerState<T>>): void => {
    setState((prev) => ({ ...prev, ...patch }));
  };
  const answer = (item: T, decision: Decision): void => {
    if (state.busy !== null || state.outcome !== null) return;
    runAnswer(item, decision, { send, refresh, update, errorText: (err) => queryError(err, DECIDE_FAILED) }).catch(logError('approval.answer'));
  };
  return { answering: { held: state.held, outcome: state.outcome }, busy: state.busy, error: state.error, answer };
}

function placeLabel(card: ApprovalCard): string {
  if (card.connector !== null) return 'Connector';
  return card.station === null ? 'Where' : 'Channel';
}

function Place({ shown, card }: { shown: ApprovalShown; card: ApprovalCard }): ReactNode {
  if (shown.where === undefined)
    return (
      <Skeleton>
        <ItemSkeleton title={PENDING.place.title} subtitleText={placeLabel(card)} leading={shown.mark} />
      </Skeleton>
    );
  if (shown.where === null) return null;
  return <Item title={shown.where} subtitle={placeLabel(card)} leading={shown.mark} />;
}

function TitleSkeleton(): ReactNode {
  return <SkeletonText size="2xl" fontWeight="semibold" width={PENDING.title} />;
}

function Title({ text }: { text: string | undefined }): ReactNode {
  if (text === undefined) return <TitleSkeleton />;
  return (
    <Text accessibilityRole="header" size="2xl" fontWeight="semibold">
      {text}
    </Text>
  );
}

function FactIcon({ name }: { name: IconName }): ReactNode {
  const palette = useKitPalette();
  return <Icon name={name} size={ICON_SIZE.lg} color={palette.text} />;
}

function Fact({ name, title }: { name: FactName; title: string }): ReactNode {
  return <Item title={title} subtitle={FACT[name].label} leading={<FactIcon name={FACT[name].icon} />} />;
}

function FactSkeleton({ name, width }: { name: FactName; width: number }): ReactNode {
  return <ItemSkeleton title={width} subtitleText={FACT[name].label} leading={<FactIcon name={FACT[name].icon} />} />;
}

function Facts({ shown, card }: { shown: ApprovalShown; card: ApprovalCard }): ReactNode {
  const technical = useTechnicalDetails();
  const asked = shown.approval.requestedAt;
  const by = shown.approval.requestedBy;
  return (
    <Group>
      <Place shown={shown} card={card} />
      {asked === '' ? null : <Fact name="asked" title={timeOf(asked, technical)} />}
      {by === null ? null : <Fact name="by" title={by} />}
      {technical ? <Fact name="tool" title={shown.approval.name} /> : null}
    </Group>
  );
}

function FactsSkeleton(): ReactNode {
  return (
    <Group>
      <ItemSkeleton title={PENDING.place.title} subtitle={PENDING.place.subtitle} leading={<ApprovalMarkSkeleton />} />
      <FactSkeleton name="asked" width={PENDING.asked} />
      <FactSkeleton name="tool" width={PENDING.tool} />
    </Group>
  );
}

function HeadFrame({ title, facts }: { title: ReactNode; facts: ReactNode }): ReactNode {
  return (
    <Column gap={8}>
      {title}
      {facts}
    </Column>
  );
}

function FieldFrame({ label, value }: { label: ReactNode; value: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column gap={4} padding={{ y: 14 }} border={{ bottom: side(palette.border) }}>
      {label}
      {value}
    </Column>
  );
}

function Field({ label, value }: { label: string; value: string }): ReactNode {
  const palette = useKitPalette();
  return (
    <FieldFrame
      label={
        <Text size="xs" color="secondary">
          {label}
        </Text>
      }
      value={
        <Text size="md" color={palette.text} selectable>
          {value}
        </Text>
      }
    />
  );
}

function Quiet({ text }: { text: string }): ReactNode {
  return (
    <Column padding={{ y: 14 }}>
      <Text size="md" color="secondary">
        {text}
      </Text>
    </Column>
  );
}

function Details({ approval, card }: { approval: Approval; card: ApprovalCard }): ReactNode {
  const technical = useTechnicalDetails();
  const raw = approval.request.trim();
  if (card.everything.length === 0)
    return (
      <Group label="Details">
        {raw === '' || raw === '{}' ? <Quiet text="No details came with this request." /> : <LogBlock text={approval.request} maxHeight={null} />}
      </Group>
    );
  return (
    <>
      <Group label="Everything in this call">
        {card.everything.map((field, index) => (
          <Field key={`${String(index)}:${field.label}`} label={field.label} value={field.value} />
        ))}
      </Group>
      {technical && raw !== '' ? (
        <Group label="As Metro received it">
          <LogBlock text={approval.request} maxHeight={null} />
        </Group>
      ) : null}
    </>
  );
}

function ButtonsFrame({ deny, approve, error }: { deny: ReactNode; approve: ReactNode; error?: ReactNode }): ReactNode {
  return (
    <Column gap={10}>
      <Row gap={12}>
        <Column weight={1}>{deny}</Column>
        <Column weight={1}>{approve}</Column>
      </Row>
      {error}
    </Column>
  );
}

function Buttons<T>({ item, answers }: { item: T; answers: Answers<T> }): ReactNode {
  const { busy, error, answer } = answers;
  return (
    <ButtonsFrame
      deny={<Button size="lg" color="secondary" fullWidth disabled={busy !== null} loading={busy === 'deny'} label="Deny" onPress={() => { answer(item, 'deny'); }} />}
      approve={<Button size="lg" color="primary" fullWidth disabled={busy !== null} loading={busy === 'allow'} label="Approve" onPress={() => { answer(item, 'allow'); }} />}
      error={error === null ? null : <Text size="md" color="danger">{error}</Text>}
    />
  );
}

function ButtonSkeleton(): ReactNode {
  return <SkeletonBlock width="100%" height={BUTTON_HEIGHT} radius={BUTTON_HEIGHT / 2} />;
}

function backHome(owner: ApprovalOwner): { label: string; onPress: () => void } {
  return { label: `Back to ${owner.name}`, onPress: () => { go(owner.home); } };
}

function Result({ owner, decision }: { owner: ApprovalOwner; decision: Decision }): ReactNode {
  const words = resultWords(decision, owner.runs);
  return <StateBlock icon={decision === 'allow' ? 'checkCircle' : 'ban'} title={words.title} text={words.text} action={backHome(owner)} />;
}

function Gone({ owner }: { owner: ApprovalOwner }): ReactNode {
  return <StateBlock icon="clock" title={GONE_WORDS.title} text={GONE_WORDS.text} action={backHome(owner)} />;
}

interface ShownPageProps<T> {
  owner: ApprovalOwner;
  item: T;
  shown: ApprovalShown;
  decision: Decision | null;
  answers: Answers<T>;
}

function ShownPage<T>({ owner, item, shown, decision, answers }: ShownPageProps<T>): ReactNode {
  const card = approvalCard(shown.approval);
  const title = useApprovalTitle(shown.approval, card, shown.connector);
  return (
    <ApprovalShell owner={owner}>
      <HeadFrame title={<Title text={title} />} facts={<Facts shown={shown} card={card} />} />
      <Details approval={shown.approval} card={card} />
      {decision === null ? <Buttons item={item} answers={answers} /> : <Result owner={owner} decision={decision} />}
    </ApprovalShell>
  );
}

function PageSkeleton(): ReactNode {
  const gap = useApprovalGap();
  return (
    <Skeleton>
      <Column gap={gap}>
        <HeadFrame title={<TitleSkeleton />} facts={<FactsSkeleton />} />
        <GroupSkeleton label={PENDING.everything}>
          {PENDING.fields.map((field, index) => (
            <FieldFrame key={index} label={<SkeletonText size="xs" width={field.label} />} value={<SkeletonText size="md" width={field.value} />} />
          ))}
        </GroupSkeleton>
        <GroupSkeleton label={PENDING.received}>
          <LogBlockSkeleton lines={PENDING.request} />
        </GroupSkeleton>
        <ButtonsFrame deny={<ButtonSkeleton />} approve={<ButtonSkeleton />} />
      </Column>
    </Skeleton>
  );
}

export function ApprovalScreen<T>({ owner, source }: { owner: ApprovalOwner; source: ApprovalSource<T> }): ReactNode {
  useDocumentTitle(`Approval - ${owner.name}`);
  const answers = useAnswers<T>(source.send, source.refresh);
  const state = approvalPageState(source.read, source.pick, answers.answering);
  if (state.kind === 'waiting') return <ShownPage owner={owner} item={state.item} shown={source.show(state.item)} decision={null} answers={answers} />;
  if (state.kind === 'answered') return <ShownPage owner={owner} item={state.item} shown={source.show(state.item)} decision={state.decision} answers={answers} />;
  return (
    <ApprovalShell owner={owner}>
      {state.kind === 'loading' ? <PageSkeleton /> : null}
      {state.kind === 'failed' ? <ErrorState title="Could not load this request" text={queryError(source.read.error, 'Metro did not answer.')} onRetry={source.retry} /> : null}
      {state.kind === 'gone' ? <Gone owner={owner} /> : null}
    </ApprovalShell>
  );
}
