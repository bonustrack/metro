import { beforeEach, describe, expect, test } from 'bun:test';
import { audioLoading, audioNow, audioProgress, closeAudio, cycleAudioRate, openAudio, pauseAudio, seekAudio, setAudioControls, showAudioCard, type AudioTrack } from '../src/lib/audio-stage.ts';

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
  test('Play opens the bar alongside the card and both keep the same paused track across pages', () => {
    const leave = showAudioCard('a');
    const file = track('a');
    expect(audioNow()).toBeNull();
    openAudio(file);
    expect(audioNow()?.track).toBe(file);
    at(0);
    expect(audioNow()?.playing).toBe(true);
    at(1000, false);
    leave();
    expect(audioNow()?.track).toBe(file);
    const again = showAudioCard('a');
    expect(audioNow()).toMatchObject({ playing: false, position: 1000 });
    again();
  });

  test('paused private audio closes with its last card', () => {
    const first = showAudioCard('a');
    const second = showAudioCard('a');
    openAudio(track('a', true));
    at(1000, false);
    first();
    expect(audioNow()?.playing).toBe(false);
    second();
    expect(audioNow()).toBeNull();
  });

  test('loading continues but a failed file closes with its card', () => {
    const leave = showAudioCard('a');
    openAudio(track('a'));
    leave();
    expect(audioNow()?.loading).toBe(true);
    const back = showAudioCard('a');
    audioLoading('Failed.');
    back();
    expect(audioNow()).toBeNull();
  });

  test('a private chat takes its audio with it', () => {
    const leave = showAudioCard('a');
    openAudio(track('a', true));
    at(1000);
    leave();
    expect(audioNow()).toBeNull();
  });

  test('seeking to zero keeps the bar, closing clears it even with a card and late progress', () => {
    const leave = showAudioCard('a');
    openAudio(track('a'));
    at(1000);
    at(0, false);
    expect(audioNow()?.playing).toBe(false);
    closeAudio();
    at(9000, false);
    expect(audioNow()).toBeNull();
    leave();
  });

  test('the card and bar cycle the same speed without playing, pausing or seeking', () => {
    const rates: number[] = [];
    const leave = showAudioCard('a');
    const file = track('a');
    openAudio(file);
    setAudioControls({ toggle: () => { throw new Error('Toggled'); }, seek: () => { throw new Error('Sought'); }, setRate: (rate) => rates.push(rate) });
    expect(audioNow()?.rate).toBe(1);
    at(1000);
    cycleAudioRate();
    leave();
    at(2000);
    expect(audioNow()?.rate).toBe(1.25);
    cycleAudioRate();
    expect(audioNow()?.track).toBe(file);
    expect(audioNow()).toMatchObject({ playing: true, position: 2000, rate: 1.5 });
    at(3000, false);
    cycleAudioRate();
    const back = showAudioCard('a');
    expect(audioNow()).toMatchObject({ playing: false, position: 3000, rate: 2 });
    cycleAudioRate();
    cycleAudioRate();
    expect(rates).toEqual([1.25, 1.5, 2, 0.75, 1]);
    back();
  });

  test('the bar seeks in seconds while paused and the card shows the new time and speed', () => {
    const seeks: number[] = [];
    openAudio(track('a'));
    setAudioControls({ toggle: () => undefined, seek: (seconds) => seeks.push(seconds), setRate: () => undefined });
    seekAudio(0.5);
    cycleAudioRate();
    expect(audioNow()?.rate).toBe(1);
    at(1000, false);
    cycleAudioRate();
    seekAudio(-1);
    seekAudio(2);
    seekAudio(Number.NaN);
    seekAudio(0.25);
    const back = showAudioCard('a');
    expect(audioNow()).toMatchObject({ position: 2250, playing: false, rate: 1.25 });
    openAudio(track('b'));
    at(500);
    cycleAudioRate();
    seekAudio(0.5);
    expect(audioNow()).toMatchObject({ position: 500, rate: 1 });
    expect(seeks).toEqual([0, 9, 2.25]);
    back();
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
