import { ActionSheetIOS, Platform } from 'react-native';
import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { launchImageLibraryAsync, UIImagePickerPreferredAssetRepresentationMode } from 'expo-image-picker';
import { CHAT_FILES_MAX } from '@metro-labs/core/chat';
import { canOpen, pickedFile, type PickedFile } from './chat-files.js';

const fromUri = (uri: string, name: string | null | undefined, type: string | null | undefined, size: number | null | undefined): PickedFile =>
  pickedFile({ name, type, size: size ?? new File(uri).size, preview: (shown, named) => (canOpen(named, shown) ? uri : null), body: () => new File(uri).arrayBuffer() });

async function fromLibrary(): Promise<PickedFile[]> {
  const picked = await launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], allowsMultipleSelection: true, selectionLimit: CHAT_FILES_MAX, quality: 1, preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Compatible });
  return picked.canceled ? [] : picked.assets.map((asset) => fromUri(asset.uri, asset.fileName, asset.mimeType, asset.fileSize));
}

async function fromFiles(): Promise<PickedFile[]> {
  const files = await getDocumentAsync({ type: '*/*', multiple: true, copyToCacheDirectory: true });
  return files.canceled ? [] : files.assets.map((asset) => fromUri(asset.uri, asset.name, asset.mimeType, asset.size));
}

const SOURCES = [fromLibrary, fromFiles];

const asked = (): Promise<PickedFile[]> =>
  new Promise((resolve, reject) => {
    ActionSheetIOS.showActionSheetWithOptions({ options: ['Photos and videos', 'Files', 'Cancel'], cancelButtonIndex: 2 }, (index) => {
      (SOURCES[index]?.() ?? Promise.resolve([])).then(resolve, reject);
    });
  });

export const pickFiles = fromFiles;

export const pickChatFiles = (): Promise<PickedFile[]> => (Platform.OS === 'ios' ? asked() : fromFiles());

export const releasePicked: (file: PickedFile) => void = () => undefined;

export const usePastedFiles: (enabled: boolean, onFiles: (files: PickedFile[]) => void) => void = () => undefined;
