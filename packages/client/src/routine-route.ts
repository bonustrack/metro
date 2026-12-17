import type { Selection } from './selection.js';

const ROUTINE_PATH = /^#?\/scheduled\/(?:(new)(?:\/([A-Za-z0-9_-]{11}))?|([A-Za-z0-9_-]{11})(\/edit)?)$/;

export function routineSelection(path: string): Selection | null {
  const [, fresh, agent, id, edit] = ROUTINE_PATH.exec(path) ?? [];
  if (fresh !== undefined) return agent === undefined ? { kind: 'org-routine-new' } : { kind: 'org-routine-new', agent };
  if (id === undefined) return null;
  return edit === undefined ? { kind: 'org-routine', id } : { kind: 'org-routine', id, edit: true };
}

export function routinePath(selection: Selection): string | null {
  if (selection.kind === 'org-routine-new') return selection.agent === undefined ? 'scheduled/new' : `scheduled/new/${selection.agent}`;
  return selection.kind === 'org-routine' ? `scheduled/${selection.id}${selection.edit === true ? '/edit' : ''}` : null;
}
