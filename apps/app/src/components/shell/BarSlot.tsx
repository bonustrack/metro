import { type ReactNode, useLayoutEffect, useState } from 'react';
import { Row } from '@stage-labs/kit/react-native/row';
import { GROW, NO_SHRINK } from '../../lib/style.js';

export interface BarNode {
  show: (content: ReactNode) => void;
}

const GROWING = { ...GROW, flexShrink: 1 } as const;

export function BarSlot({ grow = false, onSlot }: { grow?: boolean; onSlot: (node: BarNode | null) => void }): ReactNode {
  const [content, setContent] = useState<ReactNode>(null);
  useLayoutEffect(() => {
    onSlot({ show: setContent });
    return () => {
      onSlot(null);
    };
  }, [onSlot]);
  return (
    <Row align="center" gap={10} style={grow ? GROWING : NO_SHRINK}>
      {content}
    </Row>
  );
}

export function BarPortal({ content, node }: { content: ReactNode; node: BarNode }): ReactNode {
  useLayoutEffect(() => {
    node.show(content);
  }, [content, node]);
  useLayoutEffect(
    () => () => {
      node.show(null);
    },
    [node],
  );
  return null;
}
