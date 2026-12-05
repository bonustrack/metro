import { errMsg, log } from '@metro-labs/core/log';
import { isNotMigrated } from '@metro-labs/connectors/db/errors';

export interface RecordedRows {
  table: string;
  plural: string;
  one: string;
}

export type QuietWrite = (write: () => Promise<void>) => void;

export function quietWrites(rows: RecordedRows): QuietWrite {
  let quiet = false;
  const failed = (err: unknown): void => {
    if (quiet) return;
    quiet = true;
    if (isNotMigrated(err)) log.warn(`mcp: the ${rows.table} table is not migrated yet, so ${rows.plural} are not recorded until api.metro.box migrates`);
    else log.warn({ err: errMsg(err) }, `mcp: could not record ${rows.one}, later failures stay quiet until one works`);
  };
  const recorded = (): void => {
    if (!quiet) return;
    quiet = false;
    log.info(`mcp: recording ${rows.plural} again`);
  };
  return (write) => {
    write().then(recorded).catch(failed);
  };
}
