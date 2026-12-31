import { activeAccount, type Account } from '@metro-labs/client/auth/account';
import { looksLikeHost } from '@metro-labs/client/auth/daemon';
import { splitOrganization } from '@metro-labs/client/auth/org-route';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { isRecord } from '@metro-labs/client/read';
import { routeHash, routeSelection } from '@metro-labs/client/route';
import type { Selection } from '@metro-labs/client/selection';
import { agentTabOf, isDeepPage } from './agent-tabs.js';
import { isFocusPage } from './focus-pages.js';
import { phoneBackOf } from './shell-sections.js';
import { workerBack } from './swipe-back.js';

const KEY = 'metro.last-screen';
const START = '#/';

const NOT_KEPT = new Set<Selection['kind']>(['none', 'chat-home', 'launch', 'terminal', 'shared-chat', 'terms-of-use', 'privacy-policy', 'delete-account', 'org-memory-note-new', 'org-routine-new']);

let reopened: string | null = null;

const keeps = (selection: Selection): boolean => !NOT_KEPT.has(selection.kind) && !isFocusPage(selection) && !('project' in selection && looksLikeHost(selection.project));

const pathIn = (selection: Selection): string => splitOrganization(routeHash(selection.kind === 'chat' ? { ...selection, message: undefined } : selection)).rest;

export function keepLastScreen(selection: Selection): void {
  const account = activeAccount();
  const kept = account === null || account.organization === null || !keeps(selection) ? null : { user: account.user.id, organization: account.organization, path: pathIn(selection) };
  writeItem(KEY, kept === null ? null : JSON.stringify(kept));
}

export function forgetLastScreen(): void {
  writeItem(KEY, null);
}

function keptPath({ user, organization }: Account): string | null {
  const kept: unknown = JSON.parse(readItem(KEY) ?? 'null');
  if (!isRecord(kept) || kept.user !== user.id || kept.organization !== organization) return null;
  return typeof kept.path === 'string' && kept.path.startsWith(START) ? kept.path.slice(START.length) : null;
}

function keptScreen(): Selection | null {
  const account = activeAccount();
  if (account === null || account.organization === null) return null;
  try {
    const path = keptPath(account);
    const selection = path === null ? null : routeSelection(`${START}${account.organization}/${path}`);
    return selection !== null && keeps(selection) ? selection : null;
  } catch {
    return null;
  }
}

function parentOf(selection: Selection): Selection | null {
  if (selection.kind === 'chat') return selection.worker === undefined ? null : workerBack(selection.id, selection.worker);
  if (selection.kind === 'org-skill-revision') return { kind: 'org-skill', id: selection.id };
  if (selection.kind === 'org-memory-store') return selection.file === null ? { kind: 'org-memory' } : { ...selection, file: null };
  if (selection.kind === 'org-connector' && selection.agent !== undefined) return { kind: 'org-connector', id: selection.id, tab: 'agents' };
  if ('project' in selection && isDeepPage(selection)) return agentTabOf(selection.kind).target(selection.project);
  return phoneBackOf(selection);
}

function withParents(selection: Selection): Selection[] {
  const parent = parentOf(selection);
  return parent === null || parent.kind === 'chat-home' ? [selection] : [...withParents(parent), selection];
}

export function takeLaunchScreens(hash: string): Selection[] {
  const screen = hash === START ? keptScreen() : null;
  forgetLastScreen();
  reopened = screen === null ? null : pathIn(screen);
  return screen === null ? [] : withParents(screen);
}

export function leavesReopened(selection: Selection): boolean {
  if (reopened === null || reopened !== pathIn(selection)) return false;
  reopened = null;
  return true;
}
