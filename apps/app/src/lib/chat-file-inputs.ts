import type { ChatFileInput } from '@metro-labs/client/api/chats';
import { fileInputOf, isInlineImage, type PickedFile } from './chat-files.js';
import { logError } from './log.js';

const MEASURE_MS = 1_000;

async function inputOf(file: PickedFile): Promise<ChatFileInput> {
  const input = fileInputOf(file);
  if (file.preview === null || !isInlineImage(file.type)) return input;
  const late = new Promise<null>((resolve) => { setTimeout(resolve, MEASURE_MS, null); });
  try {
    const { getImageSize } = await import('@stage-labs/kit/react-native/image');
    const size = await Promise.race([getImageSize(file.preview), late]);
    return size === null ? input : { ...input, width: Math.round(size.width), height: Math.round(size.height) };
  } catch (err) {
    logError('picked image size')(err);
    return input;
  }
}

export const fileInputsOf = (files: readonly PickedFile[]): Promise<ChatFileInput[]> => Promise.all(files.map(inputOf));
