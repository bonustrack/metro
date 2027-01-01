import { Directory, File, Paths } from 'expo-file-system';
import type { OfflineFiles } from './offline.js';

const PART = '.part';

const folder = (): Directory => new Directory(Paths.cache, 'offline');

const fileOf = (name: string): File => new File(folder(), name);

export const offlineFiles: OfflineFiles = {
  read: (name) => {
    const file = fileOf(name);
    return file.exists ? file.textSync() : null;
  },
  write: (name, text) => {
    folder().create({ intermediates: true, idempotent: true });
    const part = fileOf(`${name}${PART}`);
    part.create({ overwrite: true });
    part.write(text);
    part.moveSync(fileOf(name), { overwrite: true });
  },
  drop: (name) => {
    const file = fileOf(name);
    if (file.exists) file.delete();
  },
  dropAll: () => {
    const all = folder();
    if (all.exists) all.delete();
  },
  newestFirst: () => {
    const all = folder();
    if (!all.exists) return [];
    return all.list()
      .filter((entry): entry is File => entry instanceof File)
      .map((file) => ({ name: file.name, at: file.lastModified ?? 0 }))
      .sort((a, b) => b.at - a.at)
      .map(({ name }) => name);
  },
};
