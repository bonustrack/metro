import type { Member } from '@metro-labs/client/api/organization';

export const memberLabel = (member: Pick<Member, 'name' | 'email'>): string => member.name ?? member.email ?? 'A member';
