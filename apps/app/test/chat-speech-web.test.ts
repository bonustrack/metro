import { afterEach, describe, expect, test } from 'bun:test';

interface MockResultEvent {
  results: { isFinal: boolean; 0: { transcript: string } }[];
}

interface MockErrorEvent {
  error: string;
}

interface FakeRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally: boolean;
  onresult: ((event: MockResultEvent) => void) | null;
  onerror: ((event: MockErrorEvent) => void) | null;
  onend: (() => void) | null;
  started: boolean;
  stopped: boolean;
  aborted: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

const originalWindow = globalThis.window;
const originalNavigator = globalThis.navigator;

function setBrowserGlobals(win: unknown, nav: unknown): void {
  Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
}

function loadFreshSpeechWeb(tag: string): Promise<typeof import('../src/lib/chat-speech.web.ts')> {
  return import(`../src/lib/chat-speech.web.ts?case=${tag}`);
}

afterEach(() => {
  setBrowserGlobals(originalWindow, originalNavigator);
});

describe('web local speech detection and session lifecycle', () => {
  test('returns null when browser has only legacy cloud SpeechRecognition without local APIs', async () => {
    class CloudOnly {}
    setBrowserGlobals({ isSecureContext: true, SpeechRecognition: CloudOnly }, { languages: ['en-US'], language: 'en-US' });
    const mod = await loadFreshSpeechWeb('cloud-only');
    expect(await mod.detectLocalSpeech()).toBeNull();
  });

  test('returns null when on-device availability is unavailable for every candidate language', async () => {
    class LocalUnavailable {
      processLocally = false;
      static available = async (): Promise<'unavailable'> => 'unavailable';
      static install = async (): Promise<boolean> => false;
    }
    setBrowserGlobals({ isSecureContext: true, SpeechRecognition: LocalUnavailable }, { languages: ['en-US'], language: 'en-US' });
    const mod = await loadFreshSpeechWeb('unavailable');
    expect(await mod.detectLocalSpeech()).toBeNull();
  });

  test('detects local languages, installs on demand, streams interim and final text, and auto-restarts across pauses', async () => {
    const instances: FakeRecognition[] = [];
    const installCalls: { langs: string[]; processLocally: boolean }[] = [];

    class FakeLocalSpeech implements FakeRecognition {
      lang = '';
      continuous = false;
      interimResults = false;
      processLocally = false;
      onresult: ((event: MockResultEvent) => void) | null = null;
      onerror: ((event: MockErrorEvent) => void) | null = null;
      onend: (() => void) | null = null;
      started = false;
      stopped = false;
      aborted = false;

      constructor() {
        instances.push(this);
      }

      start(): void {
        this.started = true;
      }

      stop(): void {
        this.stopped = true;
      }

      abort(): void {
        this.aborted = true;
      }

      static async available(opts: { langs: string[]; processLocally: boolean }): Promise<'available' | 'downloadable' | 'unavailable'> {
        if (!opts.processLocally) return 'unavailable';
        if (opts.langs[0] === 'fr-FR') return 'downloadable';
        if (opts.langs[0] === 'en-GB') return 'downloadable';
        if (opts.langs[0] === 'en-US') return 'available';
        if (opts.langs[0] === 'th-TH' || opts.langs[0] === 'de-DE') return 'downloadable';
        return 'unavailable';
      }

      static async install(opts: { langs: string[]; processLocally: boolean }): Promise<boolean> {
        installCalls.push(opts);
        return opts.processLocally;
      }
    }

    setBrowserGlobals(
      { isSecureContext: true, SpeechRecognition: FakeLocalSpeech },
      { languages: ['fr-CH', 'en-GB'], language: 'fr-CH' },
    );

    const mod = await loadFreshSpeechWeb('full-flow');
    const detected = await mod.detectLocalSpeech();
    expect(detected?.langs).toEqual(['fr-FR', 'en-US', 'de-DE', 'th-TH']);
    expect(detected?.preferredCount).toBe(2);
    expect(detected?.installed.has('en-US')).toBe(true);
    expect(detected?.installed.has('fr-FR')).toBe(false);
    expect(installCalls).toEqual([]);

    const phases: string[] = [];
    const transcripts: { finalText: string; interimText: string }[] = [];
    const errors: string[] = [];
    let ended = 0;

    const session = mod.startLocalSpeech(
      'fr-FR',
      {
        onTranscript: (next) => { transcripts.push(next); },
        onLevels: () => undefined,
        onError: (msg) => { errors.push(msg); },
        onEnd: () => { ended += 1; },
      },
      (phase) => { phases.push(phase); },
    );

    expect(installCalls).toEqual([{ langs: ['fr-FR'], processLocally: true }]);

    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(phases).toEqual(['preparing', 'listening']);
    expect(instances).toHaveLength(1);
    const first = instances[0];
    expect(first?.processLocally).toBe(true);
    expect(first?.continuous).toBe(true);
    expect(first?.interimResults).toBe(true);
    expect(first?.lang).toBe('fr-FR');
    expect(first?.started).toBe(true);

    first?.onresult?.({ results: [{ isFinal: false, 0: { transcript: 'Bonjour' } }] });
    first?.onresult?.({ results: [{ isFinal: true, 0: { transcript: 'Bonjour tout le monde' } }] });
    expect(transcripts).toEqual([
      { finalText: '', interimText: 'Bonjour' },
      { finalText: 'Bonjour tout le monde', interimText: '' },
    ]);

    first?.onend?.();
    await new Promise((resolve) => { setTimeout(resolve, 120); });
    expect(instances).toHaveLength(2);
    const second = instances[1];
    second?.onresult?.({ results: [{ isFinal: false, 0: { transcript: 'comment ça va' } }] });
    expect(transcripts.at(-1)).toEqual({
      finalText: 'Bonjour tout le monde',
      interimText: 'comment ça va',
    });

    session.stop();
    expect(second?.stopped).toBe(true);
    expect(ended).toBe(1);
    expect(errors).toEqual([]);
  });
});
