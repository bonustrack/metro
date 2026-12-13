import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { Animated, StyleSheet, View, type ViewStyle } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE } from '@stage-labs/kit/tokens';
import type { ActivityCall } from '@metro-labs/client/api/connector-activity';
import type { Member } from '@metro-labs/client/api/organization';
import type { Server } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { ConnectorFavicon, ConnectorFaviconSkeleton } from '../ConnectorFavicon.js';
import { RouteLink } from '../RouteLink.js';
import { SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import { callerFace, OWN_ACCESS_WORDS, peopleById, type CallerFace } from '../../lib/activity-callers.js';
import { activityLabel, agoWords, outcomeWords, timingWords } from '../../lib/activity-words.js';
import { NATIVE_DRIVER, SHRINK } from '../../lib/style.js';

const DOT = 8;
const ENTER_MS = 260;
const ENTER_FROM = -10;

const PENDING = { agent: 48, what: 180, raw: 140, outcome: 34, timing: 196 };
const SPREAD = [1, 0.74, 0.88, 0.62, 0.94, 0.8];
const TIMING_SPREAD = [1, 0.96, 0.98, 0.94, 1, 0.97];
const LINE_SCALE = FONT_SIZE.md / FONT_SIZE.xs;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, minHeight: 68, borderBottomWidth: 1 },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
  end: { alignItems: 'flex-end', gap: 2, maxWidth: '40%' },
});

interface RowProps {
  call: ActivityCall;
  face?: CallerFace | undefined;
  now: number;
  technical: boolean;
  fresh: boolean;
  showAgent?: boolean;
}

export function useCallerFaces(servers: readonly Server[], members: readonly Member[] | null): (call: ActivityCall) => CallerFace {
  return useMemo(() => {
    const byId = new Map(servers.map((server) => [server.id, server]));
    const people = peopleById(members ?? []);
    return (call: ActivityCall) => callerFace(call, byId, people);
  }, [servers, members]);
}

function useEntrance(fresh: boolean): Animated.Value {
  const shown = useRef(new Animated.Value(fresh ? 0 : 1)).current;
  useEffect(() => {
    if (!fresh) return;
    Animated.timing(shown, { toValue: 1, duration: ENTER_MS, useNativeDriver: NATIVE_DRIVER }).start();
  }, [fresh, shown]);
  return shown;
}

function useRowFrame(): ViewStyle {
  const palette = useKitPalette();
  return StyleSheet.flatten([styles.row, { borderBottomColor: palette.border }]);
}

function Lines({ children }: { children: ReactNode }): ReactNode {
  return (
    <Column weight={1} minWidth={0} gap={2}>
      {children}
    </Column>
  );
}

function WhatFrame({ icon, text, raw }: { icon: ReactNode; text: ReactNode; raw: ReactNode }): ReactNode {
  return (
    <Column gap={2} minWidth={0}>
      <Row align="center" gap={6} minWidth={0}>
        {icon}
        {text}
      </Row>
      {raw}
    </Column>
  );
}

function End({ outcome, timing }: { outcome: ReactNode; timing: ReactNode }): ReactNode {
  return (
    <View style={styles.end}>
      {outcome}
      {timing}
    </View>
  );
}

function Outcome({ call }: { call: ActivityCall }): ReactNode {
  const palette = useKitPalette();
  const words = outcomeWords(call.outcome, call.kind);
  const dot = words.dot === null ? null : StyleSheet.flatten([styles.dot, { backgroundColor: words.dot === 'danger' ? palette.danger : palette.success }]);
  const tone = words.dot === 'danger' ? 'danger' : words.quiet === true ? 'secondary' : undefined;
  return (
    <Row align="center" gap={6}>
      {dot === null ? null : <View style={dot} />}
      <Text size="xs" color={tone} numberOfLines={1}>
        {words.word}
      </Text>
    </Row>
  );
}

const connectorOf = (call: ActivityCall): string => call.connectorName ?? (call.connectorKey === '' ? 'Unknown connector' : call.connectorKey);

function RawName({ call }: { call: ActivityCall }): ReactNode {
  return (
    <Text size="xs" color="secondary" numberOfLines={1}>
      {call.connectorKey === '' ? call.tool : `${call.connectorKey}.${call.tool}`}
    </Text>
  );
}

function What({ call, technical }: { call: ActivityCall; technical: boolean }): ReactNode {
  const connector = connectorOf(call);
  const text = (
    <Text size="xs" color="secondary" numberOfLines={1} style={SHRINK}>
      {`${connector} · ${activityLabel(call)}`}
    </Text>
  );
  return <WhatFrame icon={<ConnectorFavicon name={connector} url={call.connectorUrl ?? ''} size={ICON_SIZE.sm} />} text={text} raw={technical ? <RawName call={call} /> : null} />;
}

function CallerLines({ call, face, technical }: { call: ActivityCall; face: CallerFace; technical: boolean }): ReactNode {
  return (
    <>
      <AgentAvatar seed={face.seed} src={face.src} size={AVATAR_SIZE.list} />
      <Lines>
        <Row align="center" gap={6} minWidth={0}>
          <Text size="md" numberOfLines={1} style={SHRINK}>
            {face.name}
          </Text>
          {face.person ? (
            <Text size="xs" color="secondary" numberOfLines={1}>
              {OWN_ACCESS_WORDS}
            </Text>
          ) : null}
        </Row>
        <What call={call} technical={technical} />
      </Lines>
    </>
  );
}

function ConnectorLines({ call, technical }: { call: ActivityCall; technical: boolean }): ReactNode {
  const connector = connectorOf(call);
  return (
    <>
      <ConnectorFavicon name={connector} url={call.connectorUrl ?? ''} size={ICON_SIZE.lg} />
      <Lines>
        <Text size="md" numberOfLines={1}>
          {`${connector} · ${activityLabel(call)}`}
        </Text>
        {technical ? <RawName call={call} /> : null}
      </Lines>
    </>
  );
}

export function ActivityRow({ call, face, now, technical, fresh, showAgent = true }: RowProps): ReactNode {
  const shown = useEntrance(fresh);
  const frame = useRowFrame();
  const caller = showAgent ? face : undefined;
  const server = caller?.server;
  const motion = { opacity: shown, transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [ENTER_FROM, 0] }) }] };
  const when = technical ? new Date(call.at).toLocaleString() : agoWords(call.at, now);
  const timing = (
    <Text size="xs" color="secondary" numberOfLines={1}>
      {timingWords(call, when)}
    </Text>
  );
  const body = (
    <>
      {caller === undefined ? <ConnectorLines call={call} technical={technical} /> : <CallerLines call={call} face={caller} technical={technical} />}
      <End outcome={<Outcome call={call} />} timing={timing} />
    </>
  );
  return (
    <Animated.View style={motion}>
      {caller === undefined || server === undefined ? (
        <View style={frame}>{body}</View>
      ) : (
        <RouteLink to={routeHash({ kind: 'home', project: server.id })} label={`${caller.name}: ${activityLabel(call)}`} style={frame}>
          {body}
        </RouteLink>
      )}
    </Animated.View>
  );
}

const spread = (base: number, index: number, factors: readonly number[]): number => Math.round(base * (factors[index % factors.length] ?? 1));

function RowSkeleton({ index, showAgent, technical }: { index: number; showAgent: boolean; technical: boolean }): ReactNode {
  const frame = useRowFrame();
  const what = spread(PENDING.what, index, SPREAD);
  const raw = technical ? <SkeletonText size="xs" width={spread(PENDING.raw, index + 2, SPREAD)} /> : null;
  return (
    <View style={frame}>
      {showAgent ? (
        <>
          <SkeletonBlock width={AVATAR_SIZE.list} height={AVATAR_SIZE.list} radius={AVATAR_SIZE.list / 2} />
          <Lines>
            <SkeletonText size="md" width={spread(PENDING.agent, index + 1, SPREAD)} />
            <WhatFrame icon={<ConnectorFaviconSkeleton size={ICON_SIZE.sm} />} text={<SkeletonText size="xs" width={what} />} raw={raw} />
          </Lines>
        </>
      ) : (
        <>
          <ConnectorFaviconSkeleton size={ICON_SIZE.lg} />
          <Lines>
            <SkeletonText size="md" width={Math.round(what * LINE_SCALE)} />
            {raw}
          </Lines>
        </>
      )}
      <End outcome={<SkeletonText size="xs" width={PENDING.outcome} />} timing={<SkeletonText size="xs" width={spread(PENDING.timing, index, TIMING_SPREAD)} />} />
    </View>
  );
}

export function ActivityRowSkeletons({ rows, showAgent = true, technical }: { rows: number; showAgent?: boolean; technical: boolean }): ReactNode {
  return Array.from({ length: rows }, (_, index) => <RowSkeleton key={index} index={index} showAgent={showAgent} technical={technical} />);
}
