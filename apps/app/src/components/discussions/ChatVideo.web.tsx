import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { location } from '@metro-labs/client/platform';
import { leaveVideo, placeVideo, stageVideo, type ChatVideoProps } from '../../lib/video-stage.js';

const UNSEEN = { position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' } as const;

export function ChatVideo({ file, held, ratio, shown, onVideoSize }: ChatVideoProps): ReactNode {
  const slot = useRef<HTMLDivElement>(null);
  const back = useRef(location().hash());
  const id = file.id;
  useEffect(() => {
    stageVideo({ file, held, ratio, back: back.current, onVideoSize });
  }, [file, held, ratio, onVideoSize]);
  useLayoutEffect(() => {
    const element = slot.current;
    if (element === null) return undefined;
    placeVideo(id, element);
    return () => {
      leaveVideo(id, element);
    };
  }, [id]);
  return <div ref={slot} style={shown ? undefined : UNSEEN} />;
}
