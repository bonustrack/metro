import type { Selection } from './selection.js';

const ORG_ROLE_PATH = /^#?\/organization\/roles\/(role_[0-9A-Z]{26})$/;
const ORG_MEMBER_PATH = /^#?\/organization\/members\/(om_[0-9A-Z]{26})$/;

export function peopleSelection(path: string): Selection | null {
  if (/^#?\/organization\/access$/.test(path)) return { kind: 'org-access' };
  const role = ORG_ROLE_PATH.exec(path)?.[1];
  if (role !== undefined) return { kind: 'org-role', id: role };
  const member = ORG_MEMBER_PATH.exec(path)?.[1];
  return member === undefined ? null : { kind: 'org-member', id: member };
}

export function peoplePath(selection: Selection): string | null {
  if (selection.kind === 'org-access') return 'organization/access';
  if (selection.kind === 'org-role') return `organization/roles/${selection.id}`;
  return selection.kind === 'org-member' ? `organization/members/${selection.id}` : null;
}
