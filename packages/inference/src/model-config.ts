import type { RouteEffort } from '@metro-labs/core/effort';

export const PROVIDERS = ['anthropic', 'bedrock', 'openrouter', 'codex', 'routeway', 'gemini'] as const;
export type Provider = (typeof PROVIDERS)[number];
export type CodexMethod = 'chatgpt' | 'code';
export type RouteSource = 'agent' | 'organization';

export interface CodexAccess {
  method: CodexMethod;
  accessToken: string;
  expiresAt: number;
  accountId: string | null;
}

export interface GeminiAccess {
  accessToken: string;
  expiresAt: number;
  project: string;
}

export interface Account {
  email: string | null;
  plan: string | null;
  method: CodexMethod | null;
}

export interface Connection {
  id: string;
  provider: Provider;
  label: string;
  model: string;
  apiKey: string;
  region: string;
  zdr: boolean;
  revision: number;
  codex: CodexAccess | null;
  gemini: GeminiAccess | null;
  claudeToken: string;
  account: Account;
  signedOut: boolean;
  auth?: AuthKind | null;
}

export type AuthKind = 'key' | 'subscription' | 'codex' | 'gemini';

export interface Fallback {
  connection: string;
  model: string;
}

export interface Chain {
  primary: Fallback;
  fallbacks: Fallback[];
}

export interface ModelSetup {
  primary: Fallback | null;
  fallbacks: Fallback[];
  connections: Connection[];
  source: RouteSource | null;
  helpers?: Chain | null;
  effort?: RouteEffort;
}

export interface Route {
  connection: Connection;
  model: string;
}

export const CODEX_SIGN_IN = "Codex is not signed in: sign in again on the organization's Gateway page.";

export const GEMINI_SIGN_IN = "Gemini is not signed in: sign in again on the organization's Gateway page.";
export const GEMINI_AGY_ONLY = "Gemini answers only in chats on an agent with a runner, through agy: Google refuses Claude Code's requests. Pick another model.";

const PREFIX_RE = /^(anthropic|bedrock|openrouter|codex|routeway|gemini):(.+)$/;
const SMALL_RE = /haiku/i;

export const isProvider = (value: unknown): value is Provider => typeof value === 'string' && (PROVIDERS as readonly string[]).includes(value);

export const emptySetup = (): ModelSetup => ({ primary: null, fallbacks: [], connections: [], source: null });

export const connectionOf = (setup: ModelSetup, id: string): Connection | null => setup.connections.find((c) => c.id === id) ?? null;

export function primaryRoute(setup: ModelSetup): Route | null {
  const steps = setup.primary === null ? [] : [setup.primary, ...setup.fallbacks];
  for (const step of steps) {
    const conn = connectionOf(setup, step.connection);
    if (conn !== null) return { connection: conn, model: step.model === '' ? conn.model : step.model };
  }
  return null;
}

type Check = [(r: Route) => boolean, string, 'credential' | 'setup'];

const CHECKS: Record<Provider, Check[]> = {
  anthropic: [[(r) => r.connection.apiKey === '' && r.connection.claudeToken === '', "Anthropic has no API key or Claude subscription: add one on the organization's Gateway page.", 'credential']],
  bedrock: [
    [(r) => r.connection.apiKey === '', "Bedrock has no API key: add it on the organization's Gateway page.", 'credential'],
    [(r) => r.connection.region === '', "Bedrock needs a region: add it on the organization's Gateway page.", 'setup'],
  ],
  openrouter: [
    [(r) => r.connection.apiKey === '', "OpenRouter has no API key: add it on the organization's Gateway page.", 'credential'],
    [(r) => r.model === '', "OpenRouter needs a model id: choose one on the organization's Gateway page.", 'setup'],
  ],
  codex: [
    [(r) => r.connection.codex === null, CODEX_SIGN_IN, 'credential'],
    [(r) => r.model === '', "Codex needs a model id: choose one on the organization's Gateway page.", 'setup'],
  ],
  routeway: [
    [(r) => r.connection.apiKey === '', "Routeway has no API key: add it on the organization's Gateway page.", 'credential'],
    [(r) => r.model === '', "Routeway needs a model id: choose one on the organization's Gateway page.", 'setup'],
  ],
  gemini: [
    [(r) => r.connection.gemini === null, GEMINI_SIGN_IN, 'credential'],
    [(r) => r.model === '', "Gemini needs a model id: choose one on the organization's Gateway page.", 'setup'],
    [() => true, GEMINI_AGY_ONLY, 'setup'],
  ],
};

export const notReady = (route: Route): string | null => CHECKS[route.connection.provider].find(([missing]) => missing(route))?.[1] ?? null;

export function setupNotReady(route: Route): string | null {
  const checks = CHECKS[route.connection.provider];
  if (route.connection.signedOut) return checks.find(([, , kind]) => kind === 'credential')?.[1] ?? null;
  return checks.find(([missing, , kind]) => kind === 'setup' && missing(route))?.[1] ?? null;
}

export const isSmallModel = (requested: string): boolean => SMALL_RE.test(requested);

const DEFAULTS: Record<Provider, (requested: string, model: string) => string> = {
  openrouter: (requested, model) => (requested.includes('/') ? requested : model),
  bedrock: (requested, model) => (model === '' ? requested : model),
  codex: (requested, model) => (requested.startsWith('gpt-') ? requested : model),
  routeway: (_requested, model) => model,
  gemini: (requested, model) => (requested.startsWith('gemini-') ? requested : model),
  anthropic: (requested, model) => (model === '' || isSmallModel(requested) ? requested : model),
};

function forProvider(setup: ModelSetup, provider: Provider): Connection | null {
  const routed = primaryRoute(setup)?.connection ?? null;
  if (routed?.provider === provider) return routed;
  return setup.connections.find((c) => c.provider === provider) ?? null;
}

export const bareModel = (requested: string): string => PREFIX_RE.exec(requested)?.[2]?.trim() ?? requested;

export function prefixedModel(requested: string): { provider: Provider; model: string } | null {
  const explicit = PREFIX_RE.exec(requested);
  return explicit !== null && isProvider(explicit[1]) ? { provider: explicit[1], model: (explicit[2] ?? '').trim() } : null;
}

export function resolveRoute(requested: string, setup: ModelSetup): Route | null {
  const explicit = prefixedModel(requested);
  if (explicit !== null) {
    const conn = forProvider(setup, explicit.provider);
    if (conn !== null) return { connection: conn, model: explicit.model };
  }
  const primary = primaryRoute(setup);
  if (primary === null) return null;
  return { connection: primary.connection, model: DEFAULTS[primary.connection.provider](bareModel(requested), primary.model) };
}

export function pinnedRoute(requested: string, setup: ModelSetup): Route | null {
  const primary = primaryRoute(setup);
  if (primary === null) return null;
  const bare = bareModel(requested);
  const passes = primary.connection.provider === 'anthropic' && (primary.model === '' || isSmallModel(bare));
  return passes ? { connection: primary.connection, model: bare } : primary;
}

export function helperSetup(setup: ModelSetup): ModelSetup | null {
  const helpers = setup.helpers ?? null;
  return helpers === null ? null : { ...setup, primary: helpers.primary, fallbacks: helpers.fallbacks, helpers: null };
}

export const routeLabel = (route: Route): string =>
  route.connection.provider === 'anthropic' ? route.model : `${route.connection.provider}:${route.model}`;

export function runnerModel(setup: ModelSetup): string | null {
  const primary = primaryRoute(setup);
  return primary === null || primary.model === '' ? null : routeLabel(primary);
}

const mainSteps = (setup: ModelSetup): Fallback[] => [...(setup.primary === null ? [] : [setup.primary]), ...setup.fallbacks];

const everyStep = (setup: ModelSetup): Fallback[] => [...mainSteps(setup), ...(setup.helpers === null || setup.helpers === undefined ? [] : [setup.helpers.primary, ...setup.helpers.fallbacks])];

function routesOf(setup: ModelSetup, steps = mainSteps(setup)): Route[] {
  return steps.flatMap((ref) => {
    const conn = setup.connections.find((c) => c.id === ref.connection);
    const model = ref.model === '' ? (conn?.model ?? '') : ref.model;
    return conn === undefined || model === '' ? [] : [{ connection: conn, model }];
  });
}

export const routeModels = (setup: ModelSetup): string[] => [...new Set(routesOf(setup, everyStep(setup)).map(routeLabel))];

export const routeConnections = (setup: ModelSetup): Connection[] =>
  [...new Set(everyStep(setup).map((step) => step.connection))].flatMap((id) => connectionOf(setup, id) ?? []);

export function modelsBody(setup: ModelSetup): Record<string, unknown> {
  const listed = routesOf(setup)
    .filter((r) => r.connection.provider !== 'anthropic')
    .map((r) => ({ id: routeLabel(r), display_name: `${r.connection.label} · ${r.model}`, description: 'Through metro' }));
  const data = listed.filter((m, at) => listed.findIndex((o) => o.id === m.id) === at);
  return { data, has_more: false, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null };
}
