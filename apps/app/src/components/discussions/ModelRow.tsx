import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { GatewayWindow } from '@metro-labs/client/api/gateway-usage';
import type { ConnectionRow } from '@metro-labs/client/api/model';
import { modelSite, providerLabel, zdrOn } from '@metro-labs/client/api/providers';
import { Icon, type IconName } from '../Icon.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ROW_PAD } from './MenuParts.js';
import { ModelLogo } from './ModelLogo.js';
import { ZdrBadge } from './ModelName.js';
import type { MenuRow } from '../../lib/chat-model-menu.js';
import { checkedAgo, shownStatus, usedWords, type Availability } from '../../lib/model-availability.js';
import { useIsStacked, useIsTouch } from '../../lib/media.js';
import { NO_SHRINK, SHRINK, WEB } from '../../lib/style.js';
import { hoverColor, warningText } from '../../lib/theme.js';

const ROW_HEIGHT = 60;

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', height: ROW_HEIGHT, paddingRight: ROW_PAD - 6 },
  primary: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', height: ROW_HEIGHT, gap: 10, paddingLeft: ROW_PAD, paddingRight: 6 },
  flexible: { height: 'auto', minHeight: ROW_HEIGHT },
  video: { paddingVertical: 8 },
  factLabel: { maxWidth: '40%' },
  muted: { opacity: 0.65 },
  tool: { width: 30, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  touch: { width: 44, height: 44 },
  check: { width: 30, alignItems: 'center' },
  touchCheck: { width: 44 },
});

function Tool({ icon, label, active, press }: { icon: IconName; label: string; active: boolean; press: () => void }): ReactNode {
  const palette = useKitPalette();
  const [over, hover] = useHover();
  const touch = useIsTouch();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} aria-pressed={active} onPress={press} style={[styles.tool, touch && styles.touch]} {...hover}>
      <Icon name={icon} size={ICON_SIZE.sm} color={over || active ? palette.link : palette.sub} />
    </Pressable>
  );
}

function Fact({ label, value }: { label: string; value?: string | null }): ReactNode {
  if (!value) return null;
  return (
    <Row align="start" justify="spaceBetween" gap={12}>
      <Text size="sm" color="text" style={styles.factLabel}>{label}</Text>
      <Text size="sm" textAlign="end" color="link" style={SHRINK}>{value}</Text>
    </Row>
  );
}

const localTime = (at: number): string => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function reading(w: GatewayWindow, now: number): string {
  const value = w.label === 'Credits' || w.used === null ? null : usedWords(w.used);
  const reset = w.resetAt === null ? null : `Resets ${localTime(Date.parse(w.resetAt))}`;
  return [value, w.detail, reset, checkedAgo(w, now)].filter(Boolean).join(' · ');
}

interface RowInfo {
  row: MenuRow;
  conn: ConnectionRow | undefined;
  state: Availability;
}

function Facts({ row, conn, state, switches, now }: RowInfo & { switches: string | null; now: number }): ReactNode {
  return (
    <Column gap={10} padding={{ x: ROW_PAD, top: 6, bottom: 16 }}>
      <Fact label="Model" value={row.name} />
      {row.name.toLowerCase() === row.id.toLowerCase() ? null : <Fact label="Model ID" value={row.id} />}
      <Fact label="Account" value={conn?.account} />
      <Fact label="Connection" value={conn?.label} />
      <Fact label="Plan" value={conn?.plan} />
      <Fact label="Status" value={state.reason} />
      {state.windows.map((w) => <Fact key={w.label} label={w.label} value={reading(w, now)} />)}
      <Fact label="Next message" value={switches} />
      <Fact label="Context window" value={row.context} />
      {conn === undefined ? null : <Fact label="Zero data retention (ZDR)" value={zdrOn(conn) ? 'On' : 'Not enforced'} />}
      <Fact label="Default model" value={row.main ? 'Yes' : 'No'} />
    </Column>
  );
}

export interface RowActions {
  edit: boolean;
  all: boolean;
  logos: boolean;
  expanded: string | null;
  connections: ConnectionRow[];
  now: number;
  status: (row: MenuRow) => Availability;
  switchOf: (account: string) => string | null;
  onExpand: (id: string | null) => void;
  onPick: (row: MenuRow) => void;
  onStar: (row: MenuRow) => void;
  onOrder: (rows: MenuRow[]) => void;
}

export const rowId = (row: MenuRow): string => `${row.account}/${row.id}`;

interface ToolsProps {
  row: MenuRow;
  visible: boolean;
  disabled: boolean;
  expanded: boolean;
  toggle: () => void;
  star?: (row: MenuRow) => void;
}

function Selection({ selected }: { selected: boolean }): ReactNode {
  const palette = useKitPalette();
  const touch = useIsTouch();
  return <View style={[styles.check, touch && styles.touchCheck]}>{selected ? <Icon name="check" color={palette.link} size={ICON_SIZE.sm} /> : null}</View>;
}

function Tools({ row, visible, expanded, toggle, star, disabled }: ToolsProps): ReactNode {
  if (!visible && !expanded && !disabled) return <Selection selected={row.selected} />;
  return (
    <>
      {visible && star !== undefined ? <Tool label={`${row.favorite ? 'Unstar' : 'Star'} ${row.name}`} icon={row.favorite ? 'starFilled' : 'star'} active={row.favorite} press={() => { star(row); }} /> : null}
      <Tool label={`${expanded ? 'Hide details' : 'Details'} for ${row.name}`} icon={expanded ? 'chevronBottom' : 'dotsVertical'} active={expanded} press={toggle} />
    </>
  );
}

function useLine(expanded: boolean) {
  const frame = useRef<View>(null);
  const [over, hover] = useHover();
  const [focused, focus] = useState(false);
  const touch = useIsTouch();
  useEffect(() => {
    const node = frame.current;
    if (expanded && WEB && node instanceof HTMLElement) node.scrollIntoView({ block: 'nearest' });
  }, [expanded]);
  const onFocus = (): void => { if (WEB) focus(document.activeElement?.matches(':focus-visible') === true); };
  const onBlur = (): void => {
    if (!WEB) return;
    requestAnimationFrame(() => {
      const node = frame.current;
      if (node instanceof HTMLElement && !node.contains(document.activeElement)) focus(false);
    });
  };
  return { active: focused || (!touch && over), frame, onFocus, onBlur, hover };
}

const statusWords = (state: Availability): (string | null)[] => [state.reason ?? state.usage, state.resets, state.checked];

function RowStatus({ state }: { state: Availability }): ReactNode {
  const palette = useKitPalette();
  const status = shownStatus(state);
  if (status === null) return null;
  return <Text size="xs" numberOfLines={1} color={state.warning ? warningText(palette) : palette.text} style={NO_SHRINK}>{status}</Text>;
}

function catalogDetail(row: MenuRow, conn: ConnectionRow | undefined): string {
  if (row.context !== '') return `${row.context} context`;
  if (row.name !== row.id || conn === undefined) return row.id;
  return providerLabel(conn.provider);
}

function accountDetail(row: MenuRow, conn: ConnectionRow | undefined): string {
  if (conn?.account != null && row.from?.endsWith(` · ${conn.account}`) === true) return conn.account;
  return row.from ?? row.id;
}

function RowLogo({ row, state, conn }: RowInfo): ReactNode {
  return <View style={state.reason === null ? undefined : styles.muted}><ModelLogo site={modelSite(row.id, conn?.provider)} name={row.name} /></View>;
}

function RowName({ row, all, logo, state, conn }: RowInfo & { all: boolean; logo: boolean }): ReactNode {
  const touch = useIsTouch();
  const subtitle = all ? catalogDetail(row, conn) : accountDetail(row, conn);
  return (
    <>
      {logo ? <RowLogo row={row} state={state} conn={conn} /> : null}
      <Column weight={1} minWidth={0}>
        <Text size="md" numberOfLines={1} color={state.reason === null ? 'link' : 'text'}>{row.name}</Text>
        <Row align="center" justify="spaceBetween" gap={8}>
          <Text size="xs" numberOfLines={1} color="text" style={SHRINK}>{subtitle}</Text>
          {touch ? <RowStatus state={state} /> : null}
        </Row>
      </Column>
      {!all && conn !== undefined && zdrOn(conn) ? <ZdrBadge /> : null}
      {touch ? null : <RowStatus state={state} />}
    </>
  );
}

interface VideoRowProps {
  id: string;
  name: string;
  price: string;
  reason?: string;
  selected: boolean;
  pick: () => void;
}

export function VideoModelRow({ id, name, price, reason, selected, pick }: VideoRowProps): ReactNode {
  const { active, frame, onFocus, onBlur, hover } = useLine(false);
  const palette = useKitPalette();
  const stacked = useIsStacked();
  const backgroundColor = selected ? palette.border : active ? hoverColor(palette) : undefined;
  const tone = reason === undefined ? 'link' : 'text';
  const cost = <Text size="sm" color={tone} style={NO_SHRINK}>{price}</Text>;
  return (
    <View ref={frame} onPointerEnter={hover.onHoverIn} onPointerLeave={hover.onHoverOut} onFocus={onFocus} onBlur={onBlur} style={[styles.line, styles.flexible, { backgroundColor }]}>
      <Pressable testID="model-option" accessibilityRole="button" accessibilityLabel={[name, id, price, reason].filter(Boolean).join(', ')} aria-pressed={selected} onPress={pick} style={[styles.primary, styles.flexible, styles.video]}>
        <View style={reason === undefined ? undefined : styles.muted}><ModelLogo site={modelSite(id, 'openrouter')} name={name} /></View>
        <Column weight={1} minWidth={0}>
          <Text size="md" color={tone}>{name}</Text>
          {stacked ? cost : <Text size="xs" numberOfLines={1} color="secondary">{id}</Text>}
          {reason === undefined ? null : <Text size="xs" color="secondary">{reason}</Text>}
        </Column>
        {stacked ? null : cost}
        <Selection selected={selected} />
      </Pressable>
    </View>
  );
}

export function ModelRow({ row, actions, lead = false }: { row: MenuRow; actions: RowActions; lead?: boolean }): ReactNode {
  const expanded = actions.expanded === rowId(row);
  const { active, frame, onFocus, onBlur, hover } = useLine(expanded);
  const palette = useKitPalette();
  const conn = actions.connections.find((one) => one.id === row.account);
  const state = actions.status(row);
  const disabled = state.reason !== null;
  const backgroundColor = row.selected ? palette.border : expanded || active ? hoverColor(palette) : undefined;
  const toggle = (): void => { actions.onExpand(expanded ? null : rowId(row)); };
  const press = (): void => { if (actions.edit) toggle(); else actions.onPick(row); };
  const switches = actions.switchOf(row.account);
  const label = [row.label, row.from, ...statusWords(state), switches].filter(Boolean).join(', ');
  return (
    <View ref={frame} onPointerEnter={hover.onHoverIn} onPointerLeave={hover.onHoverOut} onFocus={onFocus} onBlur={onBlur}>
      <View style={[styles.line, { backgroundColor }]}>
        <Pressable testID="model-option" accessibilityRole="button" accessibilityLabel={label} aria-pressed={row.selected} aria-expanded={expanded} disabled={disabled} aria-disabled={disabled} onPress={press} onLongPress={toggle} style={styles.primary}>
          <RowName row={row} all={actions.all && !lead} logo={actions.logos} state={state} conn={conn} />
        </Pressable>
        <Tools row={row} visible={active || actions.edit} disabled={disabled} expanded={expanded} toggle={toggle} star={lead ? undefined : actions.onStar} />
      </View>
      {expanded ? <Facts row={row} conn={conn} state={state} switches={switches} now={actions.now} /> : null}
    </View>
  );
}
