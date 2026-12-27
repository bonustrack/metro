import { createContext, Fragment, type ReactNode, useContext, useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { withAlpha } from '@stage-labs/kit/badge';
import { Column } from '@stage-labs/kit/react-native/column';
import { getImageSize, Image } from '@stage-labs/kit/react-native/image';
import { Modal } from '@stage-labs/kit/react-native/modal';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatFile } from '@metro-labs/core/chat';
import { Spinner } from '../Spinner.js';
import { RoundButton } from '../ui/RoundButton.js';
import { ROUND_BUTTON_SIZE } from '../ui/sizes.js';
import { BrokenImage, useImageUri } from './ChatImage.js';
import type { Conversation } from '../../lib/chat-conversation.js';
import { galleryImages, galleryStep, type GalleryImage } from '../../lib/chat-gallery.js';
import { uploadStateOf, useUploads } from '../../lib/chat-uploads.js';
import { useGalleryKeys } from '../../lib/gallery-keys.js';
import { decodeWhole, fitted, type Size } from '../../lib/image-zoom.js';
import { logError } from '../../lib/log.js';
import { useIsTouch } from '../../lib/media.js';
import { useImageZoom, type ImageZoom } from '../../lib/use-image-zoom.js';

const VIEW_PAD = 48;
const EDGE_GAP = 16;
const ARROW_ROOM = 2 * EDGE_GAP + ROUND_BUTTON_SIZE;
const BACKDROP_ALPHA = 0.92;
const UNSHOWN = 'The image could not be shown.';

const styles = StyleSheet.create({
  fill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  over: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', pointerEvents: 'box-none' },
  center: { alignItems: 'center', justifyContent: 'center' },
  edge: { position: 'absolute' },
  hidden: { opacity: 0 },
});

const ChatGalleryContext = createContext<readonly GalleryImage[]>([]);

export function ChatGallery({ talk, children }: { talk: Conversation; children: ReactNode }): ReactNode {
  const images = galleryImages({ messages: talk.shown.messages, live: talk.watched ? talk.reply.live.parts : null, liveAfter: talk.liveAfter, post: talk.post?.parts ?? null });
  return <ChatGalleryContext.Provider value={images}>{children}</ChatGalleryContext.Provider>;
}

interface SurfaceProps {
  touch: boolean;
  gesture: ImageZoom['gesture'];
  onClose: () => void;
  children: ReactNode;
}

function Surface({ touch, gesture, onClose, children }: SurfaceProps): ReactNode {
  const palette = useKitPalette();
  const box = StyleSheet.flatten([styles.fill, { backgroundColor: withAlpha(palette.bg, BACKDROP_ALPHA) }]);
  if (!touch) return <Pressable accessibilityRole="button" accessibilityLabel="Close the image" onPress={onClose} style={box}>{children}</Pressable>;
  return (
    <GestureDetector gesture={gesture}>
      <View style={box}>{children}</View>
    </GestureDetector>
  );
}

const viewArea = (screen: Size, arrows: boolean): Size => ({ width: Math.max(0, screen.width - 2 * (arrows ? ARROW_ROOM : VIEW_PAD)), height: Math.max(0, screen.height - 2 * VIEW_PAD) });

interface Measured {
  uri: string;
  size: Size | null;
}

function useImageSize(uri: string | null): Measured | null {
  const [measured, setMeasured] = useState<Measured | null>(null);
  useEffect(() => {
    if (uri === null) return undefined;
    let live = true;
    getImageSize(uri)
      .then((size) => { if (live) setMeasured({ uri, size }); })
      .catch((err: unknown) => {
        logError('opened image size')(err);
        if (live) setMeasured({ uri, size: null });
      });
    return () => { live = false; };
  }, [uri]);
  return measured?.uri === uri ? measured : null;
}

interface PictureProps {
  image: Measured | null;
  name: string;
  area: Size;
  transform: ImageZoom['transform'];
  onBroken: () => void;
}

function Picture({ image, name, area, transform, onBroken }: PictureProps): ReactNode {
  const [loaded, setLoaded] = useState(false);
  return (
    <Animated.View style={[styles.center, area, { transform }]}>
      {image === null ? null : <Image url={image.uri} description={name} fit="contain" resizeMethod={decodeWhole(image.size) ? 'none' : 'scale'} width={area.width} height={area.height} style={loaded ? undefined : styles.hidden} onLoad={() => { setLoaded(true); }} onError={onBroken} />}
      {loaded ? null : <View style={styles.fill}><Spinner /></View>}
    </Animated.View>
  );
}

interface ShownProps {
  image: GalleryImage;
  opened: string | null;
  screen: Size;
  area: Size;
  touch: boolean;
  onClose: () => void;
  onStep: (delta: number) => void;
}

function Shown({ image, opened, screen, area, touch, onClose, onStep }: ShownProps): ReactNode {
  const read = useImageUri(image.file, image.settled);
  const uploads = useUploads(image.message ?? '');
  const [broken, setBroken] = useState(false);
  const failure = broken ? new Error(UNSHOWN) : opened === null ? read.failure : null;
  const measured = useImageSize(opened ?? read.uri);
  const { gesture, transform } = useImageZoom({ shown: fitted(measured?.size ?? null, area), screen, onClose, onStep });
  const retry = (): void => {
    setBroken(false);
    read.retry();
  };
  return (
    <Fragment>
      <Surface touch={touch} gesture={gesture} onClose={onClose}>
        {failure === null ? <Picture image={measured} name={image.file.name} area={area} transform={transform} onBroken={() => { setBroken(true); }} /> : null}
      </Surface>
      {failure === null ? null : (
        <View style={styles.over}>
          <BrokenImage file={image.file} failure={failure} settled={image.settled} state={uploadStateOf(uploads, image.file.id)} onRetry={retry} />
        </View>
      )}
    </Fragment>
  );
}

interface ArrowsProps {
  before: GalleryImage | null;
  after: GalleryImage | null;
  onStep: (delta: number) => void;
}

function Arrows({ before, after, onStep }: ArrowsProps): ReactNode {
  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const middle = screen.height / 2 - ROUND_BUTTON_SIZE / 2;
  const left = StyleSheet.flatten([styles.edge, { top: middle, left: insets.left + EDGE_GAP }]);
  const right = StyleSheet.flatten([styles.edge, { top: middle, right: insets.right + EDGE_GAP }]);
  return (
    <Fragment>
      {before === null ? null : <Column style={left}><RoundButton label="Previous image" icon="chevronLeft" onPress={() => { onStep(-1); }} /></Column>}
      {after === null ? null : <Column style={right}><RoundButton label="Next image" icon="chevronRight" onPress={() => { onStep(1); }} /></Column>}
    </Fragment>
  );
}

interface ViewerProps {
  file: ChatFile;
  settled: boolean;
  opened: string;
  onClose: () => void;
}

export function ImageViewer({ file, settled, opened, onClose }: ViewerProps): ReactNode {
  const images = useContext(ChatGalleryContext);
  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const touch = useIsTouch();
  const [shownId, setShownId] = useState(file.id);
  const shown = images.find((image) => image.file.id === shownId) ?? { file, settled, message: null };
  const before = galleryStep(images, shown.file.id, -1);
  const after = galleryStep(images, shown.file.id, 1);
  const step = (delta: number): void => {
    const next = galleryStep(images, shown.file.id, delta);
    if (next !== null) setShownId(next.file.id);
  };
  useGalleryKeys(step);
  const arrows = !touch && (before !== null || after !== null);
  const corner = StyleSheet.flatten([styles.edge, { top: insets.top + EDGE_GAP, right: insets.right + EDGE_GAP }]);
  return (
    <Modal open onClose={onClose} animationType="none" fullBleedPanel gestureRoot>
      <Shown key={shown.file.id} image={shown} opened={shown.file.id === file.id ? opened : null} screen={screen} area={viewArea(screen, arrows)} touch={touch} onClose={onClose} onStep={step} />
      {arrows ? <Arrows before={before} after={after} onStep={step} /> : null}
      <Column style={corner}>
        <RoundButton label="Close" icon="close" onPress={onClose} />
      </Column>
    </Modal>
  );
}
