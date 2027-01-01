import { publicHost } from '@metro-labs/core/public-host';
import { StepError } from './turn.js';

export type SiteChoice = 'once' | 'always' | 'read' | 'deny';
export type SiteNeed = 'read' | 'act';

export interface SiteStore {
  read: () => string | null;
  write: (text: string) => void;
}

const SITES_MAX = 200;
const CHANGE = 'They can change that under Sites in the phone browser’s menu. Ask them in the chat before you try again.';

function saved(text: string | null): string[] {
  try {
    const raw: unknown = JSON.parse(text ?? '[]');
    return Array.isArray(raw) ? raw.filter((host): host is string => typeof host === 'string' && publicHost(host)).slice(-SITES_MAX) : [];
  } catch {
    return [];
  }
}

export class Sites {
  private readonly choices = new Map<string, SiteChoice>();

  constructor(private readonly store: SiteStore) {
    for (const host of saved(store.read())) this.choices.set(host, 'always');
  }

  allows(host: string, need: SiteNeed): boolean {
    const choice = this.choices.get(host);
    if (choice === 'deny') throw new StepError(`The person does not allow you on ${host}. ${CHANGE}`);
    if (choice === 'read' && need === 'act') throw new StepError(`The person allows you only to read on ${host}. ${CHANGE}`);
    return choice !== undefined;
  }

  open(host: string): boolean {
    return (this.choices.get(host) ?? 'deny') !== 'deny';
  }

  decide(host: string, choice: SiteChoice): void {
    this.choices.delete(host);
    this.choices.set(host, choice);
    this.save();
  }

  forget(host: string): void {
    this.choices.delete(host);
    this.save();
  }

  list(): { host: string; choice: SiteChoice }[] {
    return [...this.choices].map(([host, choice]) => ({ host, choice }));
  }

  private save(): void {
    this.store.write(JSON.stringify(this.list().filter(({ choice }) => choice === 'always').map(({ host }) => host).slice(-SITES_MAX)));
  }
}
