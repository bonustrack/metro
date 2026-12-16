import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueries } from '@tanstack/react-query';
import type { SentModel } from '@metro-labs/core/chat';
import { PROVIDERS, type Provider } from '@metro-labs/client/api/model';
import { modelSite } from '@metro-labs/client/api/providers';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { MODEL_LOGO, ModelLogo } from './ModelLogo.js';
import { listQuery, useOrgModelsQuery } from '../../lib/model-queries.js';
import { NO_SHRINK, SHRINK } from '../../lib/style.js';

export type ModelProviders = ReadonlyMap<string, string>;

const styles = StyleSheet.create({ logo: { width: MODEL_LOGO, height: MODEL_LOGO, flexShrink: 0 } });

interface Listed {
  provider: Provider | undefined;
  pending: boolean;
}

function useListedProvider(model: string, wanted: boolean): Listed {
  const org = useOrgModelsQuery();
  const connections = org.data?.connections ?? [];
  const lists = useQueries({ queries: connections.map((one) => ({ ...listQuery(one.id), enabled: wanted })) });
  const provider = connections.find((_, at) => lists[at]?.data?.some((option) => option.id === model) === true)?.provider;
  return { provider, pending: wanted && provider === undefined && (org.isPending || lists.some((list) => list.isPending)) };
}

function Side({ model, providers }: { model: SentModel; providers: ModelProviders }): ReactNode {
  const named = model.provider ?? providers.get(model.id);
  const known = PROVIDERS.find((one) => one.id === named)?.id;
  const listed = useListedProvider(model.id, known === undefined && modelSite(model.id, undefined) === null);
  return (
    <Row align="center" gap={6} style={SHRINK}>
      {listed.pending ? <View style={styles.logo} /> : <ModelLogo site={modelSite(model.id, known ?? listed.provider)} name={model.name} />}
      <Text size="xs" numberOfLines={1} style={SHRINK}>{model.name}</Text>
    </Row>
  );
}

export function ModelSwitchLine({ from, to, providers }: { from: SentModel; to: SentModel; providers: ModelProviders }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row accessible accessibilityLabel={`Model switched from ${from.name} to ${to.name}.`} justify="center" align="center" gap={8} padding={{ x: 12 }}>
      <Side model={from} providers={providers} />
      <Row style={NO_SHRINK}>
        <Icon name="arrowRight" size={ICON_SIZE.sm} color={palette.sub} />
      </Row>
      <Side model={to} providers={providers} />
    </Row>
  );
}
