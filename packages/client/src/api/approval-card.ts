import { approvalFields } from '@metro-labs/core/approval-fields';
import type { Approval } from './approvals.js';
import { isRecord, str } from '../read.js';
import { sizeLabel } from './when.js';

interface CardField {
  label: string;
  value: string;
}

interface CardFile {
  name: string;
  size: string | null;
}

interface CardSummary {
  connector: string | null;
  connectorTool: string | null;
  title: string;
  ask: string;
  fields: CardField[];
  body: string | null;
  file: CardFile | null;
  moreFiles: number;
}

export interface ApprovalCard extends CardSummary {
  everything: CardField[];
}

const PLUGIN_TOOL = /^mcp__plugin_metro_(.+?)__(.+)$/;
const SERVER_TOOL = /^([A-Za-z0-9][A-Za-z0-9_-]*)\.([^.\s]+)$/;
const PLACE = new Set(['line', 'account', 'station', 'text', 'attachments']);
const BODY_MAX = 600;
const VALUE_MAX = 120;
const FIELDS_MAX = 4;

const shorten = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max).trimEnd()}…` : value);

const humanize = (name: string): string => {
  const words = name.replace(/[-_]+/g, ' ').trim();
  return words === '' ? name : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

const lowerFirst = (title: string): string => `${title.charAt(0).toLowerCase()}${title.slice(1)}`;

function scalar(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() === '' ? null : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function argFields(input: Record<string, unknown> | null): CardField[] {
  return Object.entries(input ?? {}).flatMap(([key, value]) => {
    const shown = PLACE.has(key) ? null : scalar(value);
    return shown === null ? [] : [{ label: humanize(key), value: shorten(shown, VALUE_MAX) }];
  }).slice(0, FIELDS_MAX);
}

const baseName = (path: string): string => path.split(/[/\\]/).filter((part) => part !== '').pop() ?? '';

function fileOf(raw: unknown, bytes: number | null): CardFile {
  const size = bytes === null ? null : sizeLabel(bytes);
  if (!isRecord(raw)) return { name: 'A file', size };
  const name = str(raw.name) || baseName(str(raw.path)) || baseName(str(raw.url).split('?')[0] ?? '') || 'A file';
  return { name, size };
}

function filesOf(input: Record<string, unknown> | null, bytes: (number | null)[]): Pick<ApprovalCard, 'file' | 'moreFiles'> {
  const list = Array.isArray(input?.attachments) ? input.attachments : [];
  return { file: list.length === 0 ? null : fileOf(list[0], bytes[0] ?? null), moreFiles: Math.max(0, list.length - 1) };
}

function bodyOf(input: Record<string, unknown> | null): string | null {
  const flat = str(input?.text).replace(/\s+/g, ' ').trim();
  return flat === '' ? null : shorten(flat, BODY_MAX);
}

function metroCard(approval: Approval, input: Record<string, unknown> | null): CardSummary {
  const title = humanize(approval.tool);
  return {
    connector: null,
    connectorTool: null,
    title,
    ask: lowerFirst(title),
    fields: argFields(input),
    body: bodyOf(input),
    ...filesOf(input, approval.fileBytes),
  };
}

export const connectorAsk = (title: string, connector: string): string => `approve ${title} on ${connector}`;

function connectorCard(connector: string, tool: string, input: Record<string, unknown> | null, bytes: (number | null)[]): CardSummary {
  const title = humanize(tool);
  return {
    connector,
    connectorTool: tool,
    title,
    ask: connectorAsk(title, connector),
    fields: argFields(input),
    body: bodyOf(input),
    ...filesOf(input, bytes),
  };
}

function otherCard(approval: Approval): CardSummary {
  const fields = argFields(approval.input);
  return {
    connector: null,
    connectorTool: null,
    title: approval.name,
    ask: `approve ${approval.name}`,
    fields,
    body: fields.length > 0 || approval.preview === '' ? bodyOf(approval.input) : shorten(approval.preview, BODY_MAX),
    file: null,
    moreFiles: 0,
  };
}

function summaryOf(approval: Approval): CardSummary {
  if (approval.tool !== approval.name) return metroCard(approval, approval.input);
  const plugin = PLUGIN_TOOL.exec(approval.name) ?? SERVER_TOOL.exec(approval.name);
  if (plugin?.[1] !== undefined && plugin[2] !== undefined) return connectorCard(plugin[1], plugin[2], approval.input, approval.fileBytes);
  return otherCard(approval);
}

export const approvalCard = (approval: Approval): ApprovalCard => ({
  ...summaryOf(approval),
  everything: approvalFields(approval.input ?? {}).map(({ key, text }) => ({ label: key, value: text })),
});
