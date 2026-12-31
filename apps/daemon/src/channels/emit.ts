import { dropOldest } from '@metro-labs/core/bounded';
import { publishEvent, type MetroEvent } from '@metro-labs/core/events';
import { Line } from '@metro-labs/core/lines';
import { log } from '@metro-labs/core/log';

const SEEN_MAX = 2_000;

export type Emit = (event: MetroEvent) => void;

export function makeEmit(): Emit {
  const seen = new Set<string>();
  return (event) => {
    if (event.messageId !== undefined) {
      const key = `${event.line} ${event.messageId}`;
      if (seen.has(key)) {
        log.debug({ messageId: event.messageId }, 'emit: dropped an event that was already delivered');
        return;
      }
      seen.add(key);
      dropOldest(seen, SEEN_MAX);
    }
    log.info({ station: event.station, connector: Line.parse(event.line)?.path[1], event: event.id }, 'event: received');
    publishEvent(event);
  };
}
