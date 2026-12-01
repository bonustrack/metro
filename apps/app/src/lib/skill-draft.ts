import type { SkillBody, SkillFile, SkillFileInput } from '@metro-labs/client/api/org-skills';
import { storageWords } from './skill-words.js';

const MB = 1024 * 1024;
const CHUNK = 0x8000;

export const SKILL_MD = 'SKILL.md';
export const FILE_LIMIT = 5 * MB;
export const INLINE_LIMIT = MB;
export const MANIFEST_LIMIT = 256 * 1024;
export const FILES_LIMIT = 512;
export const SKILL_LIMIT = 32 * MB;
export const INLINE_BUDGET = 8 * MB;

export interface NewFile {
  path: string;
  size: number;
  body: () => Promise<SkillBody>;
}

interface TextEdit {
  path: string;
  text: string;
}

export interface SkillDraft {
  texts: readonly TextEdit[];
  removed: readonly string[];
  added: readonly NewFile[];
}

export type RowState = 'same' | 'edited' | 'new' | 'replaced';

export interface DraftRow {
  path: string;
  size: number;
  state: RowState;
  file: SkillFile | null;
}

export interface Added {
  draft: SkillDraft;
  refused: string | null;
}

export const EMPTY_DRAFT: SkillDraft = { texts: [], removed: [], added: [] };

const without = <T extends { path: string }>(list: readonly T[], path: string): T[] => list.filter((item) => item.path !== path);

export const byteLength = (text: string): number => new TextEncoder().encode(text).length;

export const editOf = (draft: SkillDraft, path: string): string | undefined => draft.texts.find((edit) => edit.path === path)?.text;

export const textOf = (draft: SkillDraft, file: SkillFile): string | null => editOf(draft, file.path) ?? file.text;

export function editText(draft: SkillDraft, file: SkillFile, text: string): SkillDraft {
  const texts = without(draft.texts, file.path);
  return { ...draft, texts: text === file.text ? texts : [...texts, { path: file.path, text }] };
}

export function removeFile(draft: SkillDraft, path: string, files: readonly SkillFile[]): SkillDraft {
  const stored = files.some((file) => file.path === path);
  return { texts: without(draft.texts, path), added: without(draft.added, path), removed: stored && !draft.removed.includes(path) ? [...draft.removed, path] : draft.removed };
}

export function draftRows(files: readonly SkillFile[], draft: SkillDraft): DraftRow[] {
  const kept = files.filter((file) => !draft.removed.includes(file.path)).map((file): DraftRow => {
    const fresh = draft.added.find((added) => added.path === file.path);
    if (fresh !== undefined) return { path: file.path, size: fresh.size, state: 'replaced', file };
    const edit = editOf(draft, file.path);
    return edit === undefined ? { path: file.path, size: file.size, state: 'same', file } : { path: file.path, size: byteLength(edit), state: 'edited', file };
  });
  const fresh = draft.added.filter((added) => !files.some((file) => file.path === added.path)).map((added): DraftRow => ({ path: added.path, size: added.size, state: 'new', file: null }));
  return [...kept, ...fresh];
}

const tooBig = (file: NewFile): string | null => {
  if (file.path === SKILL_MD && file.size > MANIFEST_LIMIT) return `${SKILL_MD} can be ${storageWords(MANIFEST_LIMIT)} at most.`;
  return file.size > FILE_LIMIT ? `${file.path} is larger than ${storageWords(FILE_LIMIT)}, the most one file can be.` : null;
};

function withFile(draft: SkillDraft, file: NewFile): SkillDraft {
  return { texts: without(draft.texts, file.path), removed: draft.removed.filter((path) => path !== file.path), added: [...without(draft.added, file.path), file] };
}

const totalSize = (rows: readonly DraftRow[]): number => rows.reduce((sum, row) => sum + row.size, 0);

const SKILL_FULL = `A skill can hold ${storageWords(SKILL_LIMIT)} in all.`;

export function addFiles(draft: SkillDraft, files: readonly SkillFile[], picked: readonly NewFile[]): Added {
  const refusals = picked.map(tooBig);
  const next = picked.filter((_, index) => refusals[index] === null).reduce(withFile, draft);
  const rows = draftRows(files, next);
  if (rows.length > FILES_LIMIT) return { draft, refused: `A skill holds ${String(FILES_LIMIT)} files at most.` };
  if (totalSize(rows) > SKILL_LIMIT) return { draft, refused: SKILL_FULL };
  return { draft: next, refused: refusals.find((refusal) => refusal !== null) ?? null };
}

export function changed(files: readonly SkillFile[], draft: SkillDraft): boolean {
  return draft.texts.length > 0 || draft.added.length > 0 || draft.removed.some((path) => files.some((file) => file.path === path));
}

export function changeWords(files: readonly SkillFile[], draft: SkillDraft): string | null {
  const rows = draftRows(files, draft);
  const removed = draft.removed.filter((path) => files.some((file) => file.path === path)).length;
  const parts = [
    [rows.filter((row) => row.state === 'edited' || row.state === 'replaced').length, 'changed'],
    [rows.filter((row) => row.state === 'new').length, 'added'],
    [removed, 'removed'],
  ] as const;
  const said = parts.filter(([n]) => n > 0).map(([n, word]) => `${String(n)} ${word}`);
  return said.length === 0 ? null : `Not saved yet: ${said.join(', ')}.`;
}

export function saveProblem(files: readonly SkillFile[], draft: SkillDraft): string | null {
  const manifest = editOf(draft, SKILL_MD);
  if (manifest !== undefined && byteLength(manifest) > MANIFEST_LIMIT) return `${SKILL_MD} can be ${storageWords(MANIFEST_LIMIT)} at most.`;
  const rows = draftRows(files, draft);
  const big = rows.find((row) => row.size > FILE_LIMIT);
  if (big !== undefined) return `${big.path} is larger than ${storageWords(FILE_LIMIT)}, the most one file can be.`;
  return totalSize(rows) > SKILL_LIMIT ? SKILL_FULL : null;
}

export function base64Of(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += CHUNK) text += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
  return btoa(text);
}

const bytesOf = async (body: SkillBody): Promise<Uint8Array> => new Uint8Array(body instanceof ArrayBuffer ? body : await body.arrayBuffer());

type Upload = (body: SkillBody) => Promise<string>;

async function inputOf(row: DraftRow, draft: SkillDraft, fresh: (file: NewFile) => Promise<{ base64: string } | { keep: string }>): Promise<SkillFileInput> {
  const flags = row.file?.executable === true ? { executable: true } : {};
  const added = draft.added.find((file) => file.path === row.path);
  if (added !== undefined) return { path: row.path, ...flags, ...(await fresh(added)) };
  const edit = editOf(draft, row.path);
  if (edit !== undefined) return { path: row.path, ...flags, text: edit };
  return { path: row.path, ...flags, keep: row.file?.sha256 ?? '' };
}

export async function filesPayload(files: readonly SkillFile[], draft: SkillDraft, upload: Upload): Promise<SkillFileInput[]> {
  let inlined = 0;
  const fresh = async (file: NewFile): Promise<{ base64: string } | { keep: string }> => {
    const body = await file.body();
    if (file.size > INLINE_LIMIT || inlined + file.size > INLINE_BUDGET) return { keep: await upload(body) };
    inlined += file.size;
    return { base64: base64Of(await bytesOf(body)) };
  };
  const out: SkillFileInput[] = [];
  for (const row of draftRows(files, draft)) out.push(await inputOf(row, draft, fresh));
  return out;
}
