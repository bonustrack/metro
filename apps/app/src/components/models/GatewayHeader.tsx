import { type ReactNode } from 'react';
import { SectionHeader } from '../shell/SectionHeader.js';
import { GATEWAY_TABS, type GatewayTab } from '../../lib/section-tabs.js';

export function GatewayHeader({ tab, title, subtitle, action }: { tab: GatewayTab; title: string; subtitle?: ReactNode; action?: ReactNode }): ReactNode {
  return <SectionHeader section="Gateway" tabs={GATEWAY_TABS} tab={tab} title={title} subtitle={subtitle} action={action} />;
}
