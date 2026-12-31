import { Fragment, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon } from '../Icon.js';
import { Spinner } from '../Spinner.js';
import { Ago } from '../discussions/Ago.js';
import { groupJump, JUMP_GROUP_LABEL } from '../../lib/jump.js';
import { allSides } from '../ui/edges.js';
import { Marked } from '../ui/Marked.js';
import { hoverColor } from '../../lib/theme.js';
import { SHRINK } from '../../lib/style.js';
import type { JumpItem } from './jump-entries.js';
import { agentSeed } from '@metro-labs/client/api/servers';

const LEAD = 24;
const SEPARATOR = 14;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 10, minHeight: 48 },
  lead: { width: LEAD, alignItems: 'center' },
  caps: { letterSpacing: 1, textTransform: 'uppercase' },
});

export function Kbd({ label }: { label: string }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row minWidth={26} height={26} padding={{ x: 6 }} radius={6} align="center" justify="center" border={allSides(palette.border)}>
      <Text size="xs" color="secondary">{label}</Text>
    </Row>
  );
}

function Lead({ item }: { item: JumpItem }): ReactNode {
  const palette = useKitPalette();
  const { server, icon } = item.payload;
  if ((item.group === 'agents' || item.group === 'chats') && server !== null) return <AgentAvatar seed={agentSeed(server)} src={server.avatar} size={LEAD} />;
  return icon === null ? null : <Icon name={icon} size={20} color={palette.text} />;
}

function Crumbs({ crumbs, query }: { crumbs: string[]; query: string }): ReactNode {
  const palette = useKitPalette();
  return crumbs.map((crumb, at) => {
    const last = at === crumbs.length - 1;
    return (
      <Fragment key={`${String(at)}:${crumb}`}>
        <Text size="md" color={last ? undefined : 'secondary'} numberOfLines={1} style={last ? SHRINK : undefined}><Marked text={crumb} query={query} /></Text>
        {last ? null : <Icon name="chevronRight" size={SEPARATOR} color={palette.sub} />}
      </Fragment>
    );
  });
}

interface RowProps {
  item: JumpItem;
  query: string;
  active: boolean;
  busy: boolean;
  hints: boolean;
  onHover: () => void;
  onPick: () => void;
}

interface OptionProps extends Omit<RowProps, 'item' | 'query'> {
  label: string;
  children: ReactNode;
}

export function JumpOption({ label, active, busy, hints, onHover, onPick, children }: OptionProps): ReactNode {
  const palette = useKitPalette();
  const frame = StyleSheet.flatten([styles.row, active ? { backgroundColor: hoverColor(palette) } : null]);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active }} onHoverIn={onHover} onPress={onPick} style={frame}>
      {children}
      {busy ? <Spinner /> : active && hints ? <Kbd label="↵" /> : null}
    </Pressable>
  );
}

function JumpRow({ item, query, ...option }: RowProps): ReactNode {
  return (
    <JumpOption label={item.crumbs.join(', ')} {...option}>
      <View style={styles.lead}><Lead item={item} /></View>
      <Row weight={1} minWidth={0} align="center" gap={8}>
        <Crumbs crumbs={item.crumbs} query={query} />
        {item.payload.sub === null ? null : <Text size="md" color="secondary" numberOfLines={1} style={SHRINK}><Marked text={item.payload.sub} query={query} /></Text>}
      </Row>
      {item.payload.at === undefined ? null : <Ago at={item.payload.at} />}
    </JumpOption>
  );
}

interface ListProps {
  items: JumpItem[];
  query: string;
  cursor: number;
  running: string | null;
  hints: boolean;
  caps?: boolean;
  onCursor: (at: number) => void;
  onPick: (item: JumpItem) => void;
}

export function JumpList({ items, query, cursor, running, hints, caps = false, onCursor, onPick }: ListProps): ReactNode {
  if (items.length === 0)
    return (
      <Column padding={{ x: 14, y: 24 }}>
        <Text size="md" color="secondary">Nothing matches. Try an agent name, a chat title or a page.</Text>
      </Column>
    );
  return (
    <Column gap={16}>
      {groupJump(items).map(({ group, entries }) => (
        <Column key={group} gap={2}>
          <Column padding={{ x: 14, bottom: 6 }}>
            <Text size={caps ? '2xs' : 'xs'} color="secondary" style={caps ? styles.caps : undefined}>{JUMP_GROUP_LABEL[group]}</Text>
          </Column>
          {entries.map((item) => {
            const at = items.indexOf(item);
            return <JumpRow key={item.key} item={item} query={query} active={hints && at === cursor} busy={running === item.key} hints={hints} onHover={() => { onCursor(at); }} onPick={() => { onPick(item); }} />;
          })}
        </Column>
      ))}
    </Column>
  );
}
