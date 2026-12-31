import { type ReactNode } from 'react';
import { Platform } from 'react-native';
import { nativeApplicationVersion, nativeBuildVersion } from 'expo-application';
import { isEnabled, reloadAsync, useUpdates } from 'expo-updates';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { TextLink } from './TextLink.js';
import { TabRoot } from './shell/TabRoot.js';
import { ErrorState } from './ui/ErrorState.js';
import { Group, Groups } from './ui/Group.js';
import { Item } from './ui/Item.js';
import { isDevClient } from '../lib/app-kind.js';
import { appUpdateAvailable, applyAppUpdate } from '../lib/app-update.js';
import { currentBuild } from '../lib/build.js';
import { apkUpdateAvailable, canCheckApk, installApk } from '../lib/dev-client.js';
import { logError } from '../lib/log.js';
import { useDocumentTitle } from '../lib/title.js';
import { useNow } from '../lib/use-now.js';
import { webUpdateAvailable } from '../lib/web-update.js';

function Version(): ReactNode {
  const build = currentBuild(useNow(60_000));
  const link = build.href === null ? undefined : <TextLink url={build.href}>{build.sha}</TextLink>;
  const version = nativeBuildVersion === null ? nativeApplicationVersion : `${nativeApplicationVersion} (${nativeBuildVersion})`;
  return (
    <Group label="Metro">
      {nativeApplicationVersion === null ? null : <Item title="App version" value={version ?? undefined} />}
      <Item title="Commit" subtitle={build.relative || undefined} subtitleTone={build.fresh ? 'success' : 'secondary'} detail={build.time || undefined} value={link === undefined ? build.sha : undefined} trailing={link} />
    </Group>
  );
}

interface UpdateProps {
  title: string;
  check: () => Promise<boolean>;
  apply: (pending: boolean) => Promise<void>;
  action: string;
  failure: string;
  available?: boolean;
  pending?: boolean;
  busy?: boolean;
}

function UpdateAction({ title, apply, action, failure, pending, busy }: UpdateProps): ReactNode {
  const update = useMutation({ mutationFn: apply, networkMode: 'always' });
  const disabled = busy === true || update.isPending;
  const press = (): void => {
    if (!disabled) update.mutate(pending === true);
  };
  const status = pending === true ? 'Ready to restart' : 'Update available';
  const button = <Button size="sm" color="secondary" label={action} disabled={disabled} loading={disabled} onPress={press} />;
  return <Item title={title} subtitle={update.isError ? failure : status} subtitleTone={update.isError ? 'danger' : 'secondary'} trailing={button} />;
}

function UpdateRow(props: UpdateProps): ReactNode {
  const { title, check, available, pending, busy } = props;
  const known = available === true || pending === true;
  const query = useQuery({
    queryKey: ['about', title],
    queryFn: check,
    enabled: (q) => !known && busy !== true && q.state.status === 'pending',
    gcTime: 0,
    networkMode: 'always',
    retry: false,
  });
  if (known) return <UpdateAction {...props} />;
  if (query.isError) return <ErrorState title={`Could not check for ${title} updates`} onRetry={query.refetch} />;
  if (query.data === true) return <UpdateAction {...props} />;
  const checking = query.isFetching || busy === true;
  const refresh = (): void => { query.refetch().catch(logError('about.check')); };
  const button = <Button size="sm" color="secondary" label="Check for updates" disabled={checking} loading={checking} onPress={refresh} />;
  return <Item title={title} subtitlePending={checking} subtitle="Up to date" trailing={button} />;
}

function NativeUpdate(): ReactNode {
  const { isChecking, isDownloading, isUpdateAvailable, isUpdatePending } = useUpdates();
  return (
    <UpdateRow title="Metro" check={appUpdateAvailable} available={isUpdateAvailable} pending={isUpdatePending} busy={isChecking || isDownloading}
      action={isUpdatePending ? 'Restart' : 'Update'} apply={applyAppUpdate} failure="Could not update Metro." />
  );
}

function AppUpdate(): ReactNode {
  if (isDevClient()) return <Item title="Metro" subtitle="Open Updates in the Metro Dev launcher to choose a build." />;
  if (__DEV__ || !isEnabled) return <Item title="Metro" subtitle="Updates are not available in this build." />;
  if (Platform.OS === 'web') return <UpdateRow title="Metro" check={webUpdateAvailable} action="Reload" apply={() => reloadAsync()} failure="Could not reload Metro." />;
  return <NativeUpdate />;
}

export function About(): ReactNode {
  useDocumentTitle('About');
  return (
    <TabRoot title="About">
      <Groups>
        <Version />
        <Group label="Updates">
          <AppUpdate />
          {canCheckApk() ? <UpdateRow title="Android APK" check={apkUpdateAvailable} action="Download APK" apply={installApk} failure="Could not open the download." /> : null}
        </Group>
      </Groups>
    </TabRoot>
  );
}
