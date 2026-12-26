import type { AskLine, CallLine } from './chat-askers.js';
import type { Revision, Tagged } from './chat-reply.js';
import type { LiveWorker } from './chat-work.js';
import type { TagsLine } from './chat-tags-tool.js';
import type { SharedFile } from '@metro-labs/core/chat-tools';

export interface UsageLine {
  t: 'usage';
  r: string;
  model: string | null;
  input: number;
  output: number;
  cached: number;
  thought: number;
  total: number;
}

export interface FileLine {
  t: 'file';
  r: string;
  n: number;
  at: number;
  data: string;
}

export interface SentFileLine {
  t: 'share';
  r: string;
  n: number;
  name: string;
  type: string;
  size: number;
}

export type SessionLine =
  | Tagged
  | { t: 'post'; r: string }
  | { t: 'session'; id: string }
  | { t: 'title'; title: string }
  | TagsLine
  | ({ t: 'share'; r: string; n: number } & SharedFile)
  | Revision
  | { t: 'workers'; workers: LiveWorker[] }
  | CallLine
  | AskLine
  | UsageLine
  | FileLine
  | SentFileLine
  | { t: 'shells'; count: number }
  | { t: 'idle' };

export function singleReply(write: (value: unknown) => void, end: () => void): (line: SessionLine) => void {
  return (line) => {
    if (!('r' in line)) {
      if (line.t === 'session') write(line);
      return;
    }
    if (line.r !== '' || line.t === 'post') return;
    write(Object.fromEntries(Object.entries(line).filter(([key]) => key !== 'r')));
    if (line.t === 'done') end();
  };
}

interface ShareTarget {
  id: string;
  parts: { reserve(): number | null };
}

export function shareIn(reply: ShareTarget, file: SharedFile, out: (line: SessionLine) => void): void {
  const n = reply.parts.reserve();
  if (n !== null) out({ t: 'share', r: reply.id, n, ...file });
}
