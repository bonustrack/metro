import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Tabs } from '@stage-labs/kit/react-native/tabs';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { side } from '../ui/edges.js';
import { PageHeader, type Crumb } from '../ui/PageHeader.js';
import { useIsNarrow } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { optionTabs } from '../../lib/option-tabs.js';
import type { SectionTab } from '../../lib/section-tabs.js';

export function SectionTabs<T extends string>({ tabs, tab }: { tabs: readonly SectionTab<T>[]; tab: T }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column border={{ bottom: side(palette.border) }}>
      <Row>
        <Tabs
          variant="underline"
          {...optionTabs(tabs, tab, (value) => {
            const next = tabs.find((one) => one.value === value);
            if (next !== undefined) go(next.target);
          })}
        />
      </Row>
    </Column>
  );
}

interface SectionHeaderProps<T extends string> {
  section: string;
  tabs: readonly SectionTab<T>[];
  tab: T;
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
  crumbs?: Crumb[];
}

export function SectionHeader<T extends string>({ section, tabs, tab, title, subtitle, action, crumbs }: SectionHeaderProps<T>): ReactNode {
  if (useIsNarrow()) return <PageHeader title={title} subtitle={subtitle} action={action} crumbs={crumbs} />;
  return <PageHeader title={section} subtitle={subtitle} action={action} tabs={<SectionTabs tabs={tabs} tab={tab} />} />;
}
