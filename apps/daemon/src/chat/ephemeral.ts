import { CHAT_FILE_MAX, fileNameOf, fileTypeOf, type ChatFile } from '@metro-labs/core/chat';
import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';

const ENTRIES_MAX = 500;
const TEXT_MAX = 12_001;
const NAME_MAX = 254;
const TOOLS_MAX = 30;
const TOOL_MAX = 128;
const INPUT_MAX = 401;
const RESULT_MAX = 801;

export interface EphemeralHistoryCall {
  name: string;
  input: string;
  result: string | null;
}

export interface EphemeralHistoryEntry {
  role: 'person' | 'agent';
  name: string | null;
  text: string;
  tools: string[];
  calls: EphemeralHistoryCall[];
}

export interface EphemeralHistory {
  entries: EphemeralHistoryEntry[];
  older: number;
}

const short = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : null;

function callOf(raw: unknown): EphemeralHistoryCall | null {
  const name = isRecord(raw) ? short(raw.name, TOOL_MAX) : null;
  if (name === null || !isRecord(raw)) return null;
  return {
    name,
    input: typeof raw.input === 'string' ? raw.input.slice(0, INPUT_MAX) : '',
    result: typeof raw.result === 'string' ? raw.result.slice(0, RESULT_MAX) : null,
  };
}

function entryOf(raw: unknown): EphemeralHistoryEntry | null {
  if (!isRecord(raw) || (raw.role !== 'person' && raw.role !== 'agent')) return null;
  const text = typeof raw.text === 'string' ? raw.text.slice(0, TEXT_MAX) : '';
  const tools = (Array.isArray(raw.tools) ? raw.tools : [])
    .slice(0, TOOLS_MAX)
    .map((tool) => short(tool, TOOL_MAX))
    .filter((tool): tool is string => tool !== null);
  const calls = (Array.isArray(raw.calls) ? raw.calls : [])
    .slice(0, TOOLS_MAX)
    .map(callOf)
    .filter((call): call is EphemeralHistoryCall => call !== null);
  if (text.trim() === '' && tools.length === 0 && calls.length === 0) return null;
  return { role: raw.role, name: short(raw.name, NAME_MAX), text, tools, calls };
}

export function ephemeralHistoryOf(raw: unknown): EphemeralHistory | null {
  if (!Array.isArray(raw)) return null;
  const entries = raw.slice(-ENTRIES_MAX).map(entryOf).filter((entry): entry is EphemeralHistoryEntry => entry !== null);
  return entries.length === 0 ? null : { entries, older: Math.max(0, raw.length - ENTRIES_MAX) };
}

export function ephemeralFileOf(id: string, rawName: unknown, rawType: unknown, size: number | null): ChatFile {
  const validId = parseId(id);
  const name = fileNameOf(typeof rawName === 'string' ? decodeName(rawName) : rawName);
  if (validId === null || name === null || size === null || size > CHAT_FILE_MAX) {
    throw new ApiError('File name, id and size within the limit are required.', 400);
  }
  return { id: validId, name, type: fileTypeOf(rawType), size };
}

function decodeName(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
