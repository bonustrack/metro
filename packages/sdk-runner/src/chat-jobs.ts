import { randomUUID } from 'node:crypto';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { JobEnd } from '@metro-labs/core/chat-job';
import type { TurnInput } from './chat-input.js';

const seconds = (ms: number): string => `${String(Math.round(ms / 1000))} s`;

function howItEnded(job: JobEnd): string {
  if (job.failed !== undefined) return `could not start as the agent (${job.failed})`;
  if (job.status !== null) return `ended with exit code ${String(job.status)} after ${seconds(job.ms)}`;
  return `was ended by signal ${job.signal ?? 'unknown'} after ${seconds(job.ms)}`;
}

export const jobNotice = (job: JobEnd): string =>
  `Metro: the background job ${job.id} you started with bash ${howItEnded(job)}. Read what it printed with bash_output (job_id "${job.id}") and go on with the work it was for.`;

const noticeMessage = (text: string): SDKUserMessage => ({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, uuid: randomUUID() });

export class JobNotices {
  private readonly queue: string[] = [];

  add(job: JobEnd): void {
    this.queue.push(jobNotice(job));
  }

  pushNext(input: TurnInput | null): boolean {
    const notice = this.queue.shift();
    if (notice === undefined || input === null) return false;
    input.push(noticeMessage(notice));
    return true;
  }
}
