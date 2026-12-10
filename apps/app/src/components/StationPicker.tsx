import { type ReactNode } from 'react';
import { STATION_FORMS, stationLabel } from '@metro-labs/client/api/attach';
import { ConnectorFaviconSkeleton } from './ConnectorFavicon.js';
import { StationIcon } from './StationIcon.js';
import { Rows } from './ui/Group.js';
import { Item, ItemSkeleton } from './ui/Item.js';
import { Skeleton } from './ui/Skeleton.js';
import { ICON_SIZE } from './ui/sizes.js';

const ICON = ICON_SIZE.lg;
const STATIONS_PENDING = [
  { title: 84, line: 108 },
  { title: 96, line: 108 },
  { title: 66, line: 108 },
  { title: 68, line: 136 },
  { title: 78, line: 142 },
  { title: 44, line: 200 },
] as const;

interface StationPickerProps {
  stations: string[];
  hrefOf: (station: string) => string;
}

const lineOf = (station: string): string | undefined => {
  const form = STATION_FORMS[station];
  if (form === undefined) return undefined;
  if (form.interactive) return `Sign in with ${stationLabel(station)}`;
  return form.fields.length === 0 ? 'Metro makes the address for you' : 'Paste its details';
};

export function StationPicker({ stations, hrefOf }: StationPickerProps): ReactNode {
  return (
    <Rows>
      {stations.map((station) => (
        <Item key={station} title={stationLabel(station)} subtitle={lineOf(station)} leading={<StationIcon station={station} size={ICON} />} href={hrefOf(station)} />
      ))}
    </Rows>
  );
}

export function StationPickerSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Rows>
        {STATIONS_PENDING.map((row) => <ItemSkeleton key={row.title} title={row.title} subtitle={row.line} leading={<ConnectorFaviconSkeleton size={ICON} />} chevron />)}
      </Rows>
    </Skeleton>
  );
}
