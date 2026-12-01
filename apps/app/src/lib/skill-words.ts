import { whenLabel } from '@metro-labs/client/api/when';
import type { Member } from '@metro-labs/client/api/organization';
import type { SkillRevisionRow, SkillRow, SkillUsage } from '@metro-labs/client/api/org-skills';
import type { SkillSource } from '@metro-labs/client/api/org-skill-sources';

const KB = 1024;
const MB = KB * KB;
const GB = MB * KB;
const RESERVED = new Set(['metro', 'stage', 'memory']);
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const NAME_HELP = 'A skill name is lowercase letters, digits and dashes, like write-as-less.';

const scaled = (value: number, unit: string): string => `${value < 10 && !Number.isInteger(value) ? value.toFixed(1) : String(Math.round(value))} ${unit}`;

export function storageWords(bytes: number): string {
  if (bytes < KB) return `${String(bytes)} B`;
  if (bytes < MB) return scaled(bytes / KB, 'KB');
  if (bytes < GB) return scaled(bytes / MB, 'MB');
  return scaled(bytes / GB, 'GB');
}

export const usageWords = (usage: SkillUsage): string => `${storageWords(usage.used)} of ${storageWords(usage.limit)} used`;

export function skillNameProblem(raw: string): string | null {
  const name = raw.trim();
  if (!NAME_RE.test(name)) return NAME_HELP;
  return RESERVED.has(name) ? `${name} is one of Metro's own skills. Pick another name.` : null;
}

function originWords(skill: Pick<SkillRow, 'origin'>): string | null {
  if (skill.origin === 'github') return 'From GitHub';
  return skill.origin === 'import' ? 'Moved from an agent' : null;
}

export function skillLine(skill: SkillRow): string {
  const origin = originWords(skill);
  const description = skill.description.split('\n')[0]?.trim() ?? '';
  return [origin, description === '' ? null : description].filter((part) => part !== null).join(' · ') || 'No description yet';
}

const at = (ms: number | null): string | null => (ms === null ? null : whenLabel(new Date(ms).toISOString()));

export function whoWords(by: string | null, members: readonly Member[]): string | null {
  if (by === null) return null;
  const member = members.find((m) => m.userId === by || m.email === by);
  return member?.name ?? member?.email ?? by;
}

export function revisionLine(row: Pick<SkillRevisionRow, 'createdAt' | 'createdBy'>, members: readonly Member[]): string {
  return [whoWords(row.createdBy, members), at(row.createdAt)].filter((part) => part !== null).join(' · ') || 'Saved earlier';
}

export function sourceLine(source: SkillSource): string {
  const where = [source.ref === '' ? null : source.ref, source.folder === '' ? 'repository root' : source.folder].filter((part) => part !== null).join(' · ');
  const count = source.skills === 1 ? '1 skill' : `${String(source.skills)} skills`;
  return `${where} · ${count}`;
}

export function sourceState(source: SkillSource): { text: string; bad: boolean } {
  if (source.status === 'error') return { text: 'The last sync failed.', bad: true };
  if (source.status === 'pending') return { text: 'Syncing…', bad: false };
  const when = at(source.syncedAt);
  const commit = source.commit === null ? '' : ` at ${source.commit.slice(0, 7)}`;
  return { text: when === null ? `Synced${commit}` : `Synced ${when}${commit}`, bad: false };
}
