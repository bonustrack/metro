import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { routeHash } from '@metro-labs/client/route';
import { IconMark } from '../admin/Marks.js';
import { CountPill } from '../ui/CountPill.js';
import { ListPaneRow } from '../ui/ListPaneRow.js';
import { ListPane, type PaneLink } from './ListPane.js';
import { SECTION_ICONS } from './section-icons.js';
import { SETTINGS_SECTIONS, type ShellSectionId } from '../../lib/shell-sections.js';
import { useWaitingTotal } from '../../lib/agent-status.js';
import { useOperator } from '../../lib/operator.js';

const ADMIN = routeHash({ kind: 'admin' });

function Waiting(): ReactNode {
  const waiting = useWaitingTotal();
  return waiting > 0 ? <CountPill count={waiting} /> : null;
}

function AdminRow({ selected }: { selected: boolean }): ReactNode {
  if (useOperator() !== true) return null;
  return <ListPaneRow title="Admin" avatar={<IconMark icon="shield" />} selected={selected} href={ADMIN} />;
}

export function SettingsPane({ section, admin }: { section: ShellSectionId | null; admin: boolean }): ReactNode {
  const back: PaneLink = { label: 'Back to chats', to: routeHash({ kind: 'chat-home' }) };
  return (
    <>
      <ListPane title="Settings" back={back}>
        <Column>
          {SETTINGS_SECTIONS.map((s) => (
            <ListPaneRow key={s.id} title={s.label} avatar={<IconMark icon={SECTION_ICONS[s.id]} />} selected={s.id === section} href={routeHash(s.target)} trailing={s.id === 'agents' ? <Waiting /> : undefined} />
          ))}
        </Column>
      </ListPane>
      <Column padding={{ bottom: 8 }}>
        <AdminRow selected={admin} />
      </Column>
    </>
  );
}
