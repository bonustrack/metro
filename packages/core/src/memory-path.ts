export const MEMORY_INDEX = 'MEMORY.md';
const FOLDERS_MAX = 5;

const PATH_MAX = 1024;
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.md$/;
const FOLDER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

export const MEMORY_PATH_HELP =
  'A note path is up to 5 folders and a file name ending in .md, separated by slashes. Each part starts with a letter or a digit, then letters, digits, dots, dashes or underscores.';

export function isMemoryPath(path: string): boolean {
  if (path.length > PATH_MAX) return false;
  const segments = path.split('/');
  const file = segments.at(-1) ?? '';
  const folders = segments.slice(0, -1);
  return folders.length <= FOLDERS_MAX && FILE_RE.test(file) && folders.every((folder) => FOLDER_RE.test(folder));
}
