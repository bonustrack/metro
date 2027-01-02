import { type ReactNode, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { routeHash, routeSelection } from '@metro-labs/client/route';
import type { Selection } from '@metro-labs/client/selection';
import { Icon } from '../Icon.js';
import { PageScroll } from '../PageScroll.js';
import { RouteLink } from '../RouteLink.js';
import { ICON_SIZE, PHONE_PAD } from '../ui/sizes.js';
import { SwipeBack } from './SwipeBack.js';
import { TopBarFrame } from './TopBar.js';
import { Beside } from '../../lib/beside.js';
import { go } from '../../lib/nav.js';
import { useServersQuery } from '../../lib/queries.js';
import { phoneBackLabel, phoneBackOf } from '../../lib/shell-sections.js';
import { UNREACHED, WEB } from '../../lib/style.js';
import { drawsUnder } from '../../lib/swipe-back.js';

const PAGE_TOP = 16;
const PAGE_BOTTOM = 48;
const UNDER_MS = 300;

const styles = StyleSheet.create({ fill: { flex: 1 }, under: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, overflow: 'hidden' } });

function BackArrow({ to }: { to: Selection }): ReactNode {
  const palette = useKitPalette();
  const name = phoneBackLabel(to, useServersQuery().data);
  return (
    <RouteLink to={routeHash(to)} label={name === 'Back' ? name : `Back to ${name}`}>
      <Icon name="arrowLeft" size={ICON_SIZE.lg} color={palette.link} />
    </RouteLink>
  );
}

function PageBody({ children }: { children: ReactNode }): ReactNode {
  const { bottom } = useSafeAreaInsets();
  return <Column gap={24} padding={{ x: PHONE_PAD, top: PAGE_TOP, bottom: PAGE_BOTTOM + bottom }}>{children}</Column>;
}

function Framed({ back, onOwn, children }: { back: Selection | null; onOwn: (href: string | null) => void; children: ReactNode }): ReactNode {
  const { top } = useSafeAreaInsets();
  return (
    <Column weight={1} padding={{ top }}>
      <TopBarFrame back={back === null ? null : <BackArrow to={back} />} onBack={onOwn}>
        {children}
      </TopBarFrame>
    </Column>
  );
}

function useBack(selection: Selection): [Selection | null, (href: string | null) => void] {
  const [own, setOwn] = useState<string | null>(null);
  return [own === null ? phoneBackOf(selection) : routeSelection(own), setOwn];
}

export function StillPage({ selection, children }: { selection: Selection; children: ReactNode }): ReactNode {
  const [back, setOwn] = useBack(selection);
  return (
    <Framed back={back} onOwn={setOwn}>
      <PageBody>{children}</PageBody>
    </Framed>
  );
}

function Under({ to, children }: { to: string; children: (to: Selection) => ReactNode }): ReactNode {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => { setReady(true); }, UNDER_MS);
    return () => { clearTimeout(timer); };
  }, []);
  if (!ready) return null;
  return (
    <View {...UNREACHED} style={styles.under}>
      <Beside.Provider value>{children(routeSelection(to))}</Beside.Provider>
    </View>
  );
}

export function PhoneFrame({ selection, under, children }: { selection: Selection; under: (to: Selection) => ReactNode; children: ReactNode }): ReactNode {
  const [back, setOwn] = useBack(selection);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [trip, setTrip] = useState(0);
  const here = routeHash(selection);
  if (leaving === here) {
    setLeaving(null);
    setTrip(trip + 1);
  }
  const page = (
    <Framed back={back} onOwn={setOwn}>
      <PageScroll>
        <PageBody>{children}</PageBody>
      </PageScroll>
    </Framed>
  );
  if (WEB) return page;
  const to = back === null ? null : routeHash(back);
  const leave = (): void => {
    if (back === null) return;
    setLeaving(to);
    go(back);
  };
  return (
    <View style={styles.fill}>
      {to === null || back === null || !drawsUnder(selection, back) ? null : <Under key={to} to={to}>{under}</Under>}
      <SwipeBack key={trip} page={here} off={back === null} onBack={leave}>{page}</SwipeBack>
    </View>
  );
}
