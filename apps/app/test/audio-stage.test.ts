import { beforeEach, describe, expect, test } from 'bun:test';
import { audioAway, audioLoading, audioNow, audioProgress, closeAudio, openAudio, pauseAudio, setAudioControls, showAudioCard, type AudioTrack } from '../src/lib/audio-stage.ts';

const track = (id: string, leaves = false): AudioTrack => ({
  file: { id, name: `${id}.mp3`, type: 'audio/mpeg', size: 10 },
  settled: true,
  source: { host: 'emma.agents.metro.box', chat: 'one', leaves, ticket: () => 'ticket' },
  back: '#/stage/chat/one',
});
const at = (position: number, playing = true): void => {
  audioProgress({ playing, position, duration: 9000 });
};

beforeEach(closeAudio);

describe('the audio that plays across the app', () => {
  test('goes on in the bar when its card leaves, and back in the card', () => {
    const leave = showAudioCard('a');
    openAudio(track('a'));
    at(1000);
    expect(audioAway()).toBe(false);
    leave();
    expect(audioAway()).toBe(true);
    expect(audioNow()?.playing).toBe(true);
    const again = showAudioCard('a');
    expect(audioAway()).toBe(false);
    expect(audioNow()?.position).toBe(1000);
    again();
  });

  test('stays while another card of the same file is shown', () => {
    const first = showAudioCard('a');
    const second = showAudioCard('a');
    openAudio(track('a'));
    at(1000, false);
    first();
    expect(audioAway()).toBe(false);
    expect(audioNow()).not.toBeNull();
    second();
  });

  test('a file still loading goes on, a paused or failed one closes with its card', () => {
    let leave = showAudioCard('a');
    openAudio(track('a'));
    leave();
    expect(audioNow()?.loading).toBe(true);
    leave = showAudioCard('a');
    at(1000, false);
    leave();
    expect(audioNow()).toBeNull();
    leave = showAudioCard('a');
    openAudio(track('a'));
    audioLoading('Failed.');
    leave();
    expect(audioNow()).toBeNull();
  });

  test('a private chat takes its audio with it', () => {
    const leave = showAudioCard('a');
    openAudio(track('a', true));
    at(1000);
    leave();
    expect(audioNow()).toBeNull();
  });

  test('its end closes the bar but not the card, and a pause closes neither', () => {
    openAudio(track('a'));
    at(1000);
    at(1200, false);
    expect(audioNow()?.playing).toBe(false);
    at(1300);
    at(0, false);
    expect(audioNow()).toBeNull();
    const leave = showAudioCard('a');
    openAudio(track('a'));
    at(1000);
    at(0, false);
    expect(audioNow()?.position).toBe(0);
    leave();
  });

  test('a video pauses it only while it plays', () => {
    let toggles = 0;
    openAudio(track('a'));
    setAudioControls({ toggle: () => { toggles += 1; }, seek: () => undefined });
    pauseAudio();
    expect(toggles).toBe(0);
    at(1000);
    pauseAudio();
    expect(toggles).toBe(1);
  });
});
