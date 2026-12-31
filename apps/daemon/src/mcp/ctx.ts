import type { ToolResult } from '@metro-labs/core/tool';

export const ok = (text: string): ToolResult => ({
  content: [{ type: 'text', text }],
});
export const errResult = (text: string): ToolResult => ({
  content: [{ type: 'text', text }],
  isError: true,
});
