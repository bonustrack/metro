import { log } from '@metro-labs/core/log';
import { failureText, isNotMigrated } from '@metro-labs/connectors/db/errors';

export function startQuietLoop(ms: number, tick: () => Promise<void>, notMigrated: string, failedText: string): () => void {
  let busy = false;
  let quiet = false;
  const failed = (err: unknown): void => {
    if (quiet) return;
    quiet = true;
    if (isNotMigrated(err)) log.warn(notMigrated);
    else log.warn({ err: failureText(err) }, failedText);
  };
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    tick()
      .then(() => {
        quiet = false;
      })
      .catch(failed)
      .finally(() => {
        busy = false;
      });
  }, ms);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}
