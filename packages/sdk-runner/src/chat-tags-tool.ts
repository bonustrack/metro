import { tool } from '@anthropic-ai/claude-agent-sdk';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { CHAT_PRIORITIES, type ChatTagsChange } from '@metro-labs/core/chat-tags';
import { CHAT_TAGS_DESCRIPTION, CHAT_TAGS_TOOL, NULL_REMOVES, TAGS_LABELS_TEXT, TAGS_NO_ANSWER, TAGS_PRIORITY_TEXT, TAGS_STATUS_TEXT, tagsAnswer, type AskTags, type ToolAnswer } from '@metro-labs/core/chat-tools';

export type { AskTags } from '@metro-labs/core/chat-tools';

const WAIT_MS = 40_000;

export interface TagsLine {
  t: 'tags';
  id: string;
  change: ChatTagsChange;
}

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
      const timer = setTimeout(() => { settle({ error: TAGS_NO_ANSWER }); }, this.waitMs);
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

export const resultOf = ({ text, isError }: ToolAnswer): CallToolResult => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });

export const chatTagsTool = (ask: AskTags) =>
  tool(
    CHAT_TAGS_TOOL,
    CHAT_TAGS_DESCRIPTION,
    {
      status: z.string().nullable().optional().describe(`${TAGS_STATUS_TEXT} ${NULL_REMOVES}`),
      priority: z.enum(CHAT_PRIORITIES).nullable().optional().describe(`${TAGS_PRIORITY_TEXT} ${NULL_REMOVES}`),
      labels: z.array(z.string()).optional().describe(TAGS_LABELS_TEXT),
    },
    (args) => tagsAnswer(args, ask).then(resultOf, () => resultOf({ text: TAGS_NO_ANSWER, isError: true })),
    { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
  );
