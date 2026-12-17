import type { Member } from '@metro-labs/client/api/organization';

export const memberLabel = (member: Pick<Member, 'name' | 'email'>): string => member.name ?? member.email ?? 'A member';

export function memberChoices(members: readonly Member[], owner: string, lead: readonly string[], query: string): Member[] {
  const typed = query.trim().toLowerCase();
  const others = members.filter((member) => member.userId !== owner);
  const ordered = [...others.filter((member) => lead.includes(member.userId)), ...others.filter((member) => !lead.includes(member.userId))];
  if (typed === '') return ordered;
  return ordered.filter((member) => [member.name, member.email].some((text) => text?.toLowerCase().includes(typed) === true));
}

export const toggledMember = (members: readonly string[], id: string): string[] => (members.includes(id) ? members.filter((one) => one !== id) : [...members, id]);

export const sameMembers = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));
