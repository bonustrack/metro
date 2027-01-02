import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { findNodeHandle, Platform, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { WebViewNativeEvent } from 'react-native-webview/lib/WebViewTypes';
import type { Nav, TabView } from '@metro-labs/client/phone/phone';
import type { PhoneSession } from '../../lib/phone-browser.js';
import { pause } from '../../lib/chat-live.js';
import { logError } from '../../lib/log.js';
import { phonePage } from '../../lib/phone-page.js';

const ANDROID = Platform.OS === 'android';
const EMPTY = 'about:blank';
const GUARD_TRIES = 40;
const GUARD_MS = 50;
const LEFT = new Set([-999, 102]);

const styles = StyleSheet.create({
  shown: { ...StyleSheet.absoluteFill },
  behind: { ...StyleSheet.absoluteFill, opacity: 0, pointerEvents: 'none' },
});

const navOf = ({ url, title, loading, canGoBack, canGoForward }: WebViewNativeEvent): Nav => ({ url, title, loading, canGoBack, canGoForward });

interface PhoneTabProps {
  tab: TabView;
  session: PhoneSession;
  shown: boolean;
  person: boolean;
}

function useGuard(tag: () => number | null, person: boolean, failed: () => void): boolean {
  const [guarded, setGuarded] = useState(false);
  const calls = useRef({ tag, failed });
  useEffect(() => {
    let wanted = true;
    const guard = async (): Promise<void> => {
      for (let i = 0; i < GUARD_TRIES && wanted; i += 1) {
        const page = calls.current.tag();
        if (page !== null && await phonePage?.guard(page, person) === true) {
          setGuarded(true);
          return;
        }
        await pause(GUARD_MS);
      }
      if (wanted) calls.current.failed();
    };
    guard().catch((err: unknown) => {
      logError('phone browser')(err);
      calls.current.failed();
    });
    return () => { wanted = false; };
  }, [person]);
  return guarded;
}

export function PhoneTab({ tab: { id, url, visit }, session: { phone, pages }, shown, person }: PhoneTabProps): ReactNode {
  const web = useRef<WebView>(null);
  const frame = useRef<View>(null);
  const live = useRef(false);
  const last = useRef(visit.count);
  const tag = (): number | null => findNodeHandle(frame.current);
  const guarded = useGuard(tag, person, () => { phone.failed(id, visit.url, 'the phone could not set it up safely'); });
  const source = useMemo(() => (guarded ? { uri: visit.url, baseUrl: String(visit.count) } : undefined), [guarded, visit]);
  useEffect(() => {
    pages.set(id, {
      inject: (code) => { web.current?.injectJavaScript(code); },
      go: (how) => { if (how === 'back') web.current?.goBack(); else web.current?.goForward(); },
      tag,
    });
    return () => { pages.delete(id); };
  }, [pages, id]);
  useEffect(() => {
    if (last.current === visit.count) return;
    last.current = visit.count;
    if (ANDROID && live.current && visit.url === url) web.current?.reload();
  }, [visit, url]);
  const seen = (event: WebViewNativeEvent): boolean => {
    live.current ||= event.url !== EMPTY;
    return live.current;
  };
  return (
    <View ref={frame} collapsable={false} style={shown ? styles.shown : styles.behind}>
      <WebView
        ref={web}
        source={source}
        originWhitelist={['*']}
        allowFileAccess={false}
        allowsBackForwardNavigationGestures={person}
        allowsInlineMediaPlayback
        geolocationEnabled={false}
        javaScriptCanOpenWindowsAutomatically
        mediaCapturePermissionGrantType="deny"
        mixedContentMode="never"
        setSupportMultipleWindows
        webviewDebuggingEnabled={false}
        onShouldStartLoadWithRequest={(ask) => phone.mayLoad(id, ask.url, ANDROID || ask.isTopFrame)}
        onLoadStart={({ nativeEvent }) => { if (ANDROID && seen(nativeEvent)) phone.started(id, navOf(nativeEvent)); }}
        onLoadProgress={({ nativeEvent }) => { phone.progress(id, nativeEvent.progress); }}
        onLoadEnd={({ nativeEvent }) => {
          if ('code' in nativeEvent || !seen(nativeEvent)) return;
          if (!ANDROID) phone.started(id, navOf(nativeEvent));
          phone.ended(id, navOf(nativeEvent));
        }}
        onError={(event) => {
          event.preventDefault();
          const { code, description, url: at } = event.nativeEvent;
          if (!LEFT.has(code) && !description.includes('ERR_ABORTED')) phone.failed(id, at, description);
        }}
        onHttpError={({ nativeEvent }) => { phone.refused(id, nativeEvent.statusCode); }}
        onMessage={({ nativeEvent }) => { phone.message(id, nativeEvent.data, nativeEvent.url); }}
        onOpenWindow={({ nativeEvent }) => { phone.popup(id, nativeEvent.targetUrl); }}
        onFileDownload={() => { phone.blocked(id); }}
        onRenderProcessGone={() => { phone.crashed(id); }}
        onContentProcessDidTerminate={() => { phone.crashed(id); }}
      />
    </View>
  );
}
