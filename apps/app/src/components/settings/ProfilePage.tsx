import { type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Button } from '@stage-labs/kit/react-native/button';
import { Text } from '@stage-labs/kit/react-native/text';
import { agentSeed, renameServer, type Server, serverLabel, setServerSlug } from '@metro-labs/client/api/servers';
import { SLUG_RE } from '@metro-labs/client/auth/org-segment';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { location } from '@metro-labs/client/platform';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { useAvatarPicker } from '../AvatarPicker.js';
import { AgentDeepPage } from '../agent/AgentDeepPage.js';
import { FormFieldSkeleton } from '../FormField.js';
import { SaveField, useSave } from '../SaveField.js';
import { Group } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Readable } from '../ui/Layout.js';
import { Skeleton, SkeletonBlock } from '../ui/Skeleton.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { refreshServers, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const NAME_MAX = 40;
const PAGE_GAP = 40;
const PICTURE = { label: 'Picture', note: 'Shown in your agent list. PNG, JPEG, WebP or GIF.' } as const;
const NAME = { label: 'Name', note: 'What your team calls this agent.' } as const;
const ADDRESS = { label: 'Web address', note: 'Used in this agent’s links. Lowercase letters, digits and dashes.' } as const;
const CHANGE_BUTTON = { width: 85, height: 40 } as const;
const PENDING = { name: 36, slug: 32 } as const;

function FieldSection({ label, note, children }: { label: string; note: string; children: ReactNode }): ReactNode {
  return (
    <Column gap={8}>
      <Text size="xs" color="secondary">
        {label}
      </Text>
      {children}
      <Text size="xs" color="secondary">
        {note}
      </Text>
    </Column>
  );
}

function PictureButtons({ children }: { children: ReactNode }): ReactNode {
  return (
    <Row align="center" gap={8}>
      {children}
    </Row>
  );
}

function Picture({ server }: { server: Server }): ReactNode {
  const avatar = useAvatarPicker(server);
  const buttons = (
    <PictureButtons>
      {server.avatar === null ? null : <Button size="md" color="secondary" label="Remove" disabled={avatar.busy} onPress={avatar.remove} />}
      <Button size="md" color="secondary" label={avatar.busy ? 'Saving…' : 'Change'} loading={avatar.busy} disabled={avatar.busy} onPress={avatar.pick} />
    </PictureButtons>
  );
  return (
    <Group label={PICTURE.label} note={PICTURE.note} error={avatar.error}>
      <Item title={serverLabel(server)} leading={<AgentAvatar seed={agentSeed(server)} src={server.avatar} size={AVATAR_SIZE.header} />} trailing={buttons} />
    </Group>
  );
}

function Name({ server }: { server: Server }): ReactNode {
  const client = useQueryClient();
  const saving = useSave({
    initial: server.name ?? '',
    valid: (name) => name !== '' && name.length <= NAME_MAX,
    run: (name) => renameServer(server.id, name).then(() => refreshServers(client)),
    failure: 'Could not save the name.',
  });
  return (
    <FieldSection label={NAME.label} note={NAME.note}>
      <SaveField saving={saving} name="agent-name" label={NAME.label} placeholder={server.host ?? undefined} />
    </FieldSection>
  );
}

function WebAddress({ server }: { server: Server }): ReactNode {
  const client = useQueryClient();
  const saving = useSave({
    initial: server.slug ?? '',
    clean: (slug) => slug.trim().toLowerCase(),
    valid: (slug) => SLUG_RE.test(slug),
    run: async (slug) => {
      await setServerSlug(server.id, slug);
      await refreshServers(client);
      location().replace(routeHash({ kind: 'agent-profile', project: server.id }));
    },
    failure: 'Could not change the web address.',
  });
  return (
    <FieldSection label={ADDRESS.label} note={ADDRESS.note}>
      <SaveField saving={saving} name="agent-slug" label={ADDRESS.label} placeholder={server.slug ?? ''} />
    </FieldSection>
  );
}

function ProfileSkeleton(): ReactNode {
  const avatar = AVATAR_SIZE.header;
  const change = <SkeletonBlock width={CHANGE_BUTTON.width} height={CHANGE_BUTTON.height} radius={CHANGE_BUTTON.height / 2} />;
  return (
    <Skeleton>
      <Readable gap={PAGE_GAP}>
        <Group label={PICTURE.label} note={PICTURE.note}>
          <ItemSkeleton title={PENDING.name} leading={<SkeletonBlock width={avatar} height={avatar} radius={avatar / 2} />} trailing={<PictureButtons>{change}</PictureButtons>} />
        </Group>
        <FieldSection label={NAME.label} note={NAME.note}>
          <FormFieldSkeleton label={NAME.label} labelHidden value={PENDING.name} />
        </FieldSection>
        <FieldSection label={ADDRESS.label} note={ADDRESS.note}>
          <FormFieldSkeleton label={ADDRESS.label} labelHidden value={PENDING.slug} />
        </FieldSection>
      </Readable>
    </Skeleton>
  );
}

export function ProfilePage({ project, remote = false }: { project: string; remote?: boolean }): ReactNode {
  const servers = useServersQuery();
  const here = currentServer();
  const server = servers.data?.find((s) => s.id === here?.id);
  useDocumentTitle('Profile');
  return (
    <AgentDeepPage project={project} tab={remote ? 'home' : 'settings'} trail={[{ label: 'Profile' }]} title="Profile" subtitle="Name, picture and web address.">
      {server === undefined ? (
        <ProfileSkeleton />
      ) : (
        <Readable gap={PAGE_GAP}>
          <Picture server={server} />
          <Name key={server.name ?? ''} server={server} />
          <WebAddress key={server.slug ?? ''} server={server} />
        </Readable>
      )}
    </AgentDeepPage>
  );
}
