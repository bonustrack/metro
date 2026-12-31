import { type ReactNode, useEffect, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { Video } from '@stage-labs/kit/react-native/video';
import { UNSHOWN, ViewerFrame, ZoomedImage, type ViewerSpace } from './ImageViewer.js';
import { pauseAudio } from '../../lib/audio-stage.js';
import type { PickedFile } from '../../lib/chat-files.js';
import { pickedImages, type PickedImage } from '../../lib/chat-gallery.js';
import type { Size } from '../../lib/image-zoom.js';

const WIDE = 16 / 9;

function PickedVideo({ image, area }: { image: PickedImage; area: Size }): ReactNode {
  const [ratio, setRatio] = useState(WIDE);
  useEffect(pauseAudio, []);
  return (
    <Column width={Math.min(area.width, area.height * ratio)}>
      <Video url={image.uri} aspectRatio={ratio} fit="contain" onVideoSize={(size) => { setRatio(size.width / size.height); }} accessibility={{ label: image.name }} />
    </Column>
  );
}

function Shown({ image, ...space }: { image: PickedImage } & ViewerSpace): ReactNode {
  const [broken, setBroken] = useState(false);
  const still = broken ? <Text size="sm" color="secondary">{UNSHOWN}</Text> : null;
  return <ZoomedImage uri={image.video ? null : image.uri} name={image.name} instead={image.video ? <PickedVideo image={image} area={space.area} /> : still} onBroken={() => { setBroken(true); }} {...space} />;
}

interface PickedViewerProps {
  files: readonly PickedFile[];
  opened: string | null;
  onOpen: (key: string | null) => void;
}

export function PickedViewer({ files, opened, onOpen }: PickedViewerProps): ReactNode {
  const images = pickedImages(files);
  const shown = images.find((image) => image.file.id === opened);
  if (shown === undefined) return null;
  return (
    <ViewerFrame images={images} shown={shown} onShow={onOpen} onClose={() => { onOpen(null); }}>
      {(space) => <Shown image={shown} {...space} />}
    </ViewerFrame>
  );
}
