import { bounded, elementRef } from './browser.js';
import { isRecord } from './is-record.js';

export { PHONE_BROWSER_TOOL } from './browser.js';
export const PHONE_BROWSER_PATH = '/api/chat/phone-browser';
export const PHONE_KEYS = ['Enter', 'Escape', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;
export const PHONE_DIRECTIONS = ['up', 'down', 'left', 'right'] as const;
export const PHONE_STEPS_MAX = 8;
export const PHONE_TEXT_MAX = 48_000;
export const PHONE_IMAGE_MAX = 1_500_000;
export const PHONE_COMMAND_MAX = 200_000;
export const PHONE_CLOSE = { stopped: 4000, replaced: 4001, access: 4003 } as const;

export type PhoneTarget = { ref: string } | { shot: string; x: number; y: number };
export type PhoneStep =
  | { action: 'open'; url: string; newTab?: boolean }
  | { action: 'tabs' }
  | { action: 'read' }
  | { action: 'back' }
  | { action: 'forward' }
  | { action: 'switch'; tab: string }
  | { action: 'close'; tab?: string }
  | { action: 'snapshot'; interactive?: boolean; ref?: string }
  | { action: 'find'; text: string }
  | { action: 'screenshot'; marks?: boolean }
  | { action: 'zoom'; shot: string; x: number; y: number; width: number; height: number }
  | ({ action: 'click' } & PhoneTarget)
  | ({ action: 'press' } & PhoneTarget)
  | { action: 'drag'; shot: string; x: number; y: number; toX: number; toY: number }
  | { action: 'type'; ref: string; text: string; clear?: boolean }
  | { action: 'set'; ref: string; value: string }
  | { action: 'key'; key: typeof PHONE_KEYS[number] }
  | { action: 'scroll'; direction: typeof PHONE_DIRECTIONS[number]; pixels?: number }
  | { action: 'scroll'; ref: string }
  | { action: 'wait'; ms: number }
  | { action: 'wait'; text: string };
export type PhoneCommand = PhoneStep | { action: 'batch'; steps: PhoneStep[] };

const text = (max: number) => (raw: unknown): boolean => typeof raw === 'string' && raw.length <= max;
const point = (raw: unknown): boolean => typeof raw === 'number' && raw >= 0 && raw <= 5000;
const flag = (raw: unknown): boolean => typeof raw === 'boolean';
const FIELDS: Record<string, (raw: unknown) => boolean> = {
  url: (raw) => typeof raw === 'string' && raw.length <= 4096 && /^https?:\/\//i.test(raw),
  tab: elementRef, ref: elementRef, shot: elementRef, x: point, y: point, toX: point, toY: point, width: point, height: point,
  text: text(4000), value: text(4000), clear: flag, marks: flag, interactive: flag, newTab: flag,
  key: (raw) => PHONE_KEYS.some((one) => one === raw),
  direction: (raw) => PHONE_DIRECTIONS.some((one) => one === raw),
  pixels: (raw) => bounded(raw, 4000) && raw > 0,
  ms: (raw) => bounded(raw, 5000) && raw > 0,
};

const SHAPES = {
  open: ['url newTab?'], tabs: [''], switch: ['tab'], close: ['tab?'],
  snapshot: ['interactive? ref?'], read: [''], find: ['text'], screenshot: ['marks?'], zoom: ['shot x y width height'],
  click: ['ref', 'shot x y'], press: ['ref', 'shot x y'], drag: ['shot x y toX toY'],
  type: ['ref text clear?'], set: ['ref value'], key: ['key'], scroll: ['direction pixels?', 'ref'],
  back: [''], forward: [''], wait: ['ms', 'text'],
} satisfies Record<PhoneStep['action'], string[]>;
export const PHONE_ACTIONS = [...Object.keys(SHAPES), 'batch'];

const shapesOf = (action: unknown): string[] | undefined => Object.entries(SHAPES).find(([name]) => name === action)?.[1];

function fits(value: Record<string, unknown>, shape: string): boolean {
  const fields = shape.split(' ').filter(Boolean);
  const named = Object.keys(value).filter((key) => key !== 'action');
  return named.every((key) => fields.includes(key) || fields.includes(`${key}?`))
    && fields.every((field) => (field.endsWith('?') && value[field.slice(0, -1)] === undefined) || FIELDS[field.replace('?', '')]?.(value[field.replace('?', '')]) === true);
}

const isStep = (value: unknown): value is PhoneStep => isRecord(value) && shapesOf(value.action)?.some((shape) => fits(value, shape)) === true;

export function phoneCommand(value: unknown): PhoneCommand | null {
  if (isStep(value)) return value;
  if (!isRecord(value) || value.action !== 'batch' || Object.keys(value).length !== 2 || !Array.isArray(value.steps)) return null;
  const steps: unknown[] = value.steps;
  return steps.length > 0 && steps.length <= PHONE_STEPS_MAX && steps.every(isStep) ? { action: 'batch', steps } : null;
}

const usage = (action: string): string | null => shapesOf(action)?.map((shape) => shape.replaceAll(' ', ', ') || 'no other field').join('; or ') ?? null;

export function phoneMistake(value: unknown): string {
  const steps: unknown[] = isRecord(value) && Array.isArray(value.steps) ? value.steps : [value];
  if (steps.length > PHONE_STEPS_MAX) return `A batch takes ${String(PHONE_STEPS_MAX)} steps at most.`;
  const wrong = steps.find((step) => !isStep(step));
  const action = isRecord(wrong) && typeof wrong.action === 'string' ? wrong.action : '';
  const fields = usage(action);
  return fields === null ? `Use one of these actions: ${PHONE_ACTIONS.join(', ')}.` : `${action} takes: ${fields}. A field ending in ? is optional. Use no other field.`;
}

export type PhoneAnswer = { id: number; busy: true } | { id: number; ok: boolean; text: string; image?: string };

const isImage = (raw: unknown): raw is string => typeof raw === 'string' && raw.length <= Math.ceil(PHONE_IMAGE_MAX / 3) * 4;

export function phoneAnswer(value: unknown): PhoneAnswer | null {
  if (!isRecord(value) || typeof value.id !== 'number') return null;
  const { id, busy, ok, text: said, image } = value;
  if (busy === true) return { id, busy };
  if (typeof ok !== 'boolean' || typeof said !== 'string' || said.length > PHONE_TEXT_MAX) return null;
  if (image === undefined) return { id, ok, text: said };
  return ok && isImage(image) ? { id, ok, text: said, image } : null;
}
