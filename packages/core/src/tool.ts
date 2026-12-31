export interface ToolResult {
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

export type ToolGroup = 'read' | 'write';
