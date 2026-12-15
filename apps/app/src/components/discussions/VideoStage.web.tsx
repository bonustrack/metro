import { type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Video } from '@stage-labs/kit/react-native/video';
import { Icon, type IconName } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { usePlayUri } from '../../lib/chat-file-view.js';
import { CORNERS, boxOf, movedSpot, resizedSpot, type Area, type Box, type Corner, type Spot } from '../../lib/floating-box.js';
import { logError } from '../../lib/log.js';
import { useSelection } from '../../lib/route-hash.js';
import { clearStage, closeFloating, setFloatSlot, useStaged, videoEnded, videoStarted, type Staged } from '../../lib/video-stage.js';

const WIDE = 16 / 9;
const SIDE_START = 320;
const EDGE = 24;
const ABOVE_COMPOSER = 136;
const CONTROLS = 56;
const HANDLE = 16;
const REACH = -4;
const SLOP = 4;
const BUTTON = 32;
const GLYPH = 16;
const INSET = 8;
const CHAT_PAGES = new Set(['chat', 'chat-new', 'chat-home']);

const styles = StyleSheet.create({
  button: { position: 'absolute', top: INSET, width: BUTTON, height: BUTTON, borderRadius: BUTTON / 2, alignItems: 'center', justifyContent: 'center' },
  left: { left: INSET },
  right: { right: INSET },
});

const FRAME: CSSProperties = { position: 'fixed', zIndex: 40 };
const HIDDEN: CSSProperties = { display: 'none' };
const DRAG: CSSProperties = { position: 'absolute', top: 0, left: 0, right: 0, bottom: CONTROLS, cursor: 'grab', touchAction: 'none' };
const HANDLES: Record<Corner, CSSProperties> = {
  nw: { position: 'absolute', width: HANDLE, height: HANDLE, touchAction: 'none', top: REACH, left: REACH, cursor: 'nwse-resize' },
  ne: { position: 'absolute', width: HANDLE, height: HANDLE, touchAction: 'none', top: REACH, right: REACH, cursor: 'nesw-resize' },
  sw: { position: 'absolute', width: HANDLE, height: HANDLE, touchAction: 'none', bottom: REACH, left: REACH, cursor: 'nesw-resize' },
  se: { position: 'absolute', width: HANDLE, height: HANDLE, touchAction: 'none', bottom: REACH, right: REACH, cursor: 'nwse-resize' },
};

function Player({ video }: { video: Staged }): ReactNode {
  const frame = useRef<HTMLDivElement>(null);
  const uri = usePlayUri(video.held, video.file);
  const id = video.file.id;
  const playable = typeof uri === 'string';
  useEffect(() => {
    const element = playable ? frame.current?.querySelector('video') : null;
    if (element === null || element === undefined) return undefined;
    const started = (): void => { videoStarted(id); };
    const ended = (): void => { videoEnded(id); };
    element.addEventListener('play', started);
    element.addEventListener('ended', ended);
    return () => {
      element.removeEventListener('play', started);
      element.removeEventListener('ended', ended);
    };
  }, [id, playable]);
  if (!playable) return null;
  return (
    <div ref={frame}>
      <Video url={uri} aspectRatio={video.ratio ?? WIDE} fit="contain" onVideoSize={video.onVideoSize} accessibility={{ label: video.file.name }} />
    </div>
  );
}

type Change = (dx: number, dy: number) => Spot;

function grab(event: ReactPointerEvent, change: Change, put: (spot: Spot) => void, tap?: () => void): void {
  event.preventDefault();
  const { clientX, clientY } = event;
  let travelled = false;
  const move = (now: PointerEvent): void => {
    const dx = now.clientX - clientX;
    const dy = now.clientY - clientY;
    if (!travelled && Math.hypot(dx, dy) < SLOP) return;
    travelled = true;
    put(change(dx, dy));
  };
  const end = (): void => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    if (!travelled) tap?.();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

function Glyph({ name }: { name: IconName }): ReactNode {
  return <Icon name={name} size={GLYPH} color={useKitPalette().link} />;
}

function Buttons({ back }: { back: string }): ReactNode {
  const round = { backgroundColor: useKitPalette().border };
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel="Close the video" onPress={closeFloating} style={[styles.button, styles.left, round]}>
        <Glyph name="close" />
      </Pressable>
      <RouteLink to={back} label="Back to the chat" style={[styles.button, styles.right, round]}>
        <Glyph name="arrowLeft" />
      </RouteLink>
    </>
  );
}

function useBox(ratio: number): { box: Box; area: Area; put: (spot: Spot) => void } {
  const area = useWindowDimensions();
  const raised = CHAT_PAGES.has(useSelection().kind);
  const [spot, put] = useState<Spot | null>(null);
  return { box: boxOf(spot ?? { right: EDGE, bottom: raised ? ABOVE_COMPOSER : EDGE, side: SIDE_START }, ratio, area), area, put };
}

function Floating({ video }: { video: Staged | null }): ReactNode {
  const slot = useRef<HTMLDivElement>(null);
  const { box, area, put } = useBox(video?.ratio ?? WIDE);
  useLayoutEffect(() => {
    setFloatSlot(slot.current);
    return () => {
      setFloatSlot(null);
    };
  }, []);
  const toggle = (): void => {
    const element = slot.current?.querySelector('video');
    if (element === null || element === undefined) return;
    if (element.paused) element.play().catch(logError('video'));
    else element.pause();
  };
  const place: CSSProperties = video === null ? HIDDEN : { ...FRAME, left: box.left, top: box.top, width: box.width, height: box.height };
  return (
    <div style={place}>
      <div ref={slot} />
      <div style={DRAG} onPointerDown={(event) => { grab(event, (dx, dy) => movedSpot(box, dx, dy, area), put, toggle); }} />
      {CORNERS.map((corner) => (
        <div key={corner} style={HANDLES[corner]} onPointerDown={(event) => { grab(event, (dx, dy) => resizedSpot(box, corner, dx, dy, area), put); }} />
      ))}
      {video === null ? null : <Buttons back={video.back} />}
    </div>
  );
}

export function VideoStage(): ReactNode {
  const staged = useStaged();
  useEffect(() => clearStage, []);
  return (
    <>
      {staged.map((video) => createPortal(<Player video={video} />, video.node, video.file.id))}
      <Floating video={staged.find((video) => video.floating) ?? null} />
    </>
  );
}
