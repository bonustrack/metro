import type { Capture, CaptureAsk, Shots } from './shots.js';
import type { SiteChoice, Sites } from './sites.js';
import type { Tab } from './tab.js';

export type Prompt = { kind: 'site'; host: string } | { kind: 'confirm'; host: string; what: string };

export interface PhoneCursor {
  kind: 'move' | 'click';
  x: number;
  y: number;
}

export interface PhoneIo {
  inject: (tab: string, code: string) => void;
  go: (tab: string, how: 'back' | 'forward') => void;
  capture: (tab: string, ask: CaptureAsk) => Promise<Capture | null>;
  arrive: () => Promise<void>;
  touch: (tab: string, path: { x: number; y: number }[], holdMs: number) => Promise<boolean>;
}

export interface DrivenPhone {
  readonly io: PhoneIo;
  readonly sites: Sites;
  readonly shots: Shots;
  readonly tabs: readonly Tab[];
  readonly active: Tab | null;
  say: (step: string) => void;
  acts: () => void;
  point: (cursor: PhoneCursor) => Promise<void>;
  ask: (prompt: Prompt) => Promise<SiteChoice>;
  add: () => Tab;
  switchTo: (id: string) => Tab | null;
  close: (id: string) => boolean;
}
