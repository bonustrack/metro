import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { Tabbed } from '../tabbed.js';
import { WidePage } from '../ui/Group.js';
import { PageHeader } from '../ui/PageHeader.js';
import { useIsNarrow } from '../../lib/media.js';
import { SHRINK } from '../../lib/style.js';
import { useBar } from './TopBar.js';

interface TabRootProps {
  title: string;
  action?: ReactNode;
  tabs?: ReactNode;
  children: ReactNode;
}

function PhoneRoot({ title, action, children }: TabRootProps): ReactNode {
  return (
    <Column>
      <Row minHeight={56} align="center" justify="spaceBetween" gap={10} padding={{ bottom: 20 }}>
        <Text accessibilityRole="header" size="3xl" fontWeight="semibold" numberOfLines={1} style={SHRINK}>
          {title}
        </Text>
        {action === undefined ? null : (
          <Row align="center" gap={10}>
            {action}
          </Row>
        )}
      </Row>
      <Tabbed.Provider value>{children}</Tabbed.Provider>
    </Column>
  );
}

function PhonePage({ title, action, children }: TabRootProps): ReactNode {
  return (
    <>
      <PageHeader title={title} action={action} />
      <Tabbed.Provider value>{children}</Tabbed.Provider>
    </>
  );
}

export function TabRoot(props: TabRootProps): ReactNode {
  const narrow = useIsNarrow();
  const bar = useBar();
  if (narrow) return bar === null ? <PhoneRoot {...props} /> : <PhonePage {...props} />;
  return (
    <WidePage.Provider value>
      <Column gap={24}>
        <PageHeader title={props.title} action={props.action} tabs={props.tabs} />
        {props.children}
      </Column>
    </WidePage.Provider>
  );
}
