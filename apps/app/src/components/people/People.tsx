import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { deleteGrant, putGrant, takesPolicy, type Grant, type GrantItem } from '@metro-labs/client/api/grants';
import type { Member } from '@metro-labs/client/api/organization';
import type { ToolPolicy } from '@metro-labs/client/api/policy';
import type { OrgRole } from '@metro-labs/client/api/roles';
import { DeleteMenu } from '../DeleteMenu.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { PermissionControl } from '../ui/PermissionControl.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { SubjectFace } from './SubjectFace.js';
import { GRANT_GROUPS, grantChoice, itemWords, NOBODY_LINE, PEOPLE_LABEL, PEOPLE_NOTE, removeGrantLines, splitPeople, withGrantChoice, WITHOUT_LABEL, type PeopleSubject } from '../../lib/people.js';
import { keepGrants, useGrantsQuery, useRolesQuery } from '../../lib/people-queries.js';
import { GROUP_WORD, type PermissionChoice, type PermissionGroup } from '../../lib/permission-words.js';
import { queryError, useOrganizationQuery } from '../../lib/queries.js';

const ROW_GAP = 14;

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
    <DeleteMenu ghost label={`Actions for ${subject.title}`} item="Remove" action="Remove" title={`Remove ${subject.title}?`} name={subject.title} lines={removeGrantLines(subject, itemWords(item.kind, name))}
      failure={`Could not remove ${subject.title}.`}
      run={async () => { keepGrants(client, item, await deleteGrant(item, subject.id)); }} />
  );
}

const Face = ({ subject }: { subject: PeopleSubject }): ReactNode => <SubjectFace kind={subject.kind} id={subject.id} member={subject.member} />;

function PlainRow(props: RowProps): ReactNode {
  const { subject } = props;
  return <Item title={subject.title} subtitle={subject.subtitle} leading={<Face subject={subject} />} chevron={false} trailing={<Remove {...props} />} />;
}

function PolicyRow({ access, ...props }: RowProps & { access: Access }): ReactNode {
  const { item, subject } = props;
  const palette = useKitPalette();
  const policy = access.pending?.subject === subject.id ? access.pending.policy : (subject.grant?.policy ?? {});
  const frame = StyleSheet.flatten([styles.row, { borderBottomColor: palette.border }]);
  return (
    <View style={frame}>
      <Row align="center" gap={ROW_GAP}>
        <Face subject={subject} />
        <Column weight={1} minWidth={0} gap={2}>
          <Text size="md" numberOfLines={1}>{subject.title}</Text>
          {subject.subtitle === undefined ? null : <Text size="xs" color="secondary" numberOfLines={1}>{subject.subtitle}</Text>}
        </Column>
        <Remove {...props} />
      </Row>
      <Row align="center" gap={20} wrap padding={{ left: AVATAR_SIZE.row + ROW_GAP }}>
        {GRANT_GROUPS[item.kind].map((group) => (
          <Row key={group} align="center" gap={8}>
            <Text size="xs" color="secondary">{GROUP_WORD[group]}</Text>
            <PermissionControl label={`${GROUP_WORD[group]} for ${subject.title}`} value={grantChoice(item.kind, policy, group)} size="sm" disabled={access.pending !== null}
              onChange={(choice) => { access.pick(subject, group, choice); }} />
          </Row>
        ))}
      </Row>
    </View>
  );
}

interface ListsProps {
  item: GrantItem;
  name: string;
  label: string;
  grants: Grant[];
  roles: OrgRole[];
  members: Member[];
}

function Granted({ item, name, label, subjects }: Pick<ListsProps, 'item' | 'name' | 'label'> & { subjects: PeopleSubject[] }): ReactNode {
  const access = useAccess(item);
  const policies = takesPolicy(item.kind);
  return (
    <Group label={label} note={PEOPLE_NOTE} error={access.error} wide>
      {subjects.length === 0 ? <Text size="md" color="secondary">{NOBODY_LINE}</Text> : null}
      {subjects.map((subject) => (policies ? <PolicyRow key={subject.id} item={item} name={name} subject={subject} access={access} /> : <PlainRow key={subject.id} item={item} name={name} subject={subject} />))}
    </Group>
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

function Lists({ grants, roles, members, ...rest }: ListsProps): ReactNode {
  const split = splitPeople(grants, roles, members);
  return (
    <Groups>
      <Granted {...rest} subjects={split.granted} />
      <Without item={rest.item} name={rest.name} subjects={split.without} />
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
  if (grants.data === undefined || roles.data === undefined || organization.data === undefined)
    return (
      <Group label={label}>
        <RowsSkeleton rows={2} />
      </Group>
    );
  return <Lists item={item} name={name} label={label} grants={grants.data} roles={roles.data} members={organization.data.members} />;
}
