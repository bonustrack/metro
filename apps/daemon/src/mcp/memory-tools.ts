import type { ToolResult } from '@metro-labs/core/stations/types';
import type { WriterKind } from '../agent-memory/api.js';
import { MEMORY_DELETE, MEMORY_EDIT, MEMORY_MOVE, MEMORY_WRITE, NOT_MOVED_YET } from '../agent-memory/changes.js';
import { agentMemory } from '../agent-memory/agent-memory.js';
import { errResult, ok } from './ctx.js';
import type { ToolDef } from './tool-def.js';

const PATH = { type: 'string', description: 'The note, relative to your memory folder, like knowledge/facts/topic.md or MEMORY.md.' };

export const MEMORY_TOOL_DEFS: ToolDef[] = [
  {
    name: MEMORY_WRITE,
    description: 'Write the whole text of a note in your memory, which Metro keeps. A new path makes a new note. A note that exists gets this text as its new version: read it first, and use memory_edit to change part of it. Metro refuses when the note changed after your copy was last updated. Read notes from your memory copy with Read, Grep and Glob.',
    inputSchema: { type: 'object', properties: { path: PATH, text: { type: 'string', description: 'The whole Markdown text of the note.' } }, required: ['path', 'text'], additionalProperties: false },
    group: 'write',
  },
  {
    name: MEMORY_EDIT,
    description: 'Replace text in a note of your memory. old must be in the current text exactly once, unless all is true; copy it exactly from the note. A change someone made meanwhile is kept.',
    inputSchema: {
      type: 'object',
      properties: { path: PATH, old: { type: 'string', description: 'The exact text to replace.' }, new: { type: 'string', description: 'The text to put in its place.' }, all: { type: 'boolean', description: 'Replace every occurrence of old.' } },
      required: ['path', 'old', 'new'],
      additionalProperties: false,
    },
    group: 'write',
  },
  {
    name: MEMORY_DELETE,
    description: 'Delete a note from your memory. Metro keeps its versions, so an admin can bring it back on metro.box.',
    inputSchema: { type: 'object', properties: { path: PATH }, required: ['path'], additionalProperties: false },
    group: 'write',
    destructive: true,
  },
  {
    name: MEMORY_MOVE,
    description: 'Move or rename a note in your memory. The note keeps its versions.',
    inputSchema: { type: 'object', properties: { path: PATH, to: { ...PATH, description: 'The new path of the note.' } }, required: ['path', 'to'], additionalProperties: false },
    group: 'write',
  },
];

export const MEMORY_TOOLS: ReadonlySet<string> = new Set(MEMORY_TOOL_DEFS.map((def) => def.name));

export const memoryToolsListed = (): boolean => agentMemory()?.moved() === true;

export async function callMemoryTool(name: string, args: Record<string, unknown>, kind: WriterKind): Promise<ToolResult> {
  const memory = agentMemory();
  if (memory === null) return errResult(NOT_MOVED_YET);
  const changed = await memory.change(name, args, kind);
  return changed.error ? errResult(changed.text) : ok(changed.text);
}
