import type { Selection } from './selection.js';

const ROUTINE_PATH = /^#?\/scheduled\/(?:(new)|([A-Za-z0-9_-]{11})(\/edit)?)$/;

export function routineSelection(path: string): Selection | null {
  const [, fresh, id, edit] = ROUTINE_PATH.exec(path) ?? [];
  if (fresh !== undefined) return { kind: 'org-routine-new' };
  if (id === undefined) return null;
  return edit === undefined ? { kind: 'org-routine', id } : { kind: 'org-routine', id, edit: true };
}

export function routinePath(selection: Selection): string | null {
  if (selection.kind === 'org-routine-new') return 'scheduled/new';
  return selection.kind === 'org-routine' ? `scheduled/${selection.id}${selection.edit === true ? '/edit' : ''}` : null;
}
