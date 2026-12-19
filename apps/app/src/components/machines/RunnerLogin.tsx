import { type ReactNode, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { fetchRunnerLogin, finishRunnerLogin, signOutRunner, startRunnerLogin, type RunnerLogin } from '@metro-labs/client/api/runner-login';
import type { BoxServer } from '@metro-labs/client/api/servers';
import { ConfirmModal } from '../ConfirmModal.js';
import { ButtonSkeleton } from '../connectors/ConnectorSettings.js';
import { FormField } from '../FormField.js';
import { Block } from '../settings/rows.js';
import { Actions } from '../ui/Actions.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Skeleton } from '../ui/Skeleton.js';
import { outLinkProps } from '../../lib/link-props.js';
import { logError } from '../../lib/log.js';
import { boxKey, queryError, refresh, useBoxQuery, useServerStatus } from '../../lib/queries.js';
import { finishFailure, NOT_SIGNED_IN, runnerLoginAllowed, runnerLoginView } from '../../lib/runner-login.js';
import { GROW } from '../../lib/style.js';
import { useAction } from '../../lib/use-action.js';

const LABEL = 'Antigravity';
const WHY = "Gemini chats run in this agent's runner with its own Google login.";
const WAITING = 'A sign-in was started and waits for its code. Sign in with Google to start again.';
const SIGN_IN = 'Sign in with Google';
const SIGNED_IN = 'Signed in to Google';
const SIGNED_OUT = 'Not signed in';
const NO_RUNNER = 'This agent has no runner yet';
const STEPS = 'Open Google and sign in with the account this agent should use. Google then shows a code: paste it here.';
const SIGN_OUT_LINES = ['Gemini chats on this agent stop until an admin signs the runner in again. The Google account itself is not changed.'];
const STATE_PENDING = 120;
const KEY = 'runner-login';
const INPUT = { autoCapitalize: 'none', autoComplete: 'off', autoCorrect: false, spellCheck: false } as const;

function settle(client: QueryClient, login: RunnerLogin): void {
  client.setQueryData(boxKey(KEY), login);
  refresh(client, KEY).catch(logError('runner-login'));
}

function OpenGoogle({ url }: { url: string }): ReactNode {
  return (
    <Row>
      <Button color="secondary" label="Open Google" accessibilityRole="link" {...outLinkProps(url)} />
    </Row>
  );
}

function CodeBlock({ url, onEnd }: { url: string; onEnd: (message: string | null) => void }): ReactNode {
  const client = useQueryClient();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const finish = (): void => {
    setBusy(true);
    setError(null);
    finishRunnerLogin(code)
      .then((signedIn) => {
        if (signedIn) settle(client, { signedIn: true, waiting: false });
        else onEnd(NOT_SIGNED_IN);
      })
      .catch((err: unknown) => {
        const failure = finishFailure(err);
        if (failure.ended) onEnd(failure.message);
        else setError(failure.message);
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <Block>
      <Text size="md" color="secondary">
        {STEPS}
      </Text>
      <OpenGoogle url={url} />
      <FormField label="Code from Google" name="runner-google-code" value={code} placeholder="Paste the code Google shows" onChangeText={setCode} style={GROW} inputProps={INPUT} />
      <Actions error={error} cancel={{ onPress: () => { onEnd(null); }, disabled: busy }} main={{ label: busy ? 'Finishing…' : 'Finish', busy, disabled: code.trim() === '', onPress: finish }} />
    </Block>
  );
}

function SignedOut({ waiting }: { waiting: boolean }): ReactNode {
  const client = useQueryClient();
  const [url, setUrl] = useState<string | null>(null);
  const { busy, error, setError, run } = useAction();
  const start = (): void => {
    run(() => startRunnerLogin().then(setUrl), 'Could not start the Google sign-in.');
  };
  const end = (message: string | null): void => {
    setUrl(null);
    setError(message);
    if (message !== null) refresh(client, KEY).catch(logError('runner-login'));
  };
  const action = url === null ? <Button color="secondary" label={SIGN_IN} loading={busy} disabled={busy} onPress={start} /> : undefined;
  return (
    <Group label={LABEL} error={error}>
      <Item title={SIGNED_OUT} subtitle={url === null && waiting ? WAITING : WHY} trailing={action} chevron={false} />
      {url === null ? null : <CodeBlock url={url} onEnd={end} />}
    </Group>
  );
}

function SignedIn(): ReactNode {
  const client = useQueryClient();
  const [asking, setAsking] = useState(false);
  const { busy, error, setError, run } = useAction();
  const ask = (): void => {
    setError(null);
    setAsking(true);
  };
  const signOut = (): void => {
    run(() => signOutRunner().then(() => {
      setAsking(false);
      settle(client, { signedIn: false, waiting: false });
    }), 'Could not sign the runner out of Google.');
  };
  return (
    <Group label={LABEL}>
      <Item title={SIGNED_IN} subtitle={WHY} trailing={<Button color="secondary" label="Sign out" onPress={ask} />} chevron={false} />
      <ConfirmModal
        open={asking}
        title="Sign out of Google?"
        lines={SIGN_OUT_LINES}
        confirmLabel="Sign out"
        danger={false}
        busy={busy}
        error={error}
        onClose={() => {
          if (!busy) setAsking(false);
        }}
        onConfirm={signOut}
      />
    </Group>
  );
}

function Pending(): ReactNode {
  return (
    <Group label={LABEL}>
      <Skeleton>
        <ItemSkeleton title={STATE_PENDING} subtitleText={WHY} trailing={<ButtonSkeleton label={SIGN_IN} />} />
      </Skeleton>
    </Group>
  );
}

export function RunnerLoginGroup({ server }: { server: BoxServer }): ReactNode {
  const status = useServerStatus(server.host).data;
  const query = useBoxQuery(KEY, fetchRunnerLogin, { enabled: runnerLoginAllowed(status), retry: false, staleTime: 10_000, refetchOnMount: 'always' });
  const view = runnerLoginView(status, query.data, query.error);
  if (view.kind === 'hidden') return null;
  if (view.kind === 'loading') return <Pending />;
  if (view.kind === 'signed-in') return <SignedIn />;
  if (view.kind === 'signed-out') return <SignedOut waiting={view.waiting} />;
  if (view.kind === 'no-runner')
    return (
      <Group label={LABEL}>
        <Item title={NO_RUNNER} subtitle={WHY} chevron={false} />
      </Group>
    );
  return (
    <Group label={LABEL}>
      <ErrorState title="Could not read the Google sign-in" text={queryError(view.error, 'The runner did not answer.')} onRetry={query.refetch} />
    </Group>
  );
}
