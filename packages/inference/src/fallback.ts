import { log } from '@metro-labs/core/log';
import type { HeldRoute, HoldKind } from './attempts.js';
import { MODEL_SCOPE, PER_MINUTE, usageOf, windowReadAt, type UsageWindow } from './usage.js';
import { bareModel, connectionOf, isSmallModel, notReady, primaryRoute, routeLabel, type Connection, type Fallback, type ModelSetup, type Route } from './model-config.js';

export const USAGE_LIMIT = 0.95;
const COOLDOWN_MS = 60_000;
const LIMIT_REST_MS = 15 * 60_000;
const REST_MAX_MS = 7 * 24 * 60 * 60_000;
const UNDATED_MS = 60 * 60_000;
const OVER_LIMIT = 'over its limit';
const SCOPED = 'Weekly, ';
const MS_PER_SECOND = 1000;
const LIMIT_STATUSES: ReadonlySet<number> = new Set([402, 429]);
const SIGNED_OUT = 401;

export interface Hold {
  reason: string;
  until: string | null;
}

interface Holding extends Hold {
  kind: HoldKind;
}

interface Cooling {
  until: number;
  reason: string;
  kind: HoldKind;
  mark: number;
}

export interface Walk {
  routes: Route[];
  held: HeldRoute[];
}

export type Lane = 'main' | 'helpers';

const cooling = new Map<string, Cooling>();
const lastChoice = new Map<string, string>();
let marks = 0;

const keyOf = (route: Route): string => `${route.connection.id}\n${route.model}`;

export function forgetFallbackState(): void {
  cooling.clear();
  lastChoice.clear();
}

function scopeOf(label: string): string | null {
  if (!label.startsWith(SCOPED) || label === 'Weekly, all models') return null;
  return (label.slice(SCOPED.length).trim().split(/\s+/)[0] ?? '').toLowerCase();
}

function lapsed(window: UsageWindow, readAt: number, now: number): boolean {
  if (window.resetAt !== null) return Date.parse(window.resetAt) <= now;
  return !(now - readAt <= UNDATED_MS);
}

function applies(window: UsageWindow, route: Route, now: number): boolean {
  if (window.used === null || window.label === PER_MINUTE) return false;
  if (lapsed(window, windowReadAt(route.connection.id, window.label), now)) return false;
  if (window.label.startsWith(MODEL_SCOPE)) return window.label.slice(MODEL_SCOPE.length) === route.model;
  const scope = scopeOf(window.label);
  return scope === null || route.model.toLowerCase().split(/[^a-z0-9]+/).includes(scope);
}

function windowsFor(route: Route, now = Date.now()): UsageWindow[] {
  return (usageOf(route.connection.id)?.windows ?? []).filter((w) => applies(w, route, now));
}

const percent = (used: number): string => `${String(Math.round(used * 100))}%`;

function holdingOf(route: Route, now: number): Holding | null {
  const cool = cooling.get(keyOf(route));
  if (cool !== undefined && cool.until > now) return { reason: cool.reason, until: new Date(cool.until).toISOString(), kind: cool.kind };
  const over = windowsFor(route, now).find((w) => (w.used ?? 0) > USAGE_LIMIT);
  return over === undefined ? null : { reason: `${over.label} ${percent(over.used ?? 0)}`, until: over.resetAt, kind: 'limit' };
}

export function holdOf(route: Route, now = Date.now()): Hold | null {
  const held = holdingOf(route, now);
  return held === null ? null : { reason: held.reason, until: held.until };
}

export function fallbackModel(requested: string, conn: Connection, model: string): string {
  const bare = bareModel(requested);
  return conn.provider === 'anthropic' && isSmallModel(bare) ? bare : model;
}

function fallbackRoute(setup: ModelSetup, fallback: Fallback, requested: string): Route | null {
  const conn = connectionOf(setup, fallback.connection);
  if (conn === null || notReady({ connection: conn, model: fallback.model }) !== null) return null;
  return { connection: conn, model: fallbackModel(requested, conn, fallback.model) };
}

const unique = (routes: Route[]): Route[] => routes.filter((route, at) => routes.findIndex((other) => keyOf(other) === keyOf(route)) === at);

export const chainOf = (primary: Route, setup: ModelSetup, requested: string): Route[] =>
  unique([primary, ...setup.fallbacks.flatMap((f) => fallbackRoute(setup, f, requested) ?? [])]);

function untilMs(until: string | null): number | null {
  if (until === null) return null;
  const at = Date.parse(until);
  return Number.isFinite(at) ? at : null;
}

const heldRoute = (route: Route, hold: Holding): HeldRoute => ({ connection: route.connection.id, model: route.model, until: untilMs(hold.until), kind: hold.kind });

export function walkOf(chain: Route[], now = Date.now()): Walk {
  const looked = chain.map((route) => ({ route, hold: holdingOf(route, now) }));
  const open = looked.flatMap(({ route, hold }) => (hold === null ? [route] : []));
  const routes = open.length > 0 ? open : chain.slice(0, 1);
  return { routes, held: looked.flatMap(({ route, hold }) => (hold === null || routes.includes(route) ? [] : [heldRoute(route, hold)])) };
}

export const routesToTry = (chain: Route[], now = Date.now()): Route[] => walkOf(chain, now).routes;

function secondsHeader(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function coolUntil(headers: Headers, now: number): number {
  const after = secondsHeader(headers, 'retry-after');
  if (after !== null) return now + after * MS_PER_SECOND;
  const reset = secondsHeader(headers, 'anthropic-ratelimit-unified-reset');
  if (reset !== null && reset * MS_PER_SECOND > now) return reset * MS_PER_SECOND;
  return now + COOLDOWN_MS;
}

function kindOf(status: number): HoldKind {
  if (status === SIGNED_OUT) return 'sign-in';
  return LIMIT_STATUSES.has(status) ? 'limit' : 'error';
}

function rest(route: Route, until: number, reason: string, kind: HoldKind): Cooling {
  const key = keyOf(route);
  const held = cooling.get(key);
  if (held !== undefined && held.until >= until) return held;
  marks += 1;
  const fresh = { until, reason, kind, mark: marks };
  cooling.set(key, fresh);
  return fresh;
}

const iso = (ms: number): string => new Date(ms).toISOString();

export function noteRefused(route: Route, status: number, headers: Headers, next: Route | undefined, now = Date.now()): void {
  const signedOut = status === SIGNED_OUT;
  const held = rest(route, coolUntil(headers, now), signedOut ? 'token refused, sign in again' : `answered ${String(status)}`, kindOf(status));
  const why = signedOut ? 'gateway: Anthropic refused the Claude subscription, so the request goes to the next fallback model' : 'gateway: the model hit its limit, so the request goes to the next fallback model';
  log.warn({ from: routeLabel(route), to: next === undefined ? null : routeLabel(next), status, until: iso(held.until) }, why);
}

export function notePickRefused(route: Route, status: number, headers: Headers, now = Date.now()): void {
  const held = rest(route, coolUntil(headers, now), `answered ${String(status)}`, kindOf(status));
  log.warn({ model: routeLabel(route), connection: route.connection.label, status, until: iso(held.until) }, 'gateway: the model picked for a chat or asked by a worker could not answer, so it gets an error and no other model answers');
}

export function noteOverLimit(route: Route, resetAt: number | null, now = Date.now()): void {
  const until = resetAt !== null && resetAt > now ? Math.min(resetAt, now + REST_MAX_MS) : now + LIMIT_REST_MS;
  const before = cooling.get(keyOf(route));
  if (rest(route, until, OVER_LIMIT, 'limit') === before) return;
  log.info({ connection: route.connection.label, model: route.model, until: iso(until), resetNamed: resetAt !== null }, 'gateway: the model is over its plan limit, so it rests until its reset');
}

export const holdMark = (): number => marks;

export function noteAnswered(route: Route, status: number, mark: number): void {
  const key = keyOf(route);
  const held = cooling.get(key);
  if (held === undefined || held.mark > mark || status < 200 || status >= 300) return;
  cooling.delete(key);
}

export function noteChoice(primary: Route, chosen: Route, lane: Lane, now = Date.now(), scope = ''): void {
  const key = keyOf(chosen);
  const at = `${scope}\n${lane}`;
  const last = lastChoice.get(at);
  if (key === last) return;
  lastChoice.set(at, key);
  if (key === keyOf(primary)) {
    if (last !== undefined) log.info({ lane, model: routeLabel(chosen), connection: chosen.connection.label }, 'gateway: back on the first model of the fallback list');
    return;
  }
  const hold = holdOf(primary, now);
  log.info(
    { lane, from: routeLabel(primary), to: routeLabel(chosen), connection: chosen.connection.label, reason: hold?.reason ?? null, until: hold?.until ?? null },
    'gateway: the first model is over its limit, so requests go to a fallback model',
  );
}

export interface ChainRow {
  connection: string;
  model: string;
  used: number | null;
  hold: Hold | null;
  active: boolean;
}

type Readiness = (route: Route) => string | null;

function rowOf(route: Route, now: number, ready: Readiness): Omit<ChainRow, 'active'> {
  const reason = ready(route);
  const used = windowsFor(route, now).reduce<number | null>((most, w) => Math.max(most ?? 0, w.used ?? 0), null);
  return { connection: route.connection.id, model: route.model, used, hold: reason === null ? holdOf(route, now) : { reason, until: null } };
}

export function chainStatus(setup: ModelSetup, now = Date.now(), ready: Readiness = notReady): ChainRow[] {
  const primary = primaryRoute(setup);
  if (primary === null) return [];
  const listed = setup.fallbacks.flatMap((f) => {
    const conn = connectionOf(setup, f.connection);
    return conn === null ? [] : [{ connection: conn, model: f.model }];
  });
  const rows = unique([primary, ...listed]).map((route) => rowOf(route, now, ready));
  const active = Math.max(0, rows.findIndex((row) => row.hold === null));
  return rows.map((row, at) => ({ ...row, active: at === active }));
}
