import { createContext, type ReactNode, useContext, useState } from 'react';
import { Pressable } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ApprovalPart, ChatPart, ToolPart } from '@metro-labs/core/chat';
import type { LiveWorker } from '@metro-labs/client/api/chat-turns';
import { connectorOfKey } from '@metro-labs/client/api/connector-key';
import { Icon } from '../Icon.js';
import { Spinner } from '../Spinner.js';
import { allSides } from '../ui/edges.js';
import { SkeletonBlock, SkeletonLine } from '../ui/RowsSkeleton.js';
import { FONT_SIZE } from '@stage-labs/kit/tokens';
import { CHAT_LINE, ICON_SIZE } from '../ui/sizes.js';
import { MarkdownBlock } from '../MarkdownBlock.js';
import { ConnectorFavicon } from '../ConnectorFavicon.js';
import { Everything } from '../home/ApprovalCard.js';
import { ChatFileContext, FileView } from './ChatFiles.js';
import { ChatBoxContext, ServerApproval } from './ServerApproval.js';
import { connectorCall, waitingApprovals } from '../../lib/chat-connectors.js';
import { useOrgConnectorsQuery } from '../../lib/org-connector-queries.js';
import { approvalAnswer, callFields, isSubagent, prettyInput, subagentRow, toolLabel, toolSummary, workerPart, type SentAnswer } from '../../lib/chat-words.js';
import { runningPart } from '../../lib/chat-workers.js';
import { go } from '../../lib/nav.js';
import { NO_SHRINK, SHRINK } from '../../lib/style.js';

const LOGO = 24;
const NAME_WIDTH = 80;

export type Answer = (approval: string, allow: boolean) => Promise<void>;

interface PartState {
  live: boolean;
  settled: boolean;
}

function ToolStatus({ part, live, settled }: { part: ToolPart } & PartState): ReactNode {
  const palette = useKitPalette();
  if (part.ok === null) {
    if (live) return <Spinner color={palette.sub} />;
    return settled ? <Icon name="close" size={ICON_SIZE.sm} color={palette.sub} /> : null;
  }
  return <Icon name={part.ok ? 'check' : 'exclamationCircle'} size={ICON_SIZE.sm} color={part.ok ? palette.sub : palette.danger} />;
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
  if (subagent !== null) return { leading: <Icon name="robot" size={ICON_SIZE.sm} color={palette.sub} />, tool: subagent.title, summary: subagent.line, connector: null, prose: true };
  const call = connectorCall(part.name, part.input);
  if (call === null) return { leading: <Icon name="tool" size={ICON_SIZE.sm} color={palette.sub} />, tool: toolLabel(part.name), summary: toolSummary(part.input), connector: null };
  const tool = `${call.tool}${call.more > 0 ? ` +${String(call.more)}` : ''}`;
  const summary = toolSummary(call.arguments);
  if (read.data === undefined && read.error === null) return { leading: <SkeletonBlock width={LOGO} height={LOGO} radius={6} />, tool, summary, connector: <SkeletonLine width={NAME_WIDTH} /> };
  const connector = read.data === undefined ? undefined : connectorOfKey(read.data.connectors, agent, call.key);
  const leading = connector === undefined ? <Icon name="plug" size={ICON_SIZE.sm} color={palette.sub} /> : <ConnectorFavicon name={connector.name} url={connector.url} size={LOGO} />;
  return { leading, tool, summary, connector: <Text size="md" fontWeight="semibold" style={NO_SHRINK} numberOfLines={1}>{connector?.name ?? call.key}</Text> };
}

function ToolHead({ face, part, state, chevron }: { face: ToolFace; part: ToolPart; state: PartState; chevron: 'chevronDown' | 'chevronRight' }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={10}>
      <Column style={NO_SHRINK}>{face.leading}</Column>
      {face.connector}
      <Text size="md" fontWeight="semibold" style={face.prose === true ? SHRINK : NO_SHRINK} numberOfLines={1}>{face.tool}</Text>
      <Text size="md" color="secondary" numberOfLines={1} style={SHRINK}>{face.summary}</Text>
      <Column weight={1} />
      <Row align="center" gap={10} style={NO_SHRINK}>
        <ToolStatus part={part} live={state.live} settled={state.settled} />
        <Icon name={chevron} size={ICON_SIZE.sm} color={palette.sub} />
      </Row>
    </Row>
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

function ToolRow({ part, live, settled, linkWorkers }: { part: ToolPart; linkWorkers: boolean } & PartState): ReactNode {
  const palette = useKitPalette();
  const [open, setOpen] = useState(false);
  const face = useToolFace(part, live);
  const link = useWorkerLink(face, part, linkWorkers);
  const worker = link !== null;
  const press = link ?? ((): void => { setOpen((v) => !v); });
  const shown = open && !worker;
  return (
    <Column gap={10}>
      <Column radius={10} border={allSides(palette.border)} padding={{ x: 12, y: 8 }} gap={10}>
        <Pressable accessibilityRole={worker ? 'link' : 'button'} accessibilityState={worker ? undefined : { expanded: open }} onPress={press}>
          <ToolHead face={face} part={part} state={{ live, settled }} chevron={shown ? 'chevronDown' : 'chevronRight'} />
        </Pressable>
        {shown ? <ToolDetail part={part} /> : null}
      </Column>
      {waitingApprovals(part.name, part.result).map((id) => <ServerApproval key={id} id={id} call={part.input} />)}
    </Column>
  );
}

function ApprovalCard({ part, live, settled, onAnswer }: { part: ApprovalPart; onAnswer: Answer } & PartState): ReactNode {
  const palette = useKitPalette();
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
      {shown.buttons ? (
        <Row gap={10} wrap>
          <Button variant="primary" size="sm" label="Approve" disabled={busy} onPress={() => { answer(true); }} />
          <Button color="secondary" size="sm" label="Deny" disabled={busy} onPress={() => { answer(false); }} />
        </Row>
      ) : (
        <Text size="sm" color="secondary">{shown.words}</Text>
      )}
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
  return <ToolRow part={workerPart(shown)} live={live || running !== undefined} settled={settled} linkWorkers={linkWorkers} />;
}

export function PartView({ part, live, settled, onAnswer, linkWorkers = true }: { part: ChatPart; onAnswer: Answer; linkWorkers?: boolean } & PartState): ReactNode {
  const palette = useKitPalette();
  if (part.type === 'text') return part.text.trim() === '' ? null : <MarkdownBlock text={part.text} size={FONT_SIZE.md} lineHeight={CHAT_LINE} color={palette.link} linkImages />;
  if (part.type === 'tool') return <WorkerToolRow part={part} live={live} settled={settled} linkWorkers={linkWorkers} />;
  if (part.type === 'file') return <FileView file={part.file} />;
  return <ApprovalCard part={part} live={live} settled={settled} onAnswer={onAnswer} />;
}
