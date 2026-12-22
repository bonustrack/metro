import { describe, expect, test } from 'bun:test';
import {
  allSpeechLanguageCandidates,
  AUTO_SPEECH_LANG,
  autoSwitchLanguages,
  baseLanguage,
  composeDictation,
  extractSpeechTranscript,
  fallbackWaveformLevels,
  formatElapsed,
  HOLD_FINISH_MS,
  joinSpeech,
  langDisplayName,
  langTriggerLabel,
  nativeSpeechInfo,
  orderSpeechLanguages,
  sampleWaveformLevels,
  shiftWaveformLevel,
  shortLangLabel,
  shouldFinishHold,
  smoothLevels,
  speechErrorMessage,
  speechLanguageCandidates,
  WAVEFORM_BARS,
  WAVEFORM_FLOOR,
} from '../src/lib/chat-dictation.ts';

describe('speech language candidates', () => {
  test('normalizes browser tags, adds canonical on-device regions, deduplicates and falls back to en-US', () => {
    expect(speechLanguageCandidates(['fr_CH', 'en-GB'], 'fr-CH')).toEqual(['fr-CH', 'fr-FR', 'en-GB', 'en-US']);
    expect(speechLanguageCandidates(['ja'], 'ja')).toEqual(['ja', 'ja-JP', 'en-US']);
    expect(speechLanguageCandidates(['', '1234', 'en-us'])).toEqual(['en-US']);
    expect(speechLanguageCandidates([])).toEqual(['en-US']);
  });

  test('appends common languages without duplicating preferred tags and formats display names', () => {
    const all = allSpeechLanguageCandidates(['fr-FR'], 'fr-FR');
    expect(all.slice(0, 2)).toEqual(['fr-FR', 'en-US']);
    expect(all).toContain('de-DE');
    expect(all).toContain('th-TH');
    expect(all.filter((tag) => tag.toLowerCase() === 'fr-fr')).toHaveLength(1);
    expect(baseLanguage('fr_FR')).toBe('fr');
    expect(shortLangLabel('en-US')).toBe('EN');
    expect(shortLangLabel('fr-FR')).toBe('FR');
    expect(langDisplayName('en-US')).toBe('English');
    expect(langDisplayName('fr-FR')).toBe('French');
    expect(langDisplayName('th-TH')).toBe('Thai');
    expect(langDisplayName(AUTO_SPEECH_LANG)).toBe('Auto');
    expect(langTriggerLabel(AUTO_SPEECH_LANG, null)).toBe('Auto');
    expect(langTriggerLabel(AUTO_SPEECH_LANG, 'fr-FR')).toBe('Auto · French');
    expect(langTriggerLabel('en-US', 'fr-FR')).toBe('English');
  });

  test('orders preferred and installed languages first, preferring already-installed regional tags', () => {
    const info = orderSpeechLanguages(
      [
        { lang: 'fr-CH', status: 'downloadable' },
        { lang: 'fr-FR', status: 'available' },
        { lang: 'en-GB', status: 'downloadable' },
        { lang: 'en-US', status: 'available' },
        { lang: 'th-TH', status: 'downloadable' },
        { lang: 'de-DE', status: 'available' },
        { lang: 'es-ES', status: 'downloadable' },
        { lang: 'ja-JP', status: 'unavailable' },
      ],
      ['fr-CH', 'fr-FR', 'en-GB', 'en-US'],
    );
    expect(info?.langs).toEqual(['fr-FR', 'en-US', 'de-DE', 'es-ES', 'th-TH']);
    expect(info?.preferredCount).toBe(3);
    expect(info?.installed).toEqual(new Set(['fr-FR', 'en-US', 'de-DE']));
    expect(orderSpeechLanguages([{ lang: 'en-US', status: 'unavailable' }], ['en-US'])).toBeNull();
  });

  test('normalizes native iOS and Android locales, favoring preferred, installed and default regional tags', () => {
    const info = nativeSpeechInfo(
      ['en_AU', 'en_US', 'fr_BE', 'fr_FR', 'es_419', 'es_ES', 'de_DE'],
      ['en_US', 'fr_FR'],
      ['fr-FR', 'en-US'],
    );
    expect(info?.langs).toEqual(['fr-FR', 'en-US', 'de-DE', 'es-ES']);
    expect(info?.preferredCount).toBe(2);
    expect(info?.installed).toEqual(new Set(['en-US', 'fr-FR']));
    expect(info?.autoDetect).toBe(false);
    expect(autoSwitchLanguages(info)).toEqual([]);

    const autoInfo = nativeSpeechInfo(
      ['en_US', 'fr_FR', 'de_DE'],
      ['en_US', 'fr_FR'],
      ['fr-FR', 'en-US'],
      true,
    );
    expect(autoInfo?.autoDetect).toBe(true);
    expect(autoSwitchLanguages(autoInfo)).toEqual(['fr-FR', 'en-US']);

    const singlePack = nativeSpeechInfo(['en_US', 'fr_FR'], ['en_US'], ['en-US'], true);
    expect(singlePack?.autoDetect).toBe(false);
    expect(autoSwitchLanguages(singlePack)).toEqual([]);

    expect(nativeSpeechInfo([], [], ['en-US'], true)).toBeNull();
  });
});

describe('dictation draft composition', () => {
  test('inserts at caret with smart spaces around words and punctuation', () => {
    expect(composeDictation({ text: '', start: 0, end: 0 }, 'hello world')).toEqual({ text: 'hello world', caret: 11 });
    expect(composeDictation({ text: 'Meet here tomorrow', start: 5, end: 9 }, 'there')).toEqual({ text: 'Meet there tomorrow', caret: 10 });
    expect(composeDictation({ text: 'Hello!', start: 5, end: 5 }, 'world')).toEqual({ text: 'Hello world!', caret: 11 });
    expect(composeDictation({ text: 'Hello', start: 5, end: 5 }, '.')).toEqual({ text: 'Hello.', caret: 6 });
    expect(composeDictation({ text: 'Hello ', start: 6, end: 6 }, 'world')).toEqual({ text: 'Hello world', caret: 11 });
  });

  test('clamps out-of-range selections, ignores empty speech and respects max length', () => {
    expect(composeDictation({ text: 'Draft', start: 40, end: 99 }, 'more')).toEqual({ text: 'Draft more', caret: 10 });
    expect(composeDictation({ text: 'Keep', start: 2, end: 2 }, '   ')).toEqual({ text: 'Keep', caret: 2 });
    expect(composeDictation({ text: 'Hi', start: 2, end: 2 }, 'abcdef', 6)).toEqual({ text: 'Hi abc', caret: 6 });
  });

  test('joins final and interim speech cleanly', () => {
    expect(joinSpeech('hello', 'world')).toBe('hello world');
    expect(joinSpeech('hello', ', world')).toBe('hello, world');
    expect(joinSpeech('', 'interim')).toBe('interim');
    expect(joinSpeech('final', '')).toBe('final');
  });
});

describe('transcript extraction', () => {
  test('separates final and interim segments from Web Speech results', () => {
    const results = [
      { isFinal: true, 0: { transcript: 'Ship the' } },
      { isFinal: true, 0: { transcript: 'composer update' } },
      { isFinal: false, 0: { transcript: '  right now ' } },
      { isFinal: false, 0: { transcript: '   ' } },
    ];
    expect(extractSpeechTranscript(results)).toEqual({
      finalText: 'Ship the composer update',
      interimText: 'right now',
    });
  });
});

describe('waveform and timer formatting', () => {
  test('keeps silent audio at the floor and lifts active audio into bounded bars', () => {
    const silent = new Uint8Array(256).fill(128);
    const silentBars = sampleWaveformLevels(silent);
    expect(silentBars).toHaveLength(WAVEFORM_BARS);
    expect(silentBars.every((level) => level === WAVEFORM_FLOOR)).toBe(true);

    const loud = Uint8Array.from({ length: 256 }, (_, index) => (index % 2 === 0 ? 245 : 10));
    const loudBars = sampleWaveformLevels(loud);
    expect(loudBars).toHaveLength(WAVEFORM_BARS);
    expect(loudBars.every((level) => level > 0.7 && level <= 1)).toBe(true);
  });

  test('smooths attack faster than release and generates fallback and volume-shifted waves', () => {
    const up = smoothLevels([0.2, 0.2], [1, 1]);
    const down = smoothLevels([1, 1], [0.2, 0.2]);
    expect(up[0]).toBeGreaterThan(0.65);
    expect(down[0]).toBeGreaterThan(0.7);
    expect(fallbackWaveformLevels(5)).toHaveLength(WAVEFORM_BARS);

    const silentShift = shiftWaveformLevel(Array.from({ length: WAVEFORM_BARS }, () => WAVEFORM_FLOOR), -1);
    expect(silentShift).toHaveLength(WAVEFORM_BARS);
    expect(silentShift.at(-1)).toBe(WAVEFORM_FLOOR);
    const loudShift = shiftWaveformLevel(silentShift, 9);
    expect(loudShift.at(-1)).toBeGreaterThan(0.9);
  });

  test('formats elapsed seconds and maps speech errors', () => {
    expect(formatElapsed(-3)).toBe('0:00');
    expect(formatElapsed(7)).toBe('0:07');
    expect(formatElapsed(65)).toBe('1:05');
    expect(speechErrorMessage('no-speech')).toBeNull();
    expect(speechErrorMessage('speech-timeout')).toBeNull();
    expect(speechErrorMessage('aborted')).toBeNull();
    expect(speechErrorMessage('not-allowed')).toContain('Microphone');
    expect(speechErrorMessage('service-not-allowed')).toContain('On-device');
    expect(speechErrorMessage('interrupted')).toContain('interrupted');
    expect(speechErrorMessage('busy')).toContain('busy');
    expect(speechErrorMessage('unknown-code')).toContain('unexpectedly');
  });

  test('finishes press-and-hold only after the hold threshold while listening', () => {
    expect(shouldFinishHold(HOLD_FINISH_MS - 1, 'listening')).toBe(false);
    expect(shouldFinishHold(HOLD_FINISH_MS, 'listening')).toBe(true);
    expect(shouldFinishHold(HOLD_FINISH_MS + 500, 'preparing')).toBe(false);
    expect(shouldFinishHold(HOLD_FINISH_MS + 500, 'downloading')).toBe(false);
    expect(shouldFinishHold(HOLD_FINISH_MS + 500, 'idle')).toBe(false);
  });
});
