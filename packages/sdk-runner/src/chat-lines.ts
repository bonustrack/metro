import type { AskLine, CallLine } from './chat-askers.js';
import type { Revision, Tagged } from './chat-reply.js';
import type { LiveWorker } from './chat-work.js';
import type { TagsLine } from './chat-tags-tool.js';
import type { SharedFile } from './share-file.js';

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
