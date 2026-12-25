import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { answersTo, QUESTION_TOOL, questionsOf, type ChatAnswers } from '@metro-labs/core/chat-question';
import type { Reply } from './chat-reply.js';

const APPROVAL_WAIT_MS = 30 * 60_000;

export const DENIED = 'The person in this chat did not approve this.';
export const unanswered = (tool: string): string => `Metro denied ${tool} for a worker of this chat: nobody answered in 30 minutes.`;
const SKIPPED = 'The person did not answer this question. Go on without an answer, or ask them in plain text.';
const WORKER_QUESTION = 'Only the main thread of a chat asks the person a question. Say what you need to know in your result instead.';
const BAD_QUESTION = 'Metro could not show this question. Ask 1 to 4 questions with different texts, each with 2 to 4 options with different labels, and keep every text short.';

export interface Answered {
  decision: 'allow' | 'deny' | 'timeout';
  answers: ChatAnswers | null;
}

const NO: Answered = { decision: 'deny', answers: null };

interface Waiting {
  resolve: (answered: Answered) => void;
  reply: Reply;
}

export function questionRefusal(tool: string, input: Record<string, unknown>, agent: string | undefined): string | null {
  if (tool !== QUESTION_TOOL) return null;
  if (agent !== undefined) return WORKER_QUESTION;
  return questionsOf(input.questions) === null ? BAD_QUESTION : null;
}

function settled(tool: string, input: Record<string, unknown>, answered: Answered): Answered {
  if (tool !== QUESTION_TOOL) return { decision: answered.decision, answers: null };
  const answers = answered.decision === 'allow' ? answersTo(questionsOf(input.questions), answered.answers) : null;
  return answers === null ? { decision: answered.decision === 'timeout' ? 'timeout' : 'deny', answers: null } : { decision: 'allow', answers };
}

export function askResult(tool: string, input: Record<string, unknown>, answered: Answered, aborted: boolean): PermissionResult {
  if (answered.decision !== 'allow' || aborted) return { behavior: 'deny', message: tool === QUESTION_TOOL ? SKIPPED : DENIED };
  return { behavior: 'allow', updatedInput: answered.answers === null ? input : { ...input, answers: answered.answers } };
}

export class ChatAsks {
  private readonly waiting = new Map<string, Waiting>();

  get size(): number {
    return this.waiting.size;
  }

  async wait(id: string, tool: string, input: Record<string, unknown>, reply: Reply, signal: AbortSignal): Promise<Answered> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answered = await new Promise<Answered>((resolve) => {
      this.waiting.set(id, { resolve, reply });
      signal.addEventListener('abort', () => { resolve(NO); }, { once: true });
      timer = setTimeout(() => { resolve({ decision: 'timeout', answers: null }); }, APPROVAL_WAIT_MS);
    }).finally(() => {
      this.waiting.delete(id);
      clearTimeout(timer);
    });
    return settled(tool, input, answered);
  }

  answer(id: string, allow: boolean, answers: ChatAnswers | null): void {
    this.waiting.get(id)?.resolve({ decision: allow ? 'allow' : 'deny', answers });
  }

  deny(reply?: Reply): void {
    for (const waiting of this.waiting.values()) if (reply === undefined || waiting.reply === reply) waiting.resolve(NO);
  }
}
