import { type ReactNode, useEffect, useRef } from 'react';
import { useAudioPlayback } from '@stage-labs/kit/react-native/audio-player';
import { ChatFileContext, fileProblem, useFileHeld } from './chat-file-read.js';
import { audioLoading, audioProgress, closeAudio, setAudioControls, useAudioTrack, type AudioTrack } from '../../lib/audio-stage.js';
import { usePlayUri } from '../../lib/chat-file-view.js';
import { logError } from '../../lib/log.js';

const UNREAD = 'The file could not be read.';

function Player({ uri }: { uri: string }): ReactNode {
  const { playing, position, duration, toggle, seek } = useAudioPlayback(uri, { preload: true });
  const start = useRef(toggle);
  useEffect(() => {
    start.current().catch(logError('chat audio'));
  }, []);
  useEffect(() => {
    setAudioControls({ toggle: () => { toggle().catch(logError('chat audio')); }, seek });
  });
  useEffect(() => {
    audioProgress({ playing, position, duration });
  }, [playing, position, duration]);
  return null;
}

function Loader({ track }: { track: AudioTrack }): ReactNode {
  const { data, error, refetch } = useFileHeld(track.file, true, track.settled);
  const uri = usePlayUri(data, track.file);
  const failure = data === undefined ? error : null;
  const problem = failure !== null ? fileProblem(failure, track.settled, null) : uri === null ? UNREAD : null;
  const ready = typeof uri === 'string';
  useEffect(() => {
    if (ready) return;
    audioLoading(problem);
    setAudioControls({
      toggle: () => {
        if (problem === null) return;
        audioLoading(null);
        refetch().then(({ error: again }) => { if (again !== null) audioLoading(fileProblem(again, track.settled, null)); }).catch(logError('chat audio'));
      },
      seek: () => undefined,
    });
  }, [ready, problem, refetch, track.settled]);
  return ready ? <Player uri={uri} /> : null;
}

export function AudioStage(): ReactNode {
  const track = useAudioTrack();
  useEffect(() => closeAudio, []);
  if (track === null) return null;
  return (
    <ChatFileContext.Provider value={track.source}>
      <Loader key={track.file.id} track={track} />
    </ChatFileContext.Provider>
  );
}
