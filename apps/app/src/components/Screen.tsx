import { type ReactNode, useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { handoffCode, activeAccount, loadAccount } from '@metro-labs/client/auth/account';
import { AuthUnavailableError, exchangeHandoff, logoutAccount, refreshAccount } from '@metro-labs/client/api/auth';
import { takeWebVerifier } from '@metro-labs/client/auth/sign-in-proof';
import { atLogin, atWaitlist, goToFreshLogin, goToLogin, leaveLogin, takeLoginReturn } from '@metro-labs/client/auth/login-route';
import { location } from '@metro-labs/client/platform';
import { type Selection } from '@metro-labs/client/selection';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { BootLoading } from './BootLoading.js';
import { Login } from './Login.js';
import { LegalPage } from './legal/LegalPage.js';
import { OrganizationSetup } from './OrganizationSetup.js';
import { UnlockedPage } from './UnlockedPage.js';
import { SharedChatPage } from './discussions/SharedChatPage.js';
import { AudioStage } from './discussions/AudioStage.js';
import { VideoStage } from './discussions/VideoStage.js';
import { OrganizationGate } from './gates.js';
import { clearSignedIn, dropStaleQueries, useAppQueryClient } from '../lib/queries.js';
import { BannerFrame } from './shell/OfflineBanner.js';
import { closeAudio } from '../lib/audio-stage.js';
import { closePhoneBrowser } from '../lib/phone-browser.js';
import { followAppState } from '../lib/app-focus.js';
import { followConnection } from '../lib/connection.js';
import { noteTitle } from '../lib/title.js';
import { onRelaunch } from '../lib/land.js';
import { followOffline } from '../lib/offline.js';
import { followRecentChats } from '../lib/offline-chats.js';
import { useSelection } from '../lib/route-hash.js';
import { forgetPhonePush } from '../lib/phone-push.js';
import { forgetLastScreen } from '../lib/last-screen.js';
import { reopenLastScreen } from '../lib/reopen-screen.js';

type Phase = 'loading' | 'login' | 'organization' | 'reopening' | 'unlocked';

const REOPEN_MS = 1000;

const styles = StyleSheet.create({ root: { flex: 1 } });
async function boot(): Promise<Phase> {
  const handoff = handoffCode(location().hash());
  if (handoff !== null) {
    location().replace(takeLoginReturn());
    await exchangeHandoff(handoff, takeWebVerifier());
  } else loadAccount();
  const stored = activeAccount();
  if (stored !== null && stored.organization !== null && stored.organizationName === null) {
    await refreshAccount().catch((err: unknown) => { if (!(err instanceof AuthUnavailableError)) throw err; });
  }
  const account = activeAccount();
  if (account === null) return 'login';
  if (account.organization === null) return 'organization';
  return reopenLastScreen() ? 'reopening' : 'unlocked';
}

const loginTitle = (): string => (atWaitlist() ? 'Waitlist' : 'Log in');

function usePhase(): [Phase, (next: Phase) => void] {
  const [phase, setPhase] = useState<Phase>('loading');
  const [generation, setGeneration] = useState(0);
  useEffect(
    () =>
      onRelaunch(() => {
        setGeneration((n) => n + 1);
      }),
    [],
  );
  useEffect(() => {
    setPhase('loading');
    boot()
      .then(setPhase)
      .catch(() => {
        setPhase('login');
      });
  }, [generation]);
  return [phase, setPhase];
}

function MetroApp({ selection }: { selection: Selection }): ReactNode {
  const [phase, setPhase] = usePhase();
  const lock = (): void => {
    logoutAccount().catch(() => undefined);
    setPhase('login');
  };
  const signOut = (): void => {
    const leave = (): void => {
      logoutAccount().catch(() => undefined);
    };
    forgetPhonePush().then(leave, leave);
    goToFreshLogin();
    setPhase('login');
  };
  const unlock = (): void => {
    leaveLogin();
    setPhase('unlocked');
  };
  const shared = selection.kind === 'shared-chat' ? selection.id : null;
  const client = useAppQueryClient(lock);
  useEffect(() => dropStaleQueries(client), [client]);
  useEffect(() => followOffline(client), [client]);
  useEffect(() => followRecentChats(client), [client]);
  useEffect(followAppState, []);
  useEffect(() => {
    if (phase !== 'login' && phase !== 'loading') return;
    closeAudio();
    closePhoneBrowser();
  }, [phase]);
  useEffect(() => {
    if (phase === 'login') {
      clearSignedIn(client);
      forgetLastScreen();
      if (shared !== null) return;
      goToLogin();
      noteTitle(loginTitle());
    } else if (phase === 'unlocked' && atLogin()) leaveLogin();
  }, [phase, client, selection, shared]);
  useEffect(() => {
    if (phase !== 'reopening') return undefined;
    const timer = setTimeout(() => { setPhase('unlocked'); }, selection.kind === 'chat-home' ? REOPEN_MS : 0);
    return () => {
      clearTimeout(timer);
    };
  }, [phase, selection, setPhase]);
  if (shared !== null && phase !== 'loading')
    return (
      <QueryClientProvider client={client}>
        <SharedChatPage id={shared} signedIn={phase !== 'login'} onSignOut={lock} />
        <AudioStage />
      </QueryClientProvider>
    );
  return (
    <QueryClientProvider client={client}>
      {phase === 'loading' || phase === 'reopening' ? <BootLoading /> : null}
      {phase === 'login' ? <Login /> : null}
      {phase === 'organization' ? <OrganizationSetup onDone={unlock} onLock={lock} /> : null}
      {phase === 'unlocked' ? (
        <OrganizationGate selection={selection} onLock={signOut}>
          <UnlockedPage selection={selection} onLock={signOut} />
          <VideoStage />
        </OrganizationGate>
      ) : null}
      <AudioStage />
    </QueryClientProvider>
  );
}

export function Screen(): ReactNode {
  const palette = useKitPalette();
  const selection = useSelection();
  useEffect(followConnection, []);
  const legal = selection.kind === 'terms-of-use' || selection.kind === 'privacy-policy' || selection.kind === 'delete-account';
  const root = [styles.root, { backgroundColor: palette.bg }];
  return (
    <View style={root}>
      <BannerFrame>{legal ? <LegalPage kind={selection.kind} /> : <MetroApp selection={selection} />}</BannerFrame>
    </View>
  );
}
