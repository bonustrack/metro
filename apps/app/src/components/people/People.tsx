import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { deleteGrant, putGrant, takesPolicy, type GrantItem, type GrantKind, type ItemAccess } from '@metro-labs/client/api/grants';
import type { Member } from '@metro-labs/client/api/organization';
import type { ToolPolicy } from '@metro-labs/client/api/policy';
import type { OrgRole } from '@metro-labs/client/api/roles';
import { DeleteMenu } from '../DeleteMenu.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { PermissionControl, PermissionControlSkeleton } from '../ui/PermissionControl.js';
import { Skeleton, SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { AVATAR_SIZE, ROUND_BUTTON_SIZE } from '../ui/sizes.js';
import { FaceSkeleton, SubjectFace } from './SubjectFace.js';
import { GRANT_GROUPS, grantChoice, itemWords, NOBODY_LINE, PEOPLE_LABEL, PEOPLE_NOTE, removeGrantLines, splitPeople, withGrantChoice, WITHOUT_LABEL, type PeopleSubject } from '../../lib/people.js';
import { keepGrants, useGrantsQuery, useRolesQuery } from '../../lib/people-queries.js';
import { GROUP_WORD, type PermissionChoice, type PermissionGroup } from '../../lib/permission-words.js';
import { queryError, useOrganizationQuery } from '../../lib/queries.js';

const ROW_GAP = 14;

const EVERYONE_PENDING = { title: 64, subtitle: 134 };

const styles = StyleSheet.create({ row: { gap: 12, paddingVertical: 14, borderBottomWidth: 1 } });

interface Pending {
  subject: string;
  policy: ToolPolicy;
}

interface Access {
  pending: Pending | null;
  error: string | null;
  pick: (subject: PeopleSubject, group: PermissionGroup, choice: PermissionChoice) => void;
}

function useAccess(item: GrantItem): Access {
  const client = useQueryClient();
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pick = (subject: PeopleSubject, group: PermissionGroup, choice: PermissionChoice): void => {
    if (pending !== null) return;
    const policy = withGrantChoice(item.kind, subject.grant?.policy ?? {}, group, choice);
    setPending({ subject: subject.id, policy });
    setError(null);
    putGrant(item, subject.id, policy)
      .then((grants) => { keepGrants(client, item, grants); })
      .catch((err: unknown) => { setError(queryError(err, `Could not change what ${subject.title} may do.`)); })
      .finally(() => { setPending(null); });
  };
  return { pending, error, pick };
}

interface Give {
  busy: string | null;
  error: string | null;
  add: (subject: PeopleSubject) => void;
}

function useGive(item: GrantItem, name: string): Give {
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const add = (subject: PeopleSubject): void => {
    if (busy !== null) return;
    setBusy(subject.id);
    setError(null);
    putGrant(item, subject.id, takesPolicy(item.kind) ? {} : undefined)
      .then((grants) => { keepGrants(client, item, grants); })
      .catch((err: unknown) => { setError(queryError(err, `Could not give ${itemWords(item.kind, name)} to ${subject.title}.`)); })
      .finally(() => { setBusy(null); });
  };
  return { busy, error, add };
}

interface RowProps {
  item: GrantItem;
  name: string;
  subject: PeopleSubject;
}

function Remove({ item, name, subject }: RowProps): ReactNode {
  const client = useQueryClient();
  return (
    <DeleteMenu ghost label={`Actions for ${subject.title}`} item="Remove" action="Remove" title={`Remove ${subject.title}?`} lines={removeGrantLines(subject, itemWords(item.kind, name))}
      failure={`Could not remove ${subject.title}.`}
      run={async () => { keepGrants(client, item, await deleteGrant(item, subject.id)); }} />
  );
}

const RemoveSkeleton = (): ReactNode => <SkeletonBlock width={ROUND_BUTTON_SIZE} height={ROUND_BUTTON_SIZE} radius={ROUND_BUTTON_SIZE / 2} />;

const Face = ({ subject }: { subject: PeopleSubject }): ReactNode => <SubjectFace kind={subject.kind} id={subject.id} member={subject.member} />;

function PlainRow(props: RowProps): ReactNode {
  const { subject } = props;
  return <Item title={subject.title} subtitle={subject.subtitle} leading={<Face subject={subject} />} chevron={false} trailing={<Remove {...props} />} />;
}

interface PolicyFrameProps {
  face: ReactNode;
  lines: ReactNode;
  menu: ReactNode;
  children: ReactNode;
}

function PolicyFrame({ face, lines, menu, children }: PolicyFrameProps): ReactNode {
  const palette = useKitPalette();
  const frame = StyleSheet.flatten([styles.row, { borderBottomColor: palette.border }]);
  return (
    <View style={frame}>
      <Row align="center" gap={ROW_GAP}>
        {face}
        <Column weight={1} minWidth={0} gap={2}>
          {lines}
        </Column>
        {menu}
      </Row>
      <Row align="center" gap={20} wrap padding={{ left: AVATAR_SIZE.row + ROW_GAP }}>
        {children}
      </Row>
    </View>
  );
}

function GroupChoice({ group, children }: { group: PermissionGroup; children: ReactNode }): ReactNode {
  return (
    <Row align="center" gap={8}>
      <Text size="xs" color="secondary">{GROUP_WORD[group]}</Text>
      {children}
    </Row>
  );
}

function PolicyRow({ access, ...props }: RowProps & { access: Access }): ReactNode {
  const { item, subject } = props;
  const policy = access.pending?.subject === subject.id ? access.pending.policy : (subject.grant?.policy ?? {});
  const lines = (
    <>
      <Text size="md" numberOfLines={1}>{subject.title}</Text>
      {subject.subtitle === undefined ? null : <Text size="xs" color="secondary" numberOfLines={1}>{subject.subtitle}</Text>}
    </>
  );
  return (
    <PolicyFrame face={<Face subject={subject} />} lines={lines} menu={<Remove {...props} />}>
      {GRANT_GROUPS[item.kind].map((group) => (
        <GroupChoice key={group} group={group}>
          <PermissionControl label={`${GROUP_WORD[group]} for ${subject.title}`} value={grantChoice(item.kind, policy, group)} size="sm" disabled={access.pending !== null}
            onChange={(choice) => { access.pick(subject, group, choice); }} />
        </GroupChoice>
      ))}
    </PolicyFrame>
  );
}

function PolicyRowSkeleton({ kind, title, subtitle }: { kind: GrantKind; title: number; subtitle: number }): ReactNode {
  const lines = (
    <>
      <SkeletonText size="md" width={title} />
      <SkeletonText size="xs" width={subtitle} />
    </>
  );
  return (
    <PolicyFrame face={<FaceSkeleton />} lines={lines} menu={<RemoveSkeleton />}>
      {GRANT_GROUPS[kind].map((group) => (
        <GroupChoice key={group} group={group}>
          <PermissionControlSkeleton size="sm" />
        </GroupChoice>
      ))}
    </PolicyFrame>
  );
}

function GrantedFrame({ label, error, children }: { label: string; error?: string | null; children: ReactNode }): ReactNode {
  return (
    <Group label={label} note={PEOPLE_NOTE} error={error} wide>
      {children}
    </Group>
  );
}

interface ListsProps {
  item: GrantItem;
  name: string;
  label: string;
  access: ItemAccess;
  roles: OrgRole[];
  members: Member[];
}

function Granted({ item, name, label, subjects }: Pick<ListsProps, 'item' | 'name' | 'label'> & { subjects: PeopleSubject[] }): ReactNode {
  const access = useAccess(item);
  const policies = takesPolicy(item.kind);
  return (
    <GrantedFrame label={label} error={access.error}>
      {subjects.length === 0 ? <Text size="md" color="secondary">{NOBODY_LINE}</Text> : null}
      {subjects.map((subject) => (policies ? <PolicyRow key={subject.id} item={item} name={name} subject={subject} access={access} /> : <PlainRow key={subject.id} item={item} name={name} subject={subject} />))}
    </GrantedFrame>
  );
}

function Without({ item, name, subjects }: Pick<ListsProps, 'item' | 'name'> & { subjects: PeopleSubject[] }): ReactNode {
  const give = useGive(item, name);
  if (subjects.length === 0) return null;
  return (
    <Group label={WITHOUT_LABEL} error={give.error} wide>
      {subjects.map((subject) => (
        <Item key={subject.id} title={subject.title} subtitle={subject.subtitle} leading={<Face subject={subject} />} chevron={false}
          trailing={<Button color="secondary" label="Add" loading={give.busy === subject.id} disabled={give.busy !== null} onPress={() => { give.add(subject); }} />} />
      ))}
    </Group>
  );
}

function Lists({ access, roles, members, ...rest }: ListsProps): ReactNode {
  const split = splitPeople(access.grants, roles, members, access.blocked);
  return (
    <Groups>
      <Granted {...rest} subjects={split.granted} />
      <Without item={rest.item} name={rest.name} subjects={split.without} />
    </Groups>
  );
}

export function PeopleSkeleton({ kind, label = PEOPLE_LABEL }: { kind: GrantKind; label?: string }): ReactNode {
  const policies = takesPolicy(kind);
  return (
    <Groups>
      <GrantedFrame label={label}>
        <Skeleton>
          {policies ? (
            <PolicyRowSkeleton kind={kind} title={EVERYONE_PENDING.title} subtitle={EVERYONE_PENDING.subtitle} />
          ) : (
            <ItemSkeleton title={EVERYONE_PENDING.title} subtitle={EVERYONE_PENDING.subtitle} leading={<FaceSkeleton />} trailing={<RemoveSkeleton />} />
          )}
        </Skeleton>
      </GrantedFrame>
    </Groups>
  );
}

interface PeopleProps {
  item: GrantItem;
  name: string;
  label?: string;
}

export function People({ item, name, label = PEOPLE_LABEL }: PeopleProps): ReactNode {
  const grants = useGrantsQuery(item);
  const roles = useRolesQuery();
  const organization = useOrganizationQuery();
  if (grants.data === null || roles.data === null) return null;
  const failed = [grants, roles, organization].find((query) => query.data === undefined && query.error !== null);
  if (failed !== undefined)
    return (
      <Group label={label}>
        <ErrorState title="Could not load who can use it" text={queryError(failed.error, 'Metro did not answer.')} onRetry={() => failed.refetch()} />
      </Group>
    );
  if (grants.data === undefined || roles.data === undefined || organization.data === undefined) return <PeopleSkeleton kind={item.kind} label={label} />;
  return <Lists item={item} name={name} label={label} access={grants.data} roles={roles.data} members={organization.data.members} />;
}
