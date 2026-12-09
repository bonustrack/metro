import type { ReactNode } from 'react';
import type { IconName } from '../Icon.js';
import { StateBlock } from '../ui/StateBlock.js';
import { GATEWAY_NOT_SHARED_TEXT, GATEWAY_NOT_SHARED_TITLE, NOT_SHARED_TEXT, NOT_SHARED_TITLE } from '../../lib/not-shared.js';

export function NotShared({ icon }: { icon: IconName }): ReactNode {
  return <StateBlock icon={icon} title={NOT_SHARED_TITLE} text={NOT_SHARED_TEXT} />;
}

export function GatewayNotShared(): ReactNode {
  return <StateBlock icon="processor" title={GATEWAY_NOT_SHARED_TITLE} text={GATEWAY_NOT_SHARED_TEXT} />;
}
