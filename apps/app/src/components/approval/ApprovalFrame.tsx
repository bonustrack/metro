import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import { currentServer } from '@metro-labs/client/auth/daemon';
import type { Selection } from '@metro-labs/client/selection';
import { AgentAvatar } from '../AgentAvatar.js';
import { PageScroll } from '../PageScroll.js';
import { Readable } from '../ui/Layout.js';
import { RoundButton } from '../ui/RoundButton.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { useIsNarrow } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { useServersQuery } from '../../lib/queries.js';

const TOP_WIDE = 64;
const TOP_NARROW = 16;
const BOTTOM = 64;

export interface ApprovalOwner {
  name: string;
  seed: string;
  src: string | null;
  home: Selection;
  runs: string;
}

function useApprovalAgent(): { name: string; server: Server | undefined } {
  const servers = useServersQuery().data;
  const server = servers?.find((one) => one.id === currentServer()?.id);
  return { name: server === undefined ? 'The agent' : serverLabel(server), server };
}

export function useAgentOwner(project: string): ApprovalOwner {
  const { name, server } = useApprovalAgent();
  return { name, seed: server?.id ?? name, src: server?.avatar ?? null, home: { kind: 'home', project }, runs: name };
}

function OwnerLine({ owner }: { owner: ApprovalOwner }): ReactNode {
  return (
    <Row align="center" gap={14}>
      <AgentAvatar seed={owner.seed} src={owner.src} size={AVATAR_SIZE.focus} />
      <Column weight={1} minWidth={0} gap={2}>
        <Text size="md" fontWeight="semibold" numberOfLines={1}>
          {owner.name}
        </Text>
        <Text size="xs" color="secondary" numberOfLines={1}>
          Approval request
        </Text>
      </Column>
      <RoundButton label={`Close, back to ${owner.name}`} icon="close" onPress={() => { go(owner.home); }} />
    </Row>
  );
}

export function ApprovalFrame({ project, children }: { project: string; children: ReactNode }): ReactNode {
  return <ApprovalShell owner={useAgentOwner(project)}>{children}</ApprovalShell>;
}

export function ApprovalShell({ owner, children }: { owner: ApprovalOwner; children: ReactNode }): ReactNode {
  const narrow = useIsNarrow();
  const insets = useSafeAreaInsets();
  return (
    <PageScroll>
      <Column align="center" padding={{ x: narrow ? 20 : 24, top: insets.top + (narrow ? TOP_NARROW : TOP_WIDE), bottom: insets.bottom + BOTTOM }}>
        <Readable gap={narrow ? 28 : 36}>
          <OwnerLine owner={owner} />
          {children}
        </Readable>
      </Column>
    </PageScroll>
  );
}
