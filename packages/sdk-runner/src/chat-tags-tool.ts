import { tool } from '@anthropic-ai/claude-agent-sdk';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { CHAT_LABELS_MAX, CHAT_PRIORITIES, CHAT_TAG_MAX, chatTagOptionsOf, chatTagsChangeOf, chatTagsOf, type ChatTagsChange } from '@metro-labs/core/chat-tags';
import { isRecord } from '@metro-labs/core/is-record';

const PRIORITIES = CHAT_PRIORITIES.join(', ');
const DESCRIPTION = `Read or change the status, the priority and the labels of this metro.box chat, and read its project. Everyone in the chat sees them in its sidebar, and a line in the chat says what you changed. Call it with no field to read them. The answer lists what the chat has now and the names the organization already uses: use one of those names when it fits, and make a new one only when none does. A name is one line of ${String(CHAT_TAG_MAX)} characters at most, and a chat has ${String(CHAT_LABELS_MAX)} labels at most. The priority is not a name: it is one of ${PRIORITIES}. You cannot change the project or the members of a chat: a person does that on metro.box.`;

const WAIT_MS = 40_000;
const NO_ANSWER = 'metro.box did not answer in time, so nothing is known to have changed.';
const INVALID = `status is a name of ${String(CHAT_TAG_MAX)} characters at most or null, priority is ${PRIORITIES} or null, and labels a list of ${String(CHAT_LABELS_MAX)} names at most.`;
const NO_PROJECT = 'You cannot change the project of a chat. A person sets it on metro.box.';

export interface TagsLine {
  t: 'tags';
  id: string;
  change: ChatTagsChange;
}

export type AskTags = (change: ChatTagsChange) => Promise<unknown>;

export class TagAsks {
  private readonly waiting = new Map<string, (answer: unknown) => void>();
  private asked = 0;

  constructor(private readonly send: (line: TagsLine) => void, private readonly waitMs = WAIT_MS) {}

  readonly ask: AskTags = (change) =>
    new Promise((resolve) => {
      this.asked += 1;
      const id = `t${String(this.asked)}`;
      const settle = (answer: unknown): void => {
        clearTimeout(timer);
        this.waiting.delete(id);
        resolve(answer);
      };
      const timer = setTimeout(() => { settle({ error: NO_ANSWER }); }, this.waitMs);
      this.waiting.set(id, settle);
      this.send({ t: 'tags', id, change });
    });

  answer(id: string, value: unknown): void {
    this.waiting.get(id)?.(value);
  }

  when(live: boolean): AskTags | null {
    return live ? this.ask : null;
  }
}

const said = (text: string, isError = false): CallToolResult => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });

const named = (names: readonly string[]): string => (names.length === 0 ? 'none' : names.map((name) => JSON.stringify(name)).join(', '));

function answerText(answer: Record<string, unknown>, changing: boolean): string {
  const tags = chatTagsOf(answer.tags);
  const options = chatTagOptionsOf(answer.options);
  const head = changing ? [answer.changed === true ? 'Changed.' : 'Nothing changed: the chat already had these.'] : [];
  return [
    ...head,
    'This chat now has:',
    `Project: ${named(tags.project === null ? [] : [tags.project])}`,
    `Status: ${named(tags.status === null ? [] : [tags.status])}`,
    `Priority: ${named(tags.priority === null ? [] : [tags.priority])}`,
    `Labels: ${named(tags.labels)}`,
    'Names the organization already uses:',
    `Statuses: ${named(options.statuses)}`,
    `Labels: ${named(options.labels)}`,
  ].join('\n');
}

export async function tagsAnswer(args: unknown, ask: AskTags): Promise<CallToolResult> {
  if (isRecord(args) && args.project !== undefined) return said(NO_PROJECT, true);
  const change = chatTagsChangeOf(args);
  if (change === null) return said(INVALID, true);
  const answer = await ask(change);
  if (!isRecord(answer) || !isRecord(answer.tags)) return said(isRecord(answer) && typeof answer.error === 'string' ? answer.error : NO_ANSWER, true);
  return said(answerText(answer, Object.keys(change).length > 0));
}

const NAME = `A name of ${String(CHAT_TAG_MAX)} characters at most. null removes it.`;

export const chatTagsTool = (ask: AskTags) =>
  tool(
    'chat_tags',
    DESCRIPTION,
    {
      status: z.string().nullable().optional().describe(`The status of this chat, for example where the work stands. ${NAME}`),
      priority: z.enum(CHAT_PRIORITIES).nullable().optional().describe('How urgent this chat is. null removes it.'),
      labels: z.array(z.string()).optional().describe('The full list of labels this chat should have. It replaces the labels the chat has now, so include the ones to keep; an empty list removes them all.'),
    },
    (args) => tagsAnswer(args, ask).catch(() => said(NO_ANSWER, true)),
    { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
  );
