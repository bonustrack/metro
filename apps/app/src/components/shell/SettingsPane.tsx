import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { routeHash } from '@metro-labs/client/route';
import { CountPill } from '../ui/CountPill.js';
import { NavRow } from '../ui/NavRow.js';
import { ListPane, type PaneLink } from './ListPane.js';
import { SECTION_ICONS } from './section-icons.js';
import { SETTINGS_SECTIONS, type ShellSectionId } from '../../lib/shell-sections.js';
import { useWaitingTotal } from '../../lib/agent-status.js';
import { useIsNarrow } from '../../lib/media.js';
import { useOperator } from '../../lib/operator.js';
import { useUnreadNews } from '../../lib/news.js';

const ADMIN = routeHash({ kind: 'admin' });

function Waiting(): ReactNode {
  const waiting = useWaitingTotal();
  return waiting > 0 ? <CountPill count={waiting} /> : null;
}

export function NewsRow({ notice = false, selected = false }: { notice?: boolean; selected?: boolean }): ReactNode {
  const count = useUnreadNews();
  if (notice && count === 0) return null;
  const href = routeHash({ kind: count > 0 ? 'whats-new' : 'all-changes' });
  return <NavRow title="What's new" icon={SECTION_ICONS['whats-new']} href={href} selected={selected} trailing={count > 0 ? <CountPill count={count} /> : undefined} />;
}

function AdminRow({ selected }: { selected: boolean }): ReactNode {
  if (useOperator() !== true) return null;
  return <NavRow title="Admin" icon="shield" selected={selected} href={ADMIN} />;
}

export function SettingsPane({ section, admin }: { section: ShellSectionId | null; admin: boolean }): ReactNode {
  const back: PaneLink | undefined = useIsNarrow() ? undefined : { label: 'Back to chats', to: routeHash({ kind: 'chat-home' }) };
  return (
    <>
      <ListPane title="Settings" back={back}>
        <Column>
          {SETTINGS_SECTIONS.map((s) => s.id === 'whats-new' ? <NewsRow key={s.id} selected={section === s.id} /> : (
            <NavRow key={s.id} title={s.label} icon={SECTION_ICONS[s.id]} selected={s.id === section} href={routeHash(s.target)} trailing={s.id === 'agents' ? <Waiting /> : undefined} />
          ))}
        </Column>
      </ListPane>
      <Column padding={{ bottom: 8 }}>
        <AdminRow selected={admin} />
      </Column>
    </>
  );
}
