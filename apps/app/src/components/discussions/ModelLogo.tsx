import { type ReactNode } from 'react';
import { View } from 'react-native';
import { ConnectorFavicon } from '../ConnectorFavicon.js';
import { NO_SHRINK } from '../../lib/style.js';

export const MODEL_LOGO = 18;

export function ModelLogo({ site, name }: { site: string | null; name: string }): ReactNode {
  if (site === null) return null;
  return (
    <View style={NO_SHRINK}>
      <ConnectorFavicon name={name} url={site} size={MODEL_LOGO} />
    </View>
  );
}
