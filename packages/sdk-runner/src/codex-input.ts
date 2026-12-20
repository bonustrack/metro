import type { UserContent } from './chat-files.js';

export type CodexInput = { type: 'text'; text: string; text_elements: never[] } | { type: 'image'; url: string };

const textInput = (text: string): CodexInput => ({ type: 'text', text, text_elements: [] });

export function codexInput(content: UserContent): CodexInput[] {
  if (typeof content === 'string') return [textInput(content)];
  return content.map((block) => (block.type === 'text' ? textInput(block.text) : { type: 'image', url: `data:${block.source.media_type};base64,${block.source.data}` }));
}
