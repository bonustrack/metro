import { type ReactNode, useEffect } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { AuthError, StoppedError } from '@metro-labs/client/api/client';
import { type BoxServer } from '@metro-labs/client/api/servers';
import { baseFromSegment, currentServer, daemonBase, daemonHost, storeDaemon, storeServerId } from '@metro-labs/client/auth/daemon';
import { selectionProject, type Selection } from '@metro-labs/client/selection';
import { AgentPanel } from '../AgentPanel.js';
import { Notice } from '../Notice.js';
import { OfflinePanel, worksOffline } from '../Offline.js';
import { StoppedNotice } from '../StoppedNotice.js';
import { TerminalPage } from '../Terminal.js';
import { ApprovalFrame } from '../approval/ApprovalFrame.js';
import { Tabbed } from '../tabbed.js';
import { AgentHeader } from './AgentHeader.js';
import { AgentSubPages, AgentTabs } from './AgentTabs.js';
import { isDeepPage, isPageRoot } from '../../lib/agent-tabs.js';
import { useAutoEnroll } from '../../lib/auto-enroll.js';
import { isFocusPage } from '../../lib/focus-pages.js';
import { useIsNarrow } from '../../lib/media.js';
import { useServerStatus, useSessionQuery } from '../../lib/queries.js';
import { noteTitle } from '../../lib/title.js';
import { belowBanner, webOnly } from '../../lib/style.js';

const STICKY = webOnly({ position: 'sticky', top: belowBanner(), zIndex: 3 });

interface AgentScreenProps {
  server: BoxServer;
  selection: Selection;
  onLock: () => void;
}

function useRememberAgent(selection: Selection): void {
  const routed = selectionProject(selection);
  useEffect(() => {
    const server = currentServer();
    if (routed === null || server === null || server.host === null) return;
    storeServerId(server.id);
    storeDaemon(baseFromSegment(server.host));
  }, [routed]);
}

function AgentDetail({ server, selection, children }: { server: BoxServer; selection: Selection; children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  const narrow = useIsNarrow();
  const project = selectionProject(selection) ?? server.id;
  const top = narrow ? null : { backgroundColor: palette.bg };
  return (
    <Column gap={24}>
      <Column style={narrow ? undefined : [STICKY, top]}>
        <AgentHeader server={server} project={project} tabs={<AgentTabs selection={selection} project={project} />} />
      </Column>
      <AgentSubPages selection={selection} project={project} />
      <Tabbed.Provider value={isPageRoot(selection)}>{children}</Tabbed.Provider>
    </Column>
  );
}

function useBoxState(): { error: Error | null; retry: () => void } {
  const { data: subject, error, refetch } = useSessionQuery();
  useEffect(() => {
    if (subject === undefined) noteTitle(null);
  }, [subject]);
  const retry = (): void => {
    refetch().catch(() => undefined);
  };
  return { error, retry };
}

function blocked(error: Error | null, stopped: boolean, retry: () => void, onLock: () => void): ReactNode {
  if (error instanceof AuthError && error.refused)
    return <Notice text={`${daemonHost(daemonBase())} refused this account: ${error.message}`} onRetry={onLock} retryLabel="Log in with another account" />;
  if (stopped || error instanceof StoppedError) return <StoppedNotice onStarted={retry} />;
  return null;
}

function replacement(selection: Selection, error: Error | null, stopped: boolean, retry: () => void, onLock: () => void): ReactNode {
  const notice = blocked(error, stopped, retry, onLock);
  if (notice !== null || error === null) return notice;
  return selection.kind === 'terminal' || !worksOffline(selection.kind) ? <OfflinePanel onRetry={retry} /> : null;
}

function focusPage(selection: Selection, replaced: ReactNode): ReactNode {
  if (selection.kind === 'approval' && replaced !== null) return <ApprovalFrame project={selection.project}>{replaced}</ApprovalFrame>;
  return replaced ?? <AgentPanel selection={selection} />;
}

export function AgentScreen({ server, selection, onLock }: AgentScreenProps): ReactNode {
  const { error, retry } = useBoxState();
  const stopped = useServerStatus(server.host).data?.state === 'stopped';
  useRememberAgent(selection);
  useAutoEnroll(server);
  const replaced = replacement(selection, error, stopped, retry, onLock);
  if (selection.kind === 'terminal') return replaced ?? <TerminalPage />;
  if (isFocusPage(selection)) return focusPage(selection, replaced);
  if (replaced === null && isDeepPage(selection)) return <AgentPanel selection={selection} />;
  return (
    <AgentDetail server={server} selection={selection}>
      {replaced ?? <AgentPanel selection={selection} />}
    </AgentDetail>
  );
}
