import { createContext, Fragment, type ReactNode, useContext, useEffect, useState } from 'react';
import { Animated, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { withAlpha } from '@stage-labs/kit/badge';
import { Column } from '@stage-labs/kit/react-native/column';
import { getImageSize, Image } from '@stage-labs/kit/react-native/image';
import { Modal } from '@stage-labs/kit/react-native/modal';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatFile } from '@metro-labs/core/chat';
import { Spinner } from '../Spinner.js';
import { useBannerSpace } from '../shell/OfflineBanner.js';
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
const UNSEEN: Size = { width: 0, height: 0 };
export const UNSHOWN = 'The image could not be shown.';

export interface ViewerSpace {
  screen: Size;
  area: Size;
  onClose: () => void;
  onStep: (delta: number) => void;
}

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
  gesture: ImageZoom['gesture'];
  children: ReactNode;
}

function Surface({ gesture, children }: SurfaceProps): ReactNode {
  const palette = useKitPalette();
  const box = StyleSheet.flatten([styles.fill, { backgroundColor: withAlpha(palette.bg, BACKDROP_ALPHA) }]);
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
  under: string | null;
  name: string;
  area: Size;
  transform: ImageZoom['transform'];
  onBroken: () => void;
}

function Picture({ image, under, name, area, transform, onBroken }: PictureProps): ReactNode {
  const [loaded, setLoaded] = useState(false);
  return (
    <Animated.View style={[styles.center, area, { transform }]}>
      {under === null || loaded ? null : <View style={styles.fill}><Image url={under} fit="contain" width={area.width} height={area.height} /></View>}
      {image === null ? null : <Image url={image.uri} description={name} fit="contain" resizeMethod={decodeWhole(image.size) ? 'none' : 'scale'} width={area.width} height={area.height} style={loaded ? undefined : styles.hidden} onLoad={() => { setLoaded(true); }} onError={onBroken} />}
      {loaded || under !== null ? null : <View style={styles.fill}><Spinner /></View>}
    </Animated.View>
  );
}

interface ZoomedProps extends ViewerSpace {
  uri: string | null;
  under?: string | null;
  name: string;
  instead: ReactNode;
  onBroken: () => void;
}

export function ZoomedImage({ uri, under = null, name, instead, screen, area, onClose, onStep, onBroken }: ZoomedProps): ReactNode {
  const measured = useImageSize(uri);
  const { gesture, transform } = useImageZoom({ shown: instead !== null || measured === null ? UNSEEN : fitted(measured.size, area), screen, onClose, onStep });
  return (
    <Fragment>
      <Surface gesture={gesture}>
        {instead === null ? <Picture image={measured} under={under} name={name} area={area} transform={transform} onBroken={onBroken} /> : null}
      </Surface>
      {instead === null ? null : <View style={styles.over}>{instead}</View>}
    </Fragment>
  );
}

interface ShownProps extends ViewerSpace {
  image: GalleryImage;
}

function Shown({ image, ...space }: ShownProps): ReactNode {
  const read = useImageUri(image.file, image.settled, 'original');
  const small = useImageUri(image.file, image.settled, 'preview');
  const uploads = useUploads(image.message ?? '');
  const [broken, setBroken] = useState(false);
  const failure = broken ? new Error(UNSHOWN) : read.failure;
  const retry = (): void => {
    setBroken(false);
    read.retry();
  };
  const instead = failure === null ? null : <BrokenImage file={image.file} failure={failure} settled={image.settled} state={uploadStateOf(uploads, image.file.id)} onRetry={retry} />;
  return <ZoomedImage uri={read.uri} under={small.uri ?? image.file.preview ?? null} name={image.file.name} instead={instead} onBroken={() => { setBroken(true); }} {...space} />;
}

interface ArrowsProps {
  before: boolean;
  after: boolean;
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
      {before ? <Column style={left}><RoundButton label="Previous" icon="chevronLeft" onPress={() => { onStep(-1); }} /></Column> : null}
      {after ? <Column style={right}><RoundButton label="Next" icon="chevronRight" onPress={() => { onStep(1); }} /></Column> : null}
    </Fragment>
  );
}

interface FrameProps<T> {
  images: readonly T[];
  shown: T;
  onShow: (id: string) => void;
  onClose: () => void;
  children: (space: ViewerSpace) => ReactNode;
}

export function ViewerFrame<T extends { file: { id: string } }>({ images, shown, onShow, onClose, children }: FrameProps<T>): ReactNode {
  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const above = useBannerSpace();
  const touch = useIsTouch();
  const before = galleryStep(images, shown.file.id, -1) !== null;
  const after = galleryStep(images, shown.file.id, 1) !== null;
  const step = (delta: number): void => {
    const next = galleryStep(images, shown.file.id, delta);
    if (next !== null) onShow(next.file.id);
  };
  useGalleryKeys(step);
  const arrows = !touch && (before || after);
  const corner = StyleSheet.flatten([styles.edge, { top: Math.max(insets.top, above) + EDGE_GAP, right: insets.right + EDGE_GAP }]);
  return (
    <Modal open onClose={onClose} animationType="none" fullBleedPanel gestureRoot>
      <Fragment key={shown.file.id}>{children({ screen, area: viewArea(screen, arrows), onClose, onStep: step })}</Fragment>
      {arrows ? <Arrows before={before} after={after} onStep={step} /> : null}
      <Column style={corner}>
        <RoundButton label="Close" icon="close" onPress={onClose} />
      </Column>
    </Modal>
  );
}

interface ViewerProps {
  file: ChatFile;
  settled: boolean;
  onClose: () => void;
}

export function ImageViewer({ file, settled, onClose }: ViewerProps): ReactNode {
  const images = useContext(ChatGalleryContext);
  const [shownId, setShownId] = useState(file.id);
  const shown = images.find((image) => image.file.id === shownId) ?? { file, settled, message: null };
  return (
    <ViewerFrame images={images} shown={shown} onShow={setShownId} onClose={onClose}>
      {(space) => <Shown image={shown} {...space} />}
    </ViewerFrame>
  );
}
