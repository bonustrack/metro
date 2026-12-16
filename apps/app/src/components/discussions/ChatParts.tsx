import { createContext, memo, type ReactNode, useContext, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ApprovalPart, ChatPart, ToolPart } from '@metro-labs/core/chat';
import type { LiveWorker } from '@metro-labs/client/api/chat-turns';
import { connectorOfKey } from '@metro-labs/client/api/connector-key';
import { Icon, type IconName } from '../Icon.js';
import { allSides } from '../ui/edges.js';
import { useHover } from '../ui/hover.js';
import { SkeletonBlock, SkeletonText, type SkeletonWidth } from '../ui/Skeleton.js';
import { FONT_SIZE } from '@stage-labs/kit/tokens';
import { ICON_SIZE, MESSAGE_LINE } from '../ui/sizes.js';
import { MarkdownBlock } from '../MarkdownBlock.js';
import { ConnectorFavicon, ConnectorFaviconSkeleton } from '../ConnectorFavicon.js';
import { Everything } from '../home/ApprovalCard.js';
import { EndedMark, RunningFor } from './ActivityDot.js';
import { ChatFileContext, FileView } from './ChatFiles.js';
import { ChatBoxContext, ServerApproval } from './ServerApproval.js';
import { connectorCall, waitingApprovals } from '../../lib/chat-connectors.js';
import { useOrgConnectorsQuery } from '../../lib/org-connector-queries.js';
import { currentStep, failedWords, namesConnector, replyItems, runWords, stepVerb } from '../../lib/chat-tool-runs.js';
import { approvalAnswer, callFields, isSubagent, prettyInput, subagentRow, toolLabel, toolSummary, workerPart, type SentAnswer } from '../../lib/chat-words.js';
import { runningPart } from '../../lib/chat-workers.js';
import { go } from '../../lib/nav.js';
import { NO_SHRINK, SHRINK } from '../../lib/style.js';

const LOGO = 24;
const NAME_PENDING = 64;
const TOOL_ICON_RADIUS = Math.round(ICON_SIZE.sm / 4);

const ANSWER_WIDTH = 200;

const WORKER_TOOLS: ReadonlySet<string> = new Set(['SendMessage', 'ListAgents']);

const toolIcon = (name: string): IconName => (WORKER_TOOLS.has(name) ? 'agents' : 'tool');

const styles = StyleSheet.create({ icon: { width: ICON_SIZE.sm, height: ICON_SIZE.sm } });

export const ApprovalAnswererContext = createContext<string | null | undefined>(null);

export type Answer = (approval: string, allow: boolean) => Promise<void>;

interface PartState {
  live: boolean;
  settled: boolean;
}

function ToolStatus({ part, live, settled, since }: { part: ToolPart; since: number | null } & PartState): ReactNode {
  if (part.ok === null) {
    if (live) return <RunningFor since={since} size={ICON_SIZE.sm} />;
    return settled ? <EndedMark state="stopped" /> : null;
  }
  return <EndedMark state={part.ok ? 'done' : 'failed'} />;
}

function Detail({ label, text }: { label: string; text: string }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column gap={4}>
      <Text size="xs" color="secondary">{label}</Text>
      <Column radius={8} padding={{ x: 12, y: 10 }} background={palette.inputBg}>
        <Text size="sm" selectable>{text}</Text>
      </Column>
    </Column>
  );
}

function NamePending({ width }: { width: SkeletonWidth }): ReactNode {
  return (
    <View style={NO_SHRINK}>
      <SkeletonText size="md" fontWeight="semibold" width={width} />
    </View>
  );
}

interface ToolFace {
  leading: ReactNode;
  tool: string;
  summary: string;
  connector: ReactNode;
  prose?: boolean;
}

function useToolFace(part: ToolPart, live: boolean): ToolFace {
  const palette = useKitPalette();
  const { agent } = useContext(ChatBoxContext);
  const read = useOrgConnectorsQuery();
  const subagent = subagentRow(part, live);
  if (subagent !== null) return { leading: <Icon name="agents" size={ICON_SIZE.sm} color={palette.sub} />, tool: subagent.title, summary: subagent.line, connector: null, prose: true };
  const call = connectorCall(part.name, part.input);
  if (call === null) return { leading: <Icon name={toolIcon(part.name)} size={ICON_SIZE.sm} color={palette.sub} />, tool: toolLabel(part.name), summary: toolSummary(part.input), connector: null };
  const tool = `${call.tool}${call.more > 0 ? ` +${String(call.more)}` : ''}`;
  const summary = toolSummary(call.arguments);
  if (read.data === undefined && read.error === null) return { leading: <ConnectorFaviconSkeleton size={LOGO} />, tool, summary, connector: <NamePending width={NAME_PENDING} /> };
  const connector = read.data === undefined ? undefined : connectorOfKey(read.data.connectors, agent, call.key);
  const leading = connector === undefined ? <Icon name="plug" size={ICON_SIZE.sm} color={palette.sub} /> : <ConnectorFavicon name={connector.name} url={connector.url} size={LOGO} />;
  return { leading, tool, summary, connector: <Text size="md" fontWeight="semibold" style={NO_SHRINK} numberOfLines={1}>{connector?.name ?? call.key}</Text> };
}

function ToolBox({ children }: { children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column radius={10} border={allSides(palette.border)} padding={{ x: 12, y: 8 }} gap={10}>
      {children}
    </Column>
  );
}

function HeadFrame({ leading, trailing, children }: { leading: ReactNode; trailing: ReactNode; children: ReactNode }): ReactNode {
  return (
    <Row align="center" gap={10}>
      <Column style={NO_SHRINK}>{leading}</Column>
      {children}
      <Column weight={1} />
      <Row align="center" gap={10} style={NO_SHRINK}>
        {trailing}
      </Row>
    </Row>
  );
}

function ToolHead({ face, part, state, since, chevron }: { face: ToolFace; part: ToolPart; state: PartState; since: number | null; chevron: 'chevronDown' | 'chevronRight' }): ReactNode {
  const palette = useKitPalette();
  const trailing = (
    <>
      <ToolStatus part={part} live={state.live} settled={state.settled} since={since} />
      <Icon name={chevron} size={ICON_SIZE.sm} color={palette.sub} />
    </>
  );
  return (
    <HeadFrame leading={face.leading} trailing={trailing}>
      {face.connector}
      <Text size="md" fontWeight="semibold" style={face.prose === true ? SHRINK : NO_SHRINK} numberOfLines={1}>{face.tool}</Text>
      <Text size="md" color="secondary" numberOfLines={1} style={SHRINK}>{face.summary}</Text>
    </HeadFrame>
  );
}

function TrailingSlots(): ReactNode {
  return (
    <>
      <View style={styles.icon} />
      <View style={styles.icon} />
    </>
  );
}

export function ToolRowSkeleton({ tool, summary }: { tool: SkeletonWidth; summary: SkeletonWidth }): ReactNode {
  return (
    <ToolBox>
      <HeadFrame leading={<SkeletonBlock width={ICON_SIZE.sm} height={ICON_SIZE.sm} radius={TOOL_ICON_RADIUS} />} trailing={<TrailingSlots />}>
        <NamePending width={tool} />
        <SkeletonText size="md" width={summary} />
      </HeadFrame>
    </ToolBox>
  );
}

function ToolDetail({ part }: { part: ToolPart }): ReactNode {
  return (
    <Column gap={10}>
      {part.input === '' ? null : <Detail label="Input" text={prettyInput(part.input)} />}
      {part.result === null ? null : <Detail label={part.ok === false ? 'Error' : 'Result'} text={part.result === '' ? 'No output.' : part.result} />}
    </Column>
  );
}

function useWorkerLink(face: ToolFace, part: ToolPart, linkWorkers: boolean): (() => void) | null {
  const { chat } = useContext(ChatFileContext);
  if (!linkWorkers || face.prose !== true || chat === '') return null;
  return () => { go({ kind: 'chat', id: chat, worker: part.id }); };
}

function ToolRow({ part, live, settled, since, linkWorkers }: { part: ToolPart; since: number | null; linkWorkers: boolean } & PartState): ReactNode {
  const [open, setOpen] = useState(false);
  const face = useToolFace(part, live);
  const link = useWorkerLink(face, part, linkWorkers);
  const worker = link !== null;
  const press = link ?? ((): void => { setOpen((v) => !v); });
  const shown = open && !worker;
  return (
    <Column gap={10}>
      <ToolBox>
        <Pressable accessibilityRole={worker ? 'link' : 'button'} accessibilityState={worker ? undefined : { expanded: open }} onPress={press}>
          <ToolHead face={face} part={part} state={{ live, settled }} since={since} chevron={shown ? 'chevronDown' : 'chevronRight'} />
        </Pressable>
        {shown ? <ToolDetail part={part} /> : null}
      </ToolBox>
      {waitingApprovals(part.name, part.result).map((id) => <ServerApproval key={id} id={id} call={part.input} />)}
    </Column>
  );
}

interface AnswerSlotProps {
  shown: ReturnType<typeof approvalAnswer>;
  only: string | null | undefined;
  busy: boolean;
  answer: (allow: boolean) => void;
}

function AnswerSlot({ shown, only, busy, answer }: AnswerSlotProps): ReactNode {
  if (!shown.buttons) return <Text size="sm" color="secondary">{shown.words}</Text>;
  if (only === undefined) return <SkeletonText size="sm" width={ANSWER_WIDTH} />;
  if (only !== null) return <Text size="sm" color="secondary">{only}</Text>;
  return (
    <Row gap={10} wrap>
      <Button variant="primary" size="sm" label="Approve" disabled={busy} onPress={() => { answer(true); }} />
      <Button color="secondary" size="sm" label="Deny" disabled={busy} onPress={() => { answer(false); }} />
    </Row>
  );
}

function ApprovalCard({ part, live, settled, onAnswer }: { part: ApprovalPart; onAnswer: Answer } & PartState): ReactNode {
  const palette = useKitPalette();
  const only = useContext(ApprovalAnswererContext);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [sent, setSent] = useState<SentAnswer | null>(null);
  const shown = approvalAnswer(part, live, settled, sent);
  const answer = (allow: boolean): void => {
    setBusy(true);
    setFailed(null);
    onAnswer(part.id, allow)
      .then(() => { setSent({ state: part.state, allow }); })
      .catch((err: unknown) => { setFailed(err instanceof Error ? err.message : 'The answer did not reach the agent.'); })
      .finally(() => { setBusy(false); });
  };
  const summary = toolSummary(part.input);
  return (
    <Column radius={12} border={allSides(palette.border)} padding={14} gap={10} background={palette.inputBg}>
      <Row align="center" gap={8}>
        <Icon name="hand" size={ICON_SIZE.sm} color={palette.link} />
        <Text size="md" fontWeight="semibold" style={SHRINK}>{shown.buttons ? 'The agent asks before it runs this' : 'The agent asked before it ran this'}</Text>
      </Row>
      <Text size="sm" fontWeight="semibold">{toolLabel(part.tool)}</Text>
      {summary === '' ? null : <Text size="sm" color="secondary" selectable>{summary}</Text>}
      <Everything rows={callFields(part.input)} />
      <AnswerSlot shown={shown} only={only} busy={busy} answer={answer} />
      {failed === null ? null : <Text size="sm" color="danger">{failed}</Text>}
    </Column>
  );
}

export interface WorkerStates {
  parts: ReadonlyMap<string, ToolPart>;
  running: ReadonlyMap<string, LiveWorker>;
}

export const WorkerStatesContext = createContext<WorkerStates>({ parts: new Map(), running: new Map() });

function WorkerToolRow({ part, live, settled, linkWorkers }: { part: ToolPart; linkWorkers: boolean } & PartState): ReactNode {
  const states = useContext(WorkerStatesContext);
  const running = states.running.get(part.id);
  const shown = isSubagent(part.name) ? runningPart(states.parts.get(part.id) ?? part, running) : part;
  return <ToolRow part={workerPart(shown)} live={live || running !== undefined} settled={settled} since={running?.since ?? null} linkWorkers={linkWorkers} />;
}

const PartView = memo(function PartView({ part, live, settled, onAnswer, linkWorkers = true }: { part: ChatPart; onAnswer: Answer; linkWorkers?: boolean } & PartState): ReactNode {
  const palette = useKitPalette();
  if (part.type === 'text') return part.text.trim() === '' ? null : <MarkdownBlock text={part.text} size={FONT_SIZE.lg} lineHeight={MESSAGE_LINE} color={palette.link} linkImages />;
  if (part.type === 'tool') return <WorkerToolRow part={part} live={live} settled={settled} linkWorkers={linkWorkers} />;
  if (part.type === 'file') return <FileView file={part.file} />;
  return <ApprovalCard part={part} live={live} settled={settled} onAnswer={onAnswer} />;
});

const RUN_INDENT = ICON_SIZE.sm + 8;
const RUN_PENDING = 220;

function StepLine({ part, live, settled }: { part: ToolPart } & PartState): ReactNode {
  const [open, setOpen] = useState(false);
  const face = useToolFace(part, live);
  const call = face.connector !== null;
  return (
    <Column gap={10}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => { setOpen((v) => !v); }}>
        <Row align="center" gap={10}>
          {call ? <Column style={NO_SHRINK}>{face.leading}</Column> : null}
          {face.connector}
          <Text size="md" style={NO_SHRINK} numberOfLines={1}>{call ? face.tool : stepVerb(part)}</Text>
          <Text size="md" color="secondary" numberOfLines={1} style={SHRINK}>{face.summary}</Text>
          <Column weight={1} />
          {part.ok === true ? null : (
            <Row style={NO_SHRINK}>
              <ToolStatus part={part} live={live} settled={settled} since={part.since ?? null} />
            </Row>
          )}
        </Row>
      </Pressable>
      {open ? <ToolDetail part={part} /> : null}
    </Column>
  );
}

function useRunWords(steps: readonly ToolPart[]): string | null {
  const { agent } = useContext(ChatBoxContext);
  const read = useOrgConnectorsQuery();
  if (namesConnector(steps) && read.data === undefined && read.error === null) return null;
  const connectors = read.data?.connectors;
  return runWords(steps, (key) => (connectors === undefined ? undefined : connectorOfKey(connectors, agent, key))?.name ?? key);
}

function ToolRun({ steps, live, settled, startOpen }: { steps: readonly ToolPart[]; startOpen: boolean } & PartState): ReactNode {
  const palette = useKitPalette();
  const [open, setOpen] = useState(startOpen);
  const [hovered, hover] = useHover();
  const words = useRunWords(steps);
  const failed = failedWords(steps);
  const current = currentStep(steps, live);
  const tone = hovered ? 'link' : 'secondary';
  const shown = open ? steps : current === undefined ? [] : [current];
  return (
    <Column gap={8}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => { setOpen((v) => !v); }} onHoverIn={hover.onHoverIn} onHoverOut={hover.onHoverOut}>
        <Row align="center" gap={8}>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={ICON_SIZE.sm} color={hovered ? palette.link : palette.sub} />
          {words === null ? <SkeletonText size="md" width={RUN_PENDING} /> : <Text size="md" color={tone} numberOfLines={1} style={SHRINK}>{words}</Text>}
          {failed === null ? null : <Text size="md" color={tone} numberOfLines={1} style={NO_SHRINK}>{`· ${failed}`}</Text>}
        </Row>
      </Pressable>
      {shown.length === 0 ? null : (
        <Column gap={8} padding={{ left: RUN_INDENT }}>
          {shown.map((part) => <StepLine key={part.id} part={part} live={live} settled={settled} />)}
        </Column>
      )}
    </Column>
  );
}

interface PartsProps extends PartState {
  parts: readonly ChatPart[];
  onAnswer: Answer;
  openRuns?: boolean;
}

export function ReplyParts({ parts, live, settled, onAnswer, openRuns = false }: PartsProps): ReactNode {
  const items = useMemo(() => replyItems(parts), [parts]);
  return items.map((item) =>
    item.kind === 'run' ? (
      <ToolRun key={`run-${String(item.at)}`} steps={item.steps} live={live} settled={settled} startOpen={openRuns} />
    ) : (
      <PartView key={`${item.part.type}-${String(item.at)}`} part={item.part} live={live} settled={settled} onAnswer={onAnswer} />
    ),
  );
}
