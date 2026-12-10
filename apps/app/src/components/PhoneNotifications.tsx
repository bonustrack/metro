import { type ReactNode } from 'react';
import { CheckBox } from '@stage-labs/kit/react-native/check-box';
import { Group } from './ui/Group.js';
import { Item } from './ui/Item.js';
import { SkeletonBlock } from './ui/Skeleton.js';
import { usePushSwitch } from '../lib/phone-push.js';
import { pushNote } from '../lib/push-words.js';

const LABEL = 'Notifications';
const TITLE = 'Notify me about approvals';
const WHEN = 'When an agent waits for your answer';
const SWITCH = { width: 44, height: 26 } as const;

function NotifyItem({ toggle }: { toggle: ReactNode }): ReactNode {
  return <Item title={TITLE} subtitle={WHEN} trailing={toggle} />;
}

export function PhoneNotifications(): ReactNode {
  const push = usePushSwitch();
  if (push.state === 'unsupported') return null;
  if (push.state === null)
    return (
      <Group label={LABEL}>
        <NotifyItem toggle={<SkeletonBlock width={SWITCH.width} height={SWITCH.height} radius={SWITCH.height / 2} />} />
      </Group>
    );
  return (
    <Group label={LABEL} note={pushNote(push.state)} error={push.error}>
      <NotifyItem toggle={<CheckBox displayStyle="switch" name={TITLE} value={push.state === 'on'} disabled={push.busy} onChange={push.set} />} />
      {push.state === 'blocked' ? <Item title="Open Android settings" onPress={push.openSettings} /> : null}
    </Group>
  );
}
