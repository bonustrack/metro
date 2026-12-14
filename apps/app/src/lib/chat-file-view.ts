import { Alert, Platform, ToastAndroid } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import type { ChatFile } from '@metro-labs/core/chat';
import { chatFileRequest, queuedChatFile, refuseCancelled } from '@metro-labs/client/api/chat-files';
import { AuthError, statusError } from '@metro-labs/client/api/client';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { logError } from './log.js';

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

async function cached(blob: Blob, file: ChatFile): Promise<File> {
  const folder = new Directory(Paths.cache, 'chat-files', file.id);
  folder.create({ intermediates: true, idempotent: true });
  const saved = new File(folder, file.name);
  if (saved.exists) saved.delete();
  saved.create();
  saved.write(await base64Of(blob), BASE64);
  return saved;
}

export interface Held {
  uri: string;
}

const STATUS = /status(?: code)?:? ?(\d{3})/i;

function downloadFailure(err: unknown): Error {
  const status = STATUS.exec(err instanceof Error ? err.message : '')?.[1];
  return status === undefined ? new Error('Failed to reach Metro.') : statusError(Number(status));
}

async function downloadOnce(host: string, chat: string, file: ChatFile, ticket: string, part: File, fresh: boolean): Promise<void> {
  const request = await chatFileRequest(host, chat, file.id, ticket, fresh);
  try {
    await File.downloadFileAsync(request.url, part, { headers: request.headers, idempotent: true });
  } catch (err) {
    throw downloadFailure(err);
  }
}

async function download(host: string, chat: string, file: ChatFile, ticket: string, part: File): Promise<void> {
  try {
    await downloadOnce(host, chat, file, ticket, part, false);
  } catch (err) {
    if (!(err instanceof AuthError) || !err.refused) throw err;
    await downloadOnce(host, chat, file, ticket, part, true);
  }
}

export function fetchHeld(host: string, chat: string, file: ChatFile, ticket: string, first: boolean, signal?: AbortSignal): Promise<Held> {
  return queuedChatFile(first, async () => {
    refuseCancelled(signal);
    const folder = new Directory(Paths.cache, 'chat-files', file.id);
    folder.create({ intermediates: true, idempotent: true });
    const saved = new File(folder, file.name);
    if (saved.exists && saved.size === file.size) return { uri: saved.uri };
    const part = new File(folder, `${file.name}.part`);
    await download(host, chat, file, ticket, part);
    if (saved.exists) saved.delete();
    await part.move(saved);
    return { uri: saved.uri };
  });
}

export const useHeldUri = (held: Held | undefined): string | null | undefined => held?.uri;

export const usePlayUri = (...[held]: [Held | undefined, ChatFile]): string | null | undefined => held?.uri;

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

function bytesIntoKnown(bytes: Uint8Array, file: ChatFile): boolean {
  const known = readItem(FOLDER_KEY);
  if (known === null) return false;
  try {
    bytesInto(new Directory(known), bytes, file);
    return true;
  } catch (err) {
    logError('chat file folder')(err);
    writeItem(FOLDER_KEY, null);
    return false;
  }
}

function bytesInto(folder: Directory, bytes: Uint8Array, file: ChatFile): void {
  folder.createFile(file.name, file.type === '' ? null : file.type).write(bytes);
  ToastAndroid.show(`Saved ${file.name}`, ToastAndroid.SHORT);
}

export async function saveHeld(held: Held, file: ChatFile): Promise<void> {
  if (Platform.OS !== 'android') {
    await shareAsync(held.uri, { mimeType: file.type, dialogTitle: file.name });
    return;
  }
  const bytes = await new File(held.uri).bytes();
  if (bytesIntoKnown(bytes, file)) return;
  const folder = await pickedFolder();
  if (folder !== null) bytesInto(folder, bytes, file);
}

export async function saveChatFile(blob: Blob, file: ChatFile): Promise<void> {
  if (Platform.OS === 'android') {
    await saveOnAndroid(blob, file);
    return;
  }
  const saved = await cached(blob, file);
  await shareAsync(saved.uri, { mimeType: file.type, dialogTitle: file.name });
}
