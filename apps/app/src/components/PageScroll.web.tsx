import { type ReactNode, useLayoutEffect } from 'react';
import { View } from 'react-native';
import { useIsNarrow } from '../lib/media.js';
import { pageKey } from '../lib/page-key.js';
import { useSelection } from '../lib/route-hash.js';

const FILL = { flexGrow: 1 } as const;

export function PageScroll({ children }: { children: ReactNode }): ReactNode {
  const page = pageKey(useSelection(), useIsNarrow());
  useLayoutEffect(() => {
    if (page !== null) window.scrollTo({ top: 0 });
  }, [page]);
  return <View style={FILL}>{children}</View>;
}
