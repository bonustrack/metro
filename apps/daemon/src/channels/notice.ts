import { mintId, type MetroEvent } from '@metro-labs/core/events';
import { asLine, Line } from '@metro-labs/core/lines';

const NOTICE_FROM = 'metro://metro';
const NOTICE_SOURCE = 'metro';

export function metroNotice(line: string, text: string): MetroEvent {
  return {
    id: mintId(),
    ts: new Date().toISOString(),
    station: Line.station(line) ?? '',
    line: asLine(line),
    from: asLine(NOTICE_FROM),
    to: asLine(line),
    text,
    event: { type: 'system', source: NOTICE_SOURCE },
  };
}

export const isMetroNotice = (event: MetroEvent): boolean => event.from === NOTICE_FROM && event.event?.source === NOTICE_SOURCE;
