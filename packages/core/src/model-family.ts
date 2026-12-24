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

export function familySite(model: string): string | null {
  const id = model.toLowerCase();
  return MAKERS.find(([maker]) => maker.test(id))?.[1] ?? null;
}

interface Release {
  line: string;
  major: number;
  minor: number;
  date: number;
}

const SNAPSHOT = /-(20\d\d)-?(\d\d)-?(\d\d)$/;
const CLAUDE = /^(.*claude)-(opus|sonnet|haiku|fable)-(\d{1,2})(?:[.-](\d{1,2}))?($|[-:].*)$/;
const EARLY_CLAUDE = /^(.*claude)-(\d{1,2})(?:[.-](\d{1,2}))?-(opus|sonnet|haiku|fable)($|[-:].*)$/;
const VERSION = /^((?:.*\/)?(?:gpt|gemini|grok))-(\d{1,2})(?:\.(\d{1,2}))?($|[-:].*)$/;

function version(base: string, date: number): Release | null {
  const normalized = base.replace(EARLY_CLAUDE, (_, prefix: string, major: string, minor: string | undefined, series: string, variant: string) => `${prefix}-${series}-${major}.${minor ?? '0'}${variant}`);
  const claude = CLAUDE.exec(normalized);
  if (claude !== null) return { line: `${claude[1]}-${claude[2]}${claude[5]}`, major: Number(claude[3]), minor: Number(claude[4] ?? 0), date };
  const model = VERSION.exec(base);
  if (model !== null) return { line: `${model[1]}${model[4]}`, major: Number(model[2]), minor: Number(model[3] ?? 0), date };
  return date === 0 ? null : { line: base, major: 0, minor: 0, date };
}

function release(id: string): Release | null {
  const key = id.toLowerCase();
  const match = SNAPSHOT.exec(key);
  if (match === null) return version(key, 0);
  const iso = `${match[1]}-${match[2]}-${match[3]}`;
  const date = Date.parse(iso);
  if (!Number.isFinite(date) || !new Date(date).toISOString().startsWith(iso)) return null;
  return version(key.slice(0, match.index), date);
}

const compare = (a: Release, b: Release): number => a.major - b.major || a.minor - b.minor || a.date - b.date;

function isOlder(item: Release, best: Release | undefined): boolean {
  if (best === undefined) return false;
  if (item.date === 0 && item.major === best.major && item.minor === best.minor) return false;
  return compare(item, best) < 0;
}

export function superseded<T extends { id: string; selected?: boolean }>(rows: T[]): Set<T> {
  const parsed = new Map<T, Release>();
  const latest = new Map<string, Release>();
  for (const row of rows) {
    const item = release(row.id);
    if (item === null) continue;
    parsed.set(row, item);
    const prior = latest.get(item.line);
    if (prior === undefined || compare(item, prior) > 0) latest.set(item.line, item);
  }
  const older = new Set<T>();
  for (const [row, item] of parsed) {
    if (!row.selected && isOlder(item, latest.get(item.line))) older.add(row);
  }
  return older;
}
