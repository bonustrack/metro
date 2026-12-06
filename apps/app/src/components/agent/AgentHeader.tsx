import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { serverLabel, type BoxServer } from '@metro-labs/client/api/servers';
import type { Selection } from '@metro-labs/client/selection';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { AvatarDot } from '../ui/AvatarDot.js';
import { PageHeader } from '../ui/PageHeader.js';
import { SkeletonLine } from '../ui/RowsSkeleton.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import { AgentMenu } from './AgentMenu.js';
import { useSectionCrumbs } from '../shell/section-crumbs.js';
import { healthFix } from '../../lib/agent-health.js';
import type { AgentLine } from '../../lib/agent-line.js';
import { useAgentRows } from '../../lib/agent-rows.js';
import { useClaudeSessionQuery, useServerStatus } from '../../lib/queries.js';
import { useIsNarrow } from '../../lib/media.js';
import { SHRINK } from '../../lib/style.js';

const BACK = ICON_SIZE.lg;
const SELF = { alignSelf: 'flex-start', maxWidth: '100%' } as const;
const STATUS_PENDING = 200;

function Status({ agentLine, fix }: { agentLine: AgentLine | undefined; fix: Selection | undefined }): ReactNode {
  if (agentLine?.pending === true) return <SkeletonLine width={STATUS_PENDING} />;
  const text = agentLine?.text ?? 'Checking…';
  const line = (
    <Text size="xs" color="secondary" numberOfLines={1}>
      {text}
    </Text>
  );
  if (fix === undefined) return line;
  return (
    <RouteLink to={routeHash(fix)} label={text} style={SELF}>
      {line}
    </RouteLink>
  );
}

function CompactHeader({ server, avatar, status, tabs }: { server: BoxServer; avatar: ReactNode; status: ReactNode; tabs: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column gap={20}>
      <Row align="center" gap={12}>
        <RouteLink to={routeHash({ kind: 'servers' })} label="All agents">
          <Icon name="arrowLeft" size={BACK} color={palette.link} />
        </RouteLink>
        {avatar}
        <Column weight={1} minWidth={0} gap={2}>
          <Text accessibilityRole="header" size="md" fontWeight="semibold" numberOfLines={1} style={SHRINK}>
            {serverLabel(server)}
          </Text>
          {status}
        </Column>
        <AgentMenu server={server} />
      </Row>
      {tabs}
    </Column>
  );
}

export function AgentHeader({ server, project, tabs }: { server: BoxServer; project: string; tabs: ReactNode }): ReactNode {
  const narrow = useIsNarrow();
  const status = useServerStatus(server.host);
  const session = useClaudeSessionQuery();
  const row = useAgentRows([server])[0];
  const crumbs = useSectionCrumbs('agents', serverLabel(server));
  const avatar = (
    <AvatarDot dot={row?.line.dot ?? null}>
      <AgentAvatar seed={server.host} src={server.avatar} size={narrow ? AVATAR_SIZE.list : AVATAR_SIZE.header} />
    </AvatarDot>
  );
  const line = <Status agentLine={row?.line} fix={healthFix(status.data?.state, session.data, project, row?.trouble ?? null)} />;
  if (narrow) return <CompactHeader server={server} avatar={avatar} status={line} tabs={tabs} />;
  return <PageHeader crumbs={crumbs} title={serverLabel(server)} subtitle={line} leading={avatar} action={<AgentMenu server={server} />} tabs={tabs} />;
}
