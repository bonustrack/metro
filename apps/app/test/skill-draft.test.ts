import { describe, expect, test } from 'bun:test';
import type { SkillFile } from '@metro-labs/client/api/org-skills';
import {
  addFiles,
  base64Of,
  changed,
  changeWords,
  draftRows,
  editText,
  EMPTY_DRAFT,
  filesPayload,
  FILE_LIMIT,
  INLINE_BUDGET,
  INLINE_LIMIT,
  MANIFEST_LIMIT,
  removeFile,
  saveProblem,
  SKILL_LIMIT,
  textOf,
  type NewFile,
} from '../src/lib/skill-draft.ts';

const sha = (c: string): string => c.repeat(64);

const FILES: SkillFile[] = [
  { path: 'SKILL.md', size: 40, sha256: sha('a'), executable: false, type: 'text/markdown', text: '---\nname: x\n---\nHello' },
  { path: 'scripts/run.sh', size: 12, sha256: sha('b'), executable: true, type: 'text/x-sh', text: 'echo hello\n' },
  { path: 'logo.png', size: 2048, sha256: sha('c'), executable: false, type: 'image/png', text: null },
];

const manifest = FILES[0] as SkillFile;
const script = FILES[1] as SkillFile;

const picked = (path: string, size: number, bytes: number[] = [1, 2, 3]): NewFile => ({ path, size, body: () => Promise.resolve(new Uint8Array(bytes).buffer) });

const noUpload = (): Promise<string> => Promise.reject(new Error('no upload expected'));

describe('a skill draft', () => {
  test('an untouched skill sends every file back as keep, with its executable flag', async () => {
    expect(changed(FILES, EMPTY_DRAFT)).toBe(false);
    expect(changeWords(FILES, EMPTY_DRAFT)).toBeNull();
    expect(await filesPayload(FILES, EMPTY_DRAFT, noUpload)).toEqual([
      { path: 'SKILL.md', keep: sha('a') },
      { path: 'scripts/run.sh', executable: true, keep: sha('b') },
      { path: 'logo.png', keep: sha('c') },
    ]);
  });

  test('an edited text file goes as text, and typing the old text back is no change', async () => {
    const draft = editText(EMPTY_DRAFT, manifest, 'new body');
    expect(textOf(draft, manifest)).toBe('new body');
    expect(changed(FILES, draft)).toBe(true);
    expect(draftRows(FILES, draft)[0]).toMatchObject({ state: 'edited', size: 8 });
    expect((await filesPayload(FILES, draft, noUpload))[0]).toEqual({ path: 'SKILL.md', text: 'new body' });
    expect(changeWords(FILES, draft)).toBe('Not saved yet: 1 changed.');
    const back = editText(draft, manifest, manifest.text ?? '');
    expect(changed(FILES, back)).toBe(false);
  });

  test('a removed file leaves the payload, and removing a new file forgets it', async () => {
    const removed = removeFile(EMPTY_DRAFT, 'logo.png', FILES);
    expect((await filesPayload(FILES, removed, noUpload)).map((f) => f.path)).toEqual(['SKILL.md', 'scripts/run.sh']);
    expect(changeWords(FILES, removed)).toBe('Not saved yet: 1 removed.');
    const added = addFiles(EMPTY_DRAFT, FILES, [picked('notes.txt', 3)]).draft;
    const gone = removeFile(added, 'notes.txt', FILES);
    expect(changed(FILES, gone)).toBe(false);
    expect(gone.removed).toEqual([]);
  });

  test('a small new file goes as base64, a big one through the upload as keep', async () => {
    const uploads: number[] = [];
    const upload = (body: Blob | ArrayBuffer): Promise<string> => {
      uploads.push(body instanceof ArrayBuffer ? body.byteLength : body.size);
      return Promise.resolve(sha('d'));
    };
    const { draft, refused } = addFiles(EMPTY_DRAFT, FILES, [picked('notes.txt', 3, [104, 105, 33]), picked('big.pdf', INLINE_LIMIT + 1, [9])]);
    expect(refused).toBeNull();
    expect(draftRows(FILES, draft).map((row) => [row.path, row.state])).toEqual([['SKILL.md', 'same'], ['scripts/run.sh', 'same'], ['logo.png', 'same'], ['notes.txt', 'new'], ['big.pdf', 'new']]);
    const payload = await filesPayload(FILES, draft, upload);
    expect(payload.slice(3)).toEqual([{ path: 'notes.txt', base64: 'aGkh' }, { path: 'big.pdf', keep: sha('d') }]);
    expect(uploads).toEqual([1]);
    expect(changeWords(FILES, draft)).toBe('Not saved yet: 2 added.');
  });

  test('a new file with the name of a stored one replaces it and keeps its flag', async () => {
    const edited = editText(EMPTY_DRAFT, script, 'echo changed');
    const { draft } = addFiles(edited, FILES, [picked('scripts/run.sh', 3, [1, 2, 3])]);
    expect(textOf(draft, script)).toBe(script.text);
    expect(draftRows(FILES, draft)[1]).toMatchObject({ state: 'replaced', size: 3 });
    expect((await filesPayload(FILES, draft, noUpload))[1]).toEqual({ path: 'scripts/run.sh', executable: true, base64: 'AQID' });
  });

  test('size checks refuse a file over 5 MB, a SKILL.md over 256 KB and more than 512 files', () => {
    const big = addFiles(EMPTY_DRAFT, FILES, [picked('ok.txt', 10), picked('huge.zip', FILE_LIMIT + 1)]);
    expect(big.refused).toBe('huge.zip is larger than 5 MB, the most one file can be.');
    expect(draftRows(FILES, big.draft).map((row) => row.path)).toContain('ok.txt');
    expect(draftRows(FILES, big.draft).map((row) => row.path)).not.toContain('huge.zip');
    expect(addFiles(EMPTY_DRAFT, FILES, [picked('SKILL.md', MANIFEST_LIMIT + 1)]).refused).toBe('SKILL.md can be 256 KB at most.');
    const many = Array.from({ length: 510 }, (_, i) => picked(`f${String(i)}.txt`, 1));
    const full = addFiles(EMPTY_DRAFT, FILES, many);
    expect(full.refused).toBe('A skill holds 512 files at most.');
    expect(full.draft).toBe(EMPTY_DRAFT);
    expect(saveProblem(FILES, editText(EMPTY_DRAFT, manifest, 'x'.repeat(MANIFEST_LIMIT + 1)))).toBe('SKILL.md can be 256 KB at most.');
    expect(saveProblem(FILES, editText(EMPTY_DRAFT, manifest, 'fine'))).toBeNull();
  });

  test('one save inlines 8 MB at most and sends the rest through the upload, so the body stays small', async () => {
    const half = INLINE_LIMIT;
    const files = Array.from({ length: 10 }, (_, i) => picked(`part${String(i)}.bin`, half, [i]));
    const { draft } = addFiles(EMPTY_DRAFT, FILES, files);
    let uploads = 0;
    const payload = await filesPayload(FILES, draft, () => { uploads += 1; return Promise.resolve(sha('e')); });
    const fresh = payload.slice(3);
    expect(fresh.filter((input) => 'base64' in input)).toHaveLength(INLINE_BUDGET / half);
    expect(fresh.filter((input) => 'keep' in input)).toHaveLength(10 - INLINE_BUDGET / half);
    expect(uploads).toBe(10 - INLINE_BUDGET / half);
  });

  test('a skill holds 32 MB in all', () => {
    const many = Array.from({ length: 7 }, (_, i) => picked(`big${String(i)}.bin`, FILE_LIMIT));
    const full = addFiles(EMPTY_DRAFT, FILES, many);
    expect(full.refused).toBe('A skill can hold 32 MB in all.');
    expect(full.draft).toBe(EMPTY_DRAFT);
    const fits = addFiles(EMPTY_DRAFT, FILES, many.slice(0, 6));
    expect(fits.refused).toBeNull();
    expect(saveProblem(FILES, fits.draft)).toBeNull();
    expect(SKILL_LIMIT).toBe(32 * 1024 * 1024);
  });

  test('base64 matches the platform encoder across chunk edges', () => {
    const bytes = new Uint8Array(70_000).map((_, i) => (i * 31) % 256);
    expect(base64Of(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    expect(base64Of(new Uint8Array())).toBe('');
  });
});
