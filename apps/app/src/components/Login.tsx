import { type ReactNode, useEffect, useState } from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Button } from '@stage-labs/kit/react-native/button';
import { Text } from '@stage-labs/kit/react-native/text';
import { Title } from '@stage-labs/kit/react-native/title';
import { fontName } from '@stage-labs/kit/tokens';
import { daemonHost, routedDaemon } from '@metro-labs/client/auth/daemon';
import { atWaitlist, clearOutcome, readOutcome, type Outcome } from '@metro-labs/client/auth/login-route';
import { loginUrl, type Intent, type Provider } from '@metro-labs/client/api/auth';
import { startWebProof } from '@metro-labs/client/auth/sign-in-proof';
import type { SignInOptions } from '@metro-labs/client/api/sign-in-options';
import microsoft from '../../assets/microsoft.png';
import { MetroLogo } from './MetroLogo.js';
import { LegalLinks } from './LegalLinks.js';
import { GoogleMark } from './GoogleMark.js';
import { RouteLink } from './RouteLink.js';
import { PageScroll } from './PageScroll.js';
import { Skeleton, SkeletonBlock } from './ui/Skeleton.js';
import { goExternal } from '../lib/open.js';
import { appLogin } from '../lib/app-login.js';
import { useSignInOptions } from '../lib/sign-in-options.js';
import { belowBanner, CENTER_TEXT, FULL_WIDTH, webOnly } from '../lib/style.js';

const CONTENT_WIDTH = 340;
const CARD_PAD = 24;
const CARD_WIDTH = CONTENT_WIDTH + 2 * CARD_PAD;
const PROVIDER_LABEL: Record<Provider, string> = { google: 'Continue with Google', microsoft: 'Continue with Microsoft' };
const PROVIDER_ICON: Record<Provider, number> = { google: 22, microsoft: 20 };
const HEADING = { fontSize: 36, fontFamily: fontName.sans } as const;
const ABOUT = 'Your agents, on your machines, in every chat you use. Your keys stay yours.';
const WAITLIST_TITLE = 'Join the waitlist';
const JOINED = 'You are on the waitlist. Once we let you in, log in with the same account.';
const COPYRIGHT = `© ${String(new Date().getFullYear())} Metro`;
const NOT_SET_UP = 'Sign-in is not set up yet. Try again later.';
const TOP_LOGO = 24;
const PILL = 48;
const PROVIDERS_PENDING: readonly Provider[] = ['google', 'microsoft'];
const WEB = Platform.OS === 'web';

const REFUSALS: Record<string, string> = {
  'no-account': 'No Metro account for this email yet. Join the waitlist first.',
  waiting: 'You are on the waitlist already. We will let you in soon.',
  'not-open': 'Metro is not open to this account.',
  unverified: 'Google or Microsoft did not confirm the email address of that account. Log in with another account.',
  'other-account': 'That email address already signs in with another Google or Microsoft account. Log in with that one.',
  cancelled: 'The sign-in was cancelled.',
  expired: 'This sign-in took too long or was opened twice. Please try again.',
  failed: 'The sign-in failed. Try again.',
};

const styles = StyleSheet.create({
  microsoft: { width: PROVIDER_ICON.microsoft, height: PROVIDER_ICON.microsoft },
  top: { position: 'absolute', top: 24, left: 24, zIndex: 10 },
});

const TOP = webOnly({ position: 'fixed', top: belowBanner(24) });

function refusalText(refused: string | null): string | null {
  if (refused === null) return null;
  return REFUSALS[refused] ?? REFUSALS.failed ?? null;
}

function providerMark(provider: Provider): ReactNode {
  const mark = provider === 'google' ? <GoogleMark size={PROVIDER_ICON.google} /> : <Image source={microsoft} style={styles.microsoft} />;
  return <Row padding={{ right: 4 }}>{mark}</Row>;
}

function ProviderColumn({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={10}>{children}</Column>;
}

function ProviderButtons({ intent, providers }: { intent: Intent; providers: Provider[] }): ReactNode {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <ProviderColumn>
      {providers.map((provider) => (
        <Button
          key={provider}
          size="lg"
          color="secondary"
          variant="outline"
          label={PROVIDER_LABEL[provider]}
          icon={providerMark(provider)}
          style={FULL_WIDTH}
          onPress={() => {
            if (WEB) goExternal(loginUrl(provider, intent, { challenge: startWebProof() }));
            else {
              setFailed(null);
              appLogin(provider, intent).catch((err: unknown) => {
                setFailed(err instanceof Error ? err.message : 'The sign-in failed. Try again.');
              });
            }
          }}
        />
      ))}
      {failed === null ? null : (
        <Text size="xs" color="danger" style={CENTER_TEXT}>
          {failed}
        </Text>
      )}
    </ProviderColumn>
  );
}

function Footer(): ReactNode {
  return (
    <Row justify="center" gap={16}>
      <Text size="md" color="secondary">
        {COPYRIGHT}
      </Text>
      <LegalLinks newTab />
    </Row>
  );
}

function TopLogo(): ReactNode {
  const palette = useKitPalette();
  if (!WEB) return null;
  return (
    <View style={[styles.top, TOP]}>
      <RouteLink to="#/" label="Metro home">
        <MetroLogo size={TOP_LOGO} color={palette.link} />
      </RouteLink>
    </View>
  );
}

function Frame({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return (
    <PageScroll>
      <TopLogo />
      <Row justify="center" align="start" padding={{ x: 24, top: WEB ? '15vh' : 64, bottom: 24 }}>
        <Column gap={32} width="100%" maxWidth={CARD_WIDTH} padding={CARD_PAD}>
          <Column gap={14}>
            <Row justify="center">
              <Title style={HEADING} accessibilityRole="header">
                {title}
              </Title>
            </Row>
            <Text size="xl" style={CENTER_TEXT}>
              {ABOUT}
            </Text>
          </Column>
          {children}
          <Footer />
        </Column>
      </Row>
    </PageScroll>
  );
}

function DaemonHint(): ReactNode {
  const heading = routedDaemon();
  if (heading === null) return null;
  return (
    <Row justify="center">
      <Text size="md" color="secondary">
        then on to {daemonHost(heading)}
      </Text>
    </Row>
  );
}

function Notes({ failed }: { failed: string | null }): ReactNode {
  return (
    <>
      <DaemonHint />
      {failed === null ? null : (
        <Text size="md" color="danger" style={CENTER_TEXT}>
          {failed}
        </Text>
      )}
    </>
  );
}

function ChoicesFrame({ children }: { children: ReactNode }): ReactNode {
  return (
    <Column padding={{ top: 8 }} gap={16}>
      {children}
    </Column>
  );
}

function ChoicesSkeleton(): ReactNode {
  return (
    <ChoicesFrame>
      <Skeleton>
        <ProviderColumn>
          {PROVIDERS_PENDING.map((provider) => <SkeletonBlock key={provider} width="100%" height={PILL} radius={PILL / 2} />)}
        </ProviderColumn>
      </Skeleton>
    </ChoicesFrame>
  );
}

function Choices({ intent, options }: { intent: Intent; options: SignInOptions }): ReactNode {
  if (options.providers.length === 0)
    return (
      <Text size="md" style={CENTER_TEXT}>
        {NOT_SET_UP}
      </Text>
    );
  return (
    <ChoicesFrame>
      <ProviderButtons intent={intent} providers={options.providers} />
    </ChoicesFrame>
  );
}

function SignIn({ intent, outcome }: { intent: Intent; outcome: Outcome }): ReactNode {
  const options = useSignInOptions();
  return (
    <>
      <Notes failed={refusalText(outcome.refused)} />
      {options === null ? <ChoicesSkeleton /> : <Choices intent={intent} options={options} />}
    </>
  );
}

export function Login(): ReactNode {
  const [outcome] = useState(readOutcome);
  useEffect(clearOutcome, []);
  const waitlist = atWaitlist();
  const intent: Intent = waitlist ? 'waitlist' : 'login';
  if (waitlist && outcome.joined)
    return (
      <Frame title={WAITLIST_TITLE}>
        <Text size="xs" style={CENTER_TEXT}>
          {JOINED}
        </Text>
      </Frame>
    );
  return (
    <Frame title={waitlist ? WAITLIST_TITLE : 'Log in'}>
      <SignIn intent={intent} outcome={outcome} />
    </Frame>
  );
}
