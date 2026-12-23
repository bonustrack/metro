import { PROVIDERS, usageOf, usesKey, type ConnectionRow, type ModelSettings, type Provider, type ProviderInfo } from './model.js';
import { matchModels, type ModelOption } from './model-options.js';

export const providerInfo = (p: Provider | undefined): ProviderInfo | undefined => PROVIDERS.find((x) => x.id === p);

const MAKERS: readonly [RegExp, string, string][] = [
  [/claude|anthropic/, 'https://anthropic.com', 'Claude'],
  [/gpt|openai|codex|chatgpt/, 'https://openai.com', 'GPT'],
  [/gemini|google/, 'https://gemini.google.com', 'Gemini'],
  [/grok|x-ai/, 'https://x.ai', 'Grok'],
  [/mistral/, 'https://mistral.ai', 'Mistral'],
  [/qwen/, 'https://qwen.ai', 'Qwen'],
];

export function modelFamily(model: string): string {
  const id = model.toLowerCase();
  return MAKERS.find(([maker]) => maker.test(id))?.[2] ?? 'Other';
}

export function modelSite(model: string, provider: Provider | undefined): string | null {
  const id = model.toLowerCase();
  return MAKERS.find(([maker]) => maker.test(id))?.[1] ?? providerInfo(provider)?.site ?? null;
}

export const providerLabel = (p: Provider): string => providerInfo(p)?.label ?? p;

export const DEFAULT_MODEL = 'The model Claude Code asks for';

export const routedConnection = (s: ModelSettings): ConnectionRow | undefined => s.connections.find((c) => c.id === s.route?.primary.connection);

export const routedUsage = (s: ModelSettings): ModelSettings['usage'][string] | undefined => (s.route === null ? undefined : usageOf(s, s.route.primary.connection));

const signedAs = (c: ConnectionRow): string => [c.account ?? 'signed in', c.plan === null ? '' : `(${c.plan})`].filter((x) => x !== '').join(' ');

const signedOutNote = (c: ConnectionRow): string => (usesKey(c.provider) && !c.subscription ? 'no key yet, add one' : 'signed out, sign in again');

export function connectionDetail(c: ConnectionRow): string {
  if (c.signedOut) return signedOutNote(c);
  if (c.subscription) return 'Claude subscription';
  if (c.provider === 'bedrock') return ['API key stored', c.region === '' ? 'no region' : c.region].join(' · ');
  if (c.provider === 'openrouter') return ['API key stored', c.zdr ? 'zero data retention' : ''].filter((x) => x !== '').join(' · ');
  if (usesKey(c.provider) && c.hasKey) return 'API key stored';
  return signedAs(c);
}

export interface PickRow extends ModelOption {
  connection: string;
  provider: Provider;
  label: string;
  current: boolean;
}

export interface PickInput {
  models: ModelOption[];
  connection: ConnectionRow;
  query: string;
  current: string;
}

const rowOf = (input: PickInput, model: ModelOption): PickRow => ({
  ...model,
  connection: input.connection.id,
  provider: input.connection.provider,
  label: input.connection.label,
  current: model.id === input.current,
});

export const zdrOn = (c: ConnectionRow): boolean => c.provider === 'openrouter' && c.zdr;

export function pickRows(input: PickInput): PickRow[] {
  const models = zdrOn(input.connection) ? input.models.filter((m) => m.zdr !== false) : input.models;
  const shown = input.query === '' ? models : matchModels(models, input.query);
  return shown.map((model) => rowOf(input, model));
}

export function typedRow(input: PickInput): PickRow | null {
  const typed = input.query.trim();
  if (typed === '' || pickRows(input).some((r) => r.id === typed)) return null;
  return { ...rowOf(input, { id: typed, name: typed, price: '', zdr: null }), current: false };
}
