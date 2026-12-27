import { type ReactNode, useEffect } from 'react';
import { Keyboard, StyleSheet, View, type ViewProps } from 'react-native';
import { SwipeBack } from '../shell/SwipeBack.js';
import type { AgentFace } from './ChatMessages.js';
import { ChatScroll } from './ChatScroll.js';
import { SidebarBody, type SidebarProps } from './ChatSidebar.js';
import { CenteredSpinner, useSideOpen } from './ChatTop.js';
import { FeedColumn } from './FeedColumn.js';
import { useWorkerAt, WorkerScope } from './WorkerPath.js';
import { WorkerDock, WorkerView, type WorkerStop } from './WorkerView.js';
import { ChatScrollScope } from '../../lib/chat-scroll.js';
import { replyGoing, type LiveTurn } from '../../lib/chat-turn.js';
import { useIsNarrow } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { WEB } from '../../lib/style.js';
import { workerBack, workerLevels, workerUp } from '../../lib/swipe-back.js';
import { useWorkerNav } from '../../lib/worker-nav.js';

const styles = StyleSheet.create({ fill: { flex: 1 }, layer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } });

const SHOWN: ViewProps = {};
const UNDER: ViewProps = { pointerEvents: 'none', accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' };

const turnMayBring = (live: LiveTurn | null): boolean => live !== null && (live.phase === 'idle' || replyGoing(live));

export function WorkerBody({ chat, live, agent }: { chat: string; live: LiveTurn | null; agent: AgentFace }): ReactNode {
  const at = useWorkerAt();
  if (at.current === undefined && (at.pending || turnMayBring(live))) return <CenteredSpinner />;
  return <WorkerView chat={chat} worker={at.current} agent={agent} parent={at.parent} />;
}

export function useWorkerStacked(): boolean {
  const narrow = useIsNarrow();
  return !WEB && narrow;
}

interface LayerProps {
  chat: string;
  top: (sideOpen: boolean, onSide: () => void) => ReactNode;
  agent: AgentFace;
  live: LiveTurn | null;
  stop: WorkerStop | null;
  sidebar: SidebarProps;
}

function WorkerLayer({ level, covered, chat, top, agent, live, stop, sidebar }: LayerProps & { level: string; covered: boolean }): ReactNode {
  const [sideOpen, toggleSide] = useSideOpen(true, level);
  const nav = useWorkerNav(chat);
  const { workers } = sidebar;
  return (
    <View style={styles.layer} {...(covered ? UNDER : SHOWN)}>
      <SwipeBack page={level} onBack={() => { nav.open(workerUp(level)); }}>
        <ChatScrollScope>
          <WorkerScope workers={workers} worker={level}>
            {top(sideOpen, toggleSide)}
            {sideOpen ? (
              <ChatScroll follow={false}>
                <SidebarBody {...sidebar} current={level} />
              </ChatScroll>
            ) : (
              <>
                <ChatScroll follow>
                  <FeedColumn>
                    <WorkerBody chat={chat} live={live} agent={agent} />
                  </FeedColumn>
                </ChatScroll>
                <WorkerDock worker={workers.find((w) => w.id === level)} stop={stop} />
              </>
            )}
          </WorkerScope>
        </ChatScrollScope>
      </SwipeBack>
    </View>
  );
}

export function WorkerStack({ on, worker, children, ...layer }: LayerProps & { on: boolean; worker: string | undefined; children: ReactNode }): ReactNode {
  const levels = on ? workerLevels(worker) : [];
  const covered = levels.length > 0;
  useEffect(() => {
    if (covered) Keyboard.dismiss();
  }, [covered]);
  if (!on) return children;
  return (
    <View style={styles.fill}>
      <View style={styles.fill} {...(covered ? UNDER : SHOWN)}>{children}</View>
      {levels.map((level, at) => <WorkerLayer key={level} level={level} covered={at < levels.length - 1} {...layer} />)}
    </View>
  );
}

export function WorkerSwipe({ chat, worker, children }: { chat: string; worker: string | undefined; children: ReactNode }): ReactNode {
  const stacked = useWorkerStacked();
  if (!stacked || worker === undefined) return children;
  return <SwipeBack page={worker} onBack={() => { go(workerBack(chat, worker)); }}>{children}</SwipeBack>;
}
