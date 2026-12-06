import { type ReactNode } from 'react';
import { SectionHeader } from '../shell/SectionHeader.js';
import { LIST_CRUMBS, overviewCrumbs } from './crumbs.js';
import { ADMIN_TABS, type AdminTab } from '../../lib/section-tabs.js';

export function AdminHeader({ tab, title, subtitle, action }: { tab: AdminTab; title: string; subtitle?: ReactNode; action?: ReactNode }): ReactNode {
  return <SectionHeader section="Admin" tabs={ADMIN_TABS} tab={tab} title={title} subtitle={subtitle} action={action} crumbs={tab === 'overview' ? overviewCrumbs() : LIST_CRUMBS} />;
}
