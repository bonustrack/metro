import { useEffect, useState } from 'react';
import { useVideoPlayer, type VideoPlayer } from 'expo-video';
import type { VideoSize } from '@stage-labs/kit/react-native/video';
import { pauseAudio } from './audio-stage.js';
import { logError } from './log.js';

const TICK_SECONDS = 0.25;
const END_SLACK_MS = 100;
const SIZE_PROBE = { maxWidth: 320, maxHeight: 320 };

let current: VideoPlayer | null = null;

function startOnly(player: VideoPlayer): void {
  if (current !== null && current !== player) current.pause();
  current = player;
  pauseAudio();
  player.play();
}

function watchSize(player: VideoPlayer, onVideoSize: (size: VideoSize) => void): () => void {
  let stopped = false;
  let probed = false;
  const report = (size: VideoSize | null | undefined): void => {
    if (!stopped && size && size.width > 0 && size.height > 0) onVideoSize({ width: size.width, height: size.height });
  };
  const probe = (): void => {
    if (probed || stopped || player.status !== 'readyToPlay') return;
    probed = true;
    player
      .generateThumbnailsAsync(0, SIZE_PROBE)
      .then(([frame]) => {
        report(frame);
        frame?.release();
      })
      .catch((err: unknown) => {
        logError('chat video size')(err);
        if (!stopped) report(player.videoTrack?.size);
      });
  };
  const ready = player.addListener('statusChange', probe);
  probe();
  return () => {
    stopped = true;
    ready.remove();
  };
}

export interface VideoPlayback {
  player: VideoPlayer;
  playing: boolean;
  position: number;
  duration: number;
  problem: string | null;
  toggle: () => void;
  seek: (fraction: number) => void;
}

export function useVideoPlayback(uri: string, onVideoSize: (size: VideoSize) => void): VideoPlayback {
  const player = useVideoPlayer({ uri }, (made) => {
    made.timeUpdateEventInterval = TICK_SECONDS;
  });
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => watchSize(player, onVideoSize), [player, onVideoSize]);
  useEffect(() => {
    const read = (): void => {
      if (player.duration > 0) setDuration(player.duration * 1000);
    };
    const subs = [
      player.addListener('playingChange', ({ isPlaying }) => { setPlaying(isPlaying); }),
      player.addListener('timeUpdate', ({ currentTime }) => { setPosition(currentTime * 1000); }),
      player.addListener('statusChange', ({ status, error }) => {
        read();
        if (status === 'error') {
          logError('chat video')(new Error(error?.message ?? 'The video stopped.'));
          setProblem(error?.message ?? 'This video could not be played.');
        } else if (status === 'readyToPlay') setProblem(null);
      }),
    ];
    read();
    return () => {
      for (const sub of subs) sub.remove();
      if (current === player) current = null;
    };
  }, [player]);
  const toggle = (): void => {
    if (player.playing) {
      player.pause();
      return;
    }
    if (player.status === 'error') {
      player.replaceAsync({ uri }).then(() => { startOnly(player); }).catch(logError('chat video'));
      return;
    }
    if (duration > 0 && player.currentTime * 1000 >= duration - END_SLACK_MS) player.currentTime = 0;
    startOnly(player);
  };
  const seek = (fraction: number): void => {
    player.currentTime = (fraction * duration) / 1000;
    setPosition(fraction * duration);
  };
  return { player, playing, position, duration, problem, toggle, seek };
}
