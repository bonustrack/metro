import { Fragment, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Badge } from '@stage-labs/kit/react-native/badge';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { fetchModel, type ModelSettings } from '@metro-labs/client/api/model';
import { providerInfo } from '@metro-labs/client/api/providers';
import { baseFromSegment } from '@metro-labs/client/auth/daemon';
import { ConnectorFaviconSkeleton } from '../ConnectorFavicon.js';
import { ProviderLogo } from '../ProviderLogo.js';
import { PassiveTip } from '../Tip.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { chatModelView, mainModelOf, type ChatModelView } from '../../lib/chat-model.js';
import { useConnectionModelsQuery } from '../../lib/model-queries.js';
import { SHRINK } from '../../lib/style.js';

export const controlStyles = StyleSheet.create({ control: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, flexShrink: 1, minWidth: 0 } });

export const LOGO = 16;
const MODEL_PENDING = 112;
export const MODEL_MAX = 260;
export const ZDR_NOTE = 'Zero data retention: the provider keeps no copy of prompts or answers.';

export function ZdrBadge(): ReactNode {
  return <Badge label="ZDR" color="secondary" variant="soft" size="2xs" textSize="3xs" accessibility={{ label: ZDR_NOTE }} />;
}

export function useModelRead(host: string): UseQueryResult<ModelSettings> {
  const base = baseFromSegment(host);
  return useQuery({ queryKey: ['model', base], queryFn: () => fetchModel(base), staleTime: 30_000, retry: false });
}

export function useRouteModel(host: string): ChatModelView {
  const read = useModelRead(host);
  const main = read.data === undefined ? null : mainModelOf(read.data);
  const options = useConnectionModelsQuery(main?.connection);
  return chatModelView({ settings: read.data, failed: read.error !== null, options: options.data, optionsSettled: options.data !== undefined || options.error !== null });
}

export function ModelName({ view }: { view: Exclude<ChatModelView, { kind: 'none' }> }): ReactNode {
  if (view.kind === 'pending')
    return (
      <Fragment>
        <ConnectorFaviconSkeleton size={LOGO} />
        <SkeletonText size="xs" width={MODEL_PENDING} />
      </Fragment>
    );
  return (
    <Fragment>
      <ProviderLogo provider={view.provider === null ? undefined : providerInfo(view.provider)} size={LOGO} />
      <Text size="xs" color="secondary" numberOfLines={1} style={SHRINK} accessibilityLabel={`Model: ${view.label}`}>{view.label}</Text>
      {view.zdr ? <PassiveTip label={ZDR_NOTE}><ZdrBadge /></PassiveTip> : null}
    </Fragment>
  );
}

export function ChatModel({ host }: { host: string }): ReactNode {
  const view = useRouteModel(host);
  if (view.kind === 'none') return null;
  return (
    <Row align="center" gap={8} padding={{ x: 10 }} maxWidth={MODEL_MAX} style={SHRINK}>
      <ModelName view={view} />
    </Row>
  );
}
