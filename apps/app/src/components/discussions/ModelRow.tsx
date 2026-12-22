import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ConnectionRow } from '@metro-labs/client/api/model';
import { modelSite, providerLabel, zdrOn } from '@metro-labs/client/api/providers';
import { Icon, type IconName } from '../Icon.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { ROW_PAD } from './MenuParts.js';
import { ModelLogo } from './ModelLogo.js';
import { ZdrBadge } from './ModelName.js';
import type { MenuRow } from '../../lib/chat-model-menu.js';
import { useIsTouch } from '../../lib/media.js';
import { SHRINK, WEB } from '../../lib/style.js';
import { selectedColor } from '../../lib/theme.js';

const styles = StyleSheet.create({
  frame: { borderRadius: 10, marginVertical: 1 },
  line: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingRight: 6, borderRadius: 10 },
  primary: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 12, paddingLeft: ROW_PAD, paddingRight: 4, paddingVertical: 8 },
  tool: { width: 30, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  touch: { width: 44, height: 44 },
  check: { width: 30, alignItems: 'center' },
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
      <Text size="sm" color="secondary" style={SHRINK}>{label}</Text>
      <Text size="sm" textAlign="end" style={SHRINK}>{value}</Text>
    </Row>
  );
}

function Facts({ row, conn }: { row: MenuRow; conn: ConnectionRow | undefined }): ReactNode {
  return (
    <Column gap={10} padding={{ x: 14, top: 2, bottom: 16 }}>
      <Fact label="Account" value={conn?.account} />
      <Fact label="Connection" value={conn?.label} />
      <Fact label="Plan" value={conn?.plan} />
      <Fact label="Context window" value={row.context} />
      {conn === undefined ? null : <Fact label="Zero data retention (ZDR)" value={zdrOn(conn) ? 'On' : 'Not enforced'} />}
      <Fact label="Default model" value={row.main ? 'Yes' : 'No'} />
    </Column>
  );
}

export interface RowActions {
  edit: boolean;
  all: boolean;
  expanded: string | null;
  connections: ConnectionRow[];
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
  expanded: boolean;
  toggle: () => void;
  star?: (row: MenuRow) => void;
}

function Tools({ row, visible, expanded, toggle, star }: ToolsProps): ReactNode {
  const palette = useKitPalette();
  if (!visible && !expanded) return row.selected ? <View style={styles.check}><Icon name="check" color={palette.link} size={ICON_SIZE.sm} /></View> : null;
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

function RowName({ row, all, switches, conn }: { row: MenuRow; all: boolean; switches: string | null; conn: ConnectionRow | undefined }): ReactNode {
  return (
    <>
      <ModelLogo site={modelSite(row.id, conn?.provider)} name={row.name} />
      <Column weight={1} minWidth={0} gap={2}>
        <Text size="md">{row.name}</Text>
        {all || row.from === null ? null : <Text size="xs" color="secondary">{row.from}</Text>}
        {switches === null ? null : <Text size="xs" color="secondary">Switch</Text>}
      </Column>
      {!all && conn !== undefined && zdrOn(conn) ? <ZdrBadge /> : null}
    </>
  );
}

function rowLabel(row: MenuRow, conn: ConnectionRow | undefined, switches: string | null): string {
  const account = conn === undefined ? null : conn.label || providerLabel(conn.provider);
  return [row.label, row.from ?? account, switches].filter(Boolean).join(', ');
}

export function ModelRow({ row, actions, lead = false }: { row: MenuRow; actions: RowActions; lead?: boolean }): ReactNode {
  const expanded = actions.expanded === rowId(row);
  const { active, frame, onFocus, onBlur, hover } = useLine(expanded);
  const palette = useKitPalette();
  const conn = actions.connections.find((one) => one.id === row.account);
  const backgroundColor = row.selected ? palette.border : expanded || active ? selectedColor(palette) : undefined;
  const toggle = (): void => { actions.onExpand(expanded ? null : rowId(row)); };
  const press = (): void => { if (actions.edit) toggle(); else actions.onPick(row); };
  const switches = actions.switchOf(row.account);
  const label = rowLabel(row, conn, switches);
  return (
    <View ref={frame} style={[styles.frame, { backgroundColor }]} onPointerEnter={hover.onHoverIn} onPointerLeave={hover.onHoverOut} onFocus={onFocus} onBlur={onBlur}>
      <View style={styles.line}>
        <Pressable testID="model-option" accessibilityRole="button" accessibilityLabel={label} aria-pressed={row.selected} aria-expanded={expanded} onPress={press} onLongPress={toggle} style={styles.primary}>
          <RowName row={row} all={actions.all} switches={switches} conn={conn} />
        </Pressable>
        <Tools row={row} visible={active || actions.edit} expanded={expanded} toggle={toggle} star={lead ? undefined : actions.onStar} />
      </View>
      {expanded ? <Facts row={row} conn={conn} /> : null}
    </View>
  );
}
