import type { Selection } from '@metro-labs/client/selection';

const FOCUS_KINDS = new Set<Selection['kind']>(['add-chat', 'approval', 'org-model-add', 'org-model-sign-in', 'org-aws', 'org-connector-new', 'org-skill-source-new', 'org-skills-copy', 'app-connect', 'access-approval']);

export const isFocusPage = (selection: Selection): boolean => FOCUS_KINDS.has(selection.kind);
