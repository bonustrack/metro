import { useEffect, useState } from 'react';
import { Alert, Platform, ToastAndroid } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import type { ChatFile } from '@metro-labs/core/chat';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { logError } from './log.js';

interface Shown {
  blob: Blob;
  uri: string | null;
}

const UNREAD = 'The file could not be read.';
const FOLDER_KEY = 'metro.files.folder';
const BASE64 = { encoding: 'base64' } as const;

const dataUriOf = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error(UNREAD));
    };
    reader.onerror = () => {
      reject(new Error(UNREAD));
    };
    reader.readAsDataURL(blob);
  });

const base64Of = async (blob: Blob): Promise<string> => {
  const data = await dataUriOf(blob);
  return data.slice(data.indexOf(',') + 1);
};

function useShown(blob: Blob | undefined, read: (blob: Blob) => Promise<string>): string | null | undefined {
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    if (blob === undefined) return undefined;
    let live = true;
    read(blob)
      .then((uri) => {
        if (live) setShown({ blob, uri });
      })
      .catch((err: unknown) => {
        logError('chat file')(err);
        if (live) setShown({ blob, uri: null });
      });
    return () => {
      live = false;
    };
  }, [blob, read]);
  return shown !== null && shown.blob === blob ? shown.uri : undefined;
}

export function useBlobUri(blob: Blob | undefined): string | null | undefined {
  return useShown(blob, dataUriOf);
}

async function cached(blob: Blob, file: ChatFile): Promise<File> {
  const folder = new Directory(Paths.cache, 'chat-files', file.id);
  folder.create({ intermediates: true, idempotent: true });
  const saved = new File(folder, file.name);
  if (saved.exists) saved.delete();
  saved.create();
  saved.write(await base64Of(blob), BASE64);
  return saved;
}

const cachedUris = new WeakMap<Blob, Promise<string>>();

function cachedUri(blob: Blob, file: ChatFile): Promise<string> {
  const known = cachedUris.get(blob);
  if (known !== undefined) return known;
  const made = cached(blob, file).then((saved) => saved.uri);
  cachedUris.set(blob, made);
  return made;
}

export function useFileUri(blob: Blob | undefined, file: ChatFile): string | null | undefined {
  const [read] = useState(() => (one: Blob) => cachedUri(one, file));
  return useShown(blob, read);
}

const explained = (): Promise<boolean> =>
  new Promise((resolve) => {
    Alert.alert('Choose where files are saved', 'Android asks once. Pick or create a folder, for example Metro inside Download. Files you download are then saved there directly.', [
      { text: 'Cancel', style: 'cancel', onPress: () => { resolve(false); } },
      { text: 'Choose a folder', onPress: () => { resolve(true); } },
    ], { cancelable: true, onDismiss: () => { resolve(false); } });
  });

async function pickedFolder(): Promise<Directory | null> {
  if (!(await explained())) return null;
  try {
    const picked = await Directory.pickDirectoryAsync();
    writeItem(FOLDER_KEY, picked.uri);
    return picked;
  } catch (err) {
    logError('chat file folder')(err);
    return null;
  }
}

function writeInto(folder: Directory, data: string, file: ChatFile): void {
  folder.createFile(file.name, file.type === '' ? null : file.type).write(data, BASE64);
  ToastAndroid.show(`Saved ${file.name}`, ToastAndroid.SHORT);
}

function writeIntoKnown(data: string, file: ChatFile): boolean {
  const known = readItem(FOLDER_KEY);
  if (known === null) return false;
  try {
    writeInto(new Directory(known), data, file);
    return true;
  } catch (err) {
    logError('chat file folder')(err);
    writeItem(FOLDER_KEY, null);
    return false;
  }
}

async function saveOnAndroid(blob: Blob, file: ChatFile): Promise<void> {
  const data = await base64Of(blob);
  if (writeIntoKnown(data, file)) return;
  const folder = await pickedFolder();
  if (folder !== null) writeInto(folder, data, file);
}

export async function saveChatFile(blob: Blob, file: ChatFile): Promise<void> {
  if (Platform.OS === 'android') {
    await saveOnAndroid(blob, file);
    return;
  }
  const saved = await cached(blob, file);
  await shareAsync(saved.uri, { mimeType: file.type, dialogTitle: file.name });
}
