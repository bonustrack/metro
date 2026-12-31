import { type ReactNode, useEffect } from 'react';
import { useAudioPlayer } from 'expo-audio';
import { ChatFileContext, fileProblem, useFileHeld } from './chat-file-read.js';
import { audioLoading, audioProgress, closeAudio, setAudioControls, useAudioTrack, type AudioTrack } from '../../lib/audio-stage.js';
import { usePlayUri } from '../../lib/chat-file-view.js';
import { logError } from '../../lib/log.js';

const UNREAD = 'The file could not be read.';

function Player({ uri }: { uri: string }): ReactNode {
  const player = useAudioPlayer(uri, { updateInterval: 250 });
  useEffect(() => {
    const seek = (seconds: number): void => {
      player.seekTo(seconds).catch(logError('chat audio'));
    };
    const sub = player.addListener('playbackStatusUpdate', (status) => {
      if (status.error) {
        audioLoading(UNREAD);
        return;
      }
      if (status.didJustFinish) {
        closeAudio();
        return;
      }
      if (!status.isLoaded) return;
      const duration = Number.isFinite(status.duration) ? Math.round(status.duration * 1000) : 0;
      audioProgress({ playing: status.playing || player.playing, position: Math.round(status.currentTime * 1000), duration });
    });
    setAudioControls({
      toggle: () => {
        if (player.playing) player.pause();
        else player.play();
      },
      seek,
      setRate: (rate) => { player.setPlaybackRate(rate, 'high'); },
    });
    player.play();
    return () => { sub.remove(); };
  }, [player]);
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
