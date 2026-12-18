import type { Selection } from '@metro-labs/client/selection';

const PLACES_ITSELF = new Set<Selection['kind']>(['chat', 'shared-chat']);

const pageOf = (selection: Selection, narrow: boolean): Selection =>
  selection.kind === 'run' && !narrow ? { kind: 'run', project: selection.project } : selection;

export function pageKey(selection: Selection, narrow: boolean): string | null {
  if (PLACES_ITSELF.has(selection.kind)) return null;
  const page = pageOf(selection, narrow);
  return JSON.stringify(page, Object.keys(page).sort());
}
