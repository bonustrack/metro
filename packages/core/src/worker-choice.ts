export const WORKER_SCOPE_HEADER = 'x-metro-worker-scope';
export const WORKER_MODELS_PATH = '/v1/worker-models';
export const WORKER_TYPE = 'metro-model';
export const WORKER_MODEL = 'metro-worker-choice';
export const WORKER_PREFIX = 'Metro model: ';

const CHOICE = /^[a-z]+:[!-~]{1,256}$/;

export function workerChoice(prompt: unknown): string | null {
  if (typeof prompt !== 'string' || !prompt.startsWith(WORKER_PREFIX)) return null;
  const end = prompt.indexOf('\n');
  const id = prompt.slice(WORKER_PREFIX.length, end < 0 ? undefined : end).trim();
  return CHOICE.test(id) ? id : null;
}
