import type { DictationPhase, LocalSpeechInfo, SpeechSession, SpeechSessionCallbacks } from './chat-dictation.js';

export function cachedLocalSpeech(): LocalSpeechInfo | null {
  return null;
}

export function detectLocalSpeech(): Promise<LocalSpeechInfo | null> {
  return Promise.resolve(null);
}

export const startLocalSpeech: (
  lang: string,
  callbacks: SpeechSessionCallbacks,
  onPhase: (phase: Exclude<DictationPhase, 'idle'>) => void,
) => SpeechSession = () => ({ stop: () => undefined, abort: () => undefined });
