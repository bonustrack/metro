import type { ChatModel } from '@metro-labs/core/chat';
import type { ModelSettings } from '@metro-labs/client/api/model';
import type { RouteChain, RouteStep } from '@metro-labs/client/api/model-route';
import { zdrOn } from '@metro-labs/client/api/providers';
import type { ChoiceScope } from './chat-choice.js';

export const ZDR_NOTE = 'Zero data retention: the provider keeps no copy of prompts or answers.';

export const ZDR_SHORT = 'Keeps no copy of prompts or answers.';

export const noMatchLine = (zdrOnly: boolean): string => (zdrOnly ? 'No ZDR model matches your search.' : 'No model matches your search.');

type ZdrGap = 'none' | 'backups' | 'workers' | 'both';

export type ZdrCover = { on: false } | { on: true; gap: ZdrGap };

const OFF: ZdrCover = { on: false };

const stepsOf = (chain: RouteChain): RouteStep[] => [chain.primary, ...chain.fallbacks];

function gapOf(backups: boolean, workers: boolean): ZdrGap {
  if (backups && workers) return 'none';
  if (!backups && !workers) return 'both';
  return backups ? 'workers' : 'backups';
}

export function zdrCover(settings: ModelSettings | undefined, pick: ChatModel | null): ZdrCover {
  const route = settings?.route ?? null;
  if (settings === undefined || route === null) return OFF;
  const covered = (connection: string): boolean => settings.connections.some((c) => c.id === connection && zdrOn(c));
  const lead = pick ?? route.primary;
  if (!covered(lead.connection)) return OFF;
  const backups = pick === null ? route.fallbacks : stepsOf(route);
  const followed = pick === null ? stepsOf(route) : [lead];
  const workers = settings.helpers === null ? followed : stepsOf(settings.helpers.route);
  return { on: true, gap: gapOf(backups.every((step) => covered(step.connection)), workers.every((step) => covered(step.connection))) };
}

const CAVEATS: Record<ZdrGap, string | null> = {
  none: null,
  backups: 'It does not cover the backup models.',
  workers: 'It does not cover the workers.',
  both: 'It does not cover the backup models or the workers.',
};

export const zdrCaveat = (cover: ZdrCover): string | null => (cover.on ? CAVEATS[cover.gap] : null);

export const zdrStatus = (scope: ChoiceScope): string => `Zero data retention (ZDR) is on for ${scope === 'chat' ? "this chat's" : "the new chat's"} model.`;

export function zdrTip(cover: ZdrCover): string {
  const caveat = zdrCaveat(cover);
  return caveat === null ? ZDR_NOTE : `${ZDR_NOTE} ${caveat}`;
}

export function zdrLine(scope: ChoiceScope, cover: ZdrCover): string | null {
  const caveat = zdrCaveat(cover);
  return caveat === null ? null : `${zdrStatus(scope)} ${caveat}`;
}
