import { isRecord } from '@metro-labs/core/is-record';

const LINE = /You are powered by the model[^\n]*/g;

const renamed = (text: string, from: string, to: string): string => text.replace(LINE, (line) => line.split(from).join(to));

function renamedBlock(block: unknown, from: string, to: string): unknown {
  if (!isRecord(block) || typeof block.text !== 'string') return block;
  const text = renamed(block.text, from, to);
  return text === block.text ? block : { ...block, text };
}

export function namedFor(sent: Record<string, unknown>, from: string, to: string): Record<string, unknown> {
  const { system } = sent;
  if (from === '' || from === to) return sent;
  if (typeof system === 'string') {
    const text = renamed(system, from, to);
    return text === system ? sent : { ...sent, system: text };
  }
  if (!Array.isArray(system)) return sent;
  const blocks = system.map((block: unknown) => renamedBlock(block, from, to));
  return blocks.every((block, at) => block === system[at]) ? sent : { ...sent, system: blocks };
}

type Body = Record<string, unknown>;

export function namedAsk<T extends { sent: Body; body: Body }>(asked: T, from: string, to: string, shape: (sent: Body) => Body): T {
  const sent = namedFor(asked.sent, from, to);
  return sent === asked.sent ? asked : { ...asked, sent, body: shape(sent) };
}
