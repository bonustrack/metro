import type { MachineTab, Selection } from './selection.js';

const MACHINE = '[A-Za-z0-9_-]{2,64}';
const MACHINES_PATH = /^#?\/machines$/;
const MACHINE_PATH = new RegExp(`^#?/machines/(${MACHINE})(?:/(insights|access|settings|launch-log)|/(files)(?:/(.*))?)?$`);
const PLAIN_TABS: readonly MachineTab[] = ['insights', 'access', 'settings', 'launch-log'];

export function pathSegmentsOf(raw: string): string {
  try {
    return raw.split('/').filter((part) => part !== '').map(decodeURIComponent).join('/');
  } catch {
    return '';
  }
}

export function machineSelection(path: string): Selection | null {
  if (MACHINES_PATH.test(path)) return { kind: 'machines' };
  const found = MACHINE_PATH.exec(path);
  const id = found?.[1];
  if (found === null || id === undefined) return null;
  if (found[3] === 'files') return { kind: 'machine', id, tab: 'files', path: pathSegmentsOf(found[4] ?? '') };
  const tab = PLAIN_TABS.find((known) => known === found[2]);
  return { kind: 'machine', id, ...(tab === undefined ? {} : { tab }) };
}

export function machinePath(selection: Selection): string | null {
  if (selection.kind === 'machines') return 'machines';
  if (selection.kind !== 'machine') return null;
  const base = `machines/${selection.id}`;
  if (selection.tab === undefined) return base;
  if (selection.tab !== 'files' || selection.path === undefined || selection.path === '') return `${base}/${selection.tab}`;
  return `${base}/files/${selection.path.split('/').map(encodeURIComponent).join('/')}`;
}
