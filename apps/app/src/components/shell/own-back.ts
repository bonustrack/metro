import { createContext, useContext, useLayoutEffect } from 'react';

export const OwnBackContext = createContext<((own: boolean) => void) | null>(null);

export function useOwnBack(): void {
  const own = useContext(OwnBackContext);
  useLayoutEffect(() => {
    own?.(true);
    return () => { own?.(false); };
  }, [own]);
}
