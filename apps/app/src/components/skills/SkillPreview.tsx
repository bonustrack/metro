import { type ReactNode } from 'react';
import { View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Tabs } from '@stage-labs/kit/react-native/tabs';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE } from '@stage-labs/kit/tokens';
import { MarkdownBlock } from '../MarkdownBlock.js';
import { GroupTitle } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Readable } from '../ui/Layout.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { MESSAGE_LINE } from '../ui/sizes.js';
import { optionTabs } from '../../lib/option-tabs.js';
import { SKILL_MD } from '../../lib/skill-draft.js';
import { skillDoc, staysInSkill, viewTabs, type SkillDoc, type SkillView } from '../../lib/skill-preview.js';

const BROKEN = 'The front matter could not be read as keys and values, so it shows as written.';
const NO_FRONT_MATTER = 'This SKILL.md has no front matter. It must start with its name and description between two --- lines.';
const VIEW_GAP = 16;
const PREVIEW_GAP = 20;
const TAB_PENDING = [52, 30] as const;
const ROW_PENDING = [{ title: 38, detail: 132 }, { title: 76, detail: '92%' }] as const;
const BODY_PENDING = ['42%', 0, '100%', '97%', '64%', 0, '99%', '88%', '36%'] as const;

export function ViewTabs({ view, editable, onChange }: { view: SkillView; editable: boolean; onChange: (view: SkillView) => void }): ReactNode {
  return <Tabs variant="underline" {...optionTabs(viewTabs(editable), view, onChange)} />;
}

function Broken({ raw }: { raw: string }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column gap={8}>
      <Text size="xs" color="secondary">{BROKEN}</Text>
      <Column radius={4} padding={16} background={palette.border}>
        <Text size="md" selectable>{raw}</Text>
      </Column>
    </Column>
  );
}

function Meta({ doc, manifest }: { doc: SkillDoc; manifest: boolean }): ReactNode {
  if (doc.kind === 'broken') return <Broken raw={doc.raw} />;
  if (doc.kind === 'plain') return manifest ? <Text size="xs" color="secondary">{NO_FRONT_MATTER}</Text> : null;
  if (doc.rows.length === 0) return null;
  return (
    <View>
      {doc.rows.map((row) => <Item key={row.key} title={row.key} detail={row.value} detailLines={0} />)}
    </View>
  );
}

export function SkillPreview({ path, text }: { path: string; text: string }): ReactNode {
  const doc = skillDoc(text);
  return (
    <Readable gap={PREVIEW_GAP}>
      <Meta doc={doc} manifest={path === SKILL_MD} />
      {doc.body.trim() === '' ? null : <MarkdownBlock text={doc.body} size={FONT_SIZE.lg} lineHeight={MESSAGE_LINE} linkImages plainLink={staysInSkill} />}
    </Readable>
  );
}

function BodySkeleton(): ReactNode {
  return (
    <Column gap={6}>
      {BODY_PENDING.map((width, at) => <SkeletonText key={`${String(at)}:${String(width)}`} size="lg" width={width} />)}
    </Column>
  );
}

export function ViewFrame({ label, tabs, children }: { label: string; tabs: ReactNode; children: ReactNode }): ReactNode {
  return (
    <Column width="100%">
      <GroupTitle label={label} />
      <Column gap={VIEW_GAP}>
        {tabs}
        {children}
      </Column>
    </Column>
  );
}

function PendingTabs(): ReactNode {
  return (
    <Row gap={16} padding={{ y: 8 }}>
      {TAB_PENDING.map((width) => <SkeletonText key={width} size="lg" width={width} />)}
    </Row>
  );
}

export function PreviewSkeleton(): ReactNode {
  return (
    <Skeleton>
      <ViewFrame label={SKILL_MD} tabs={<PendingTabs />}>
        <Readable gap={PREVIEW_GAP}>
          <View>
            {ROW_PENDING.map((row) => <ItemSkeleton key={row.title} title={row.title} detail={row.detail} />)}
          </View>
          <BodySkeleton />
        </Readable>
      </ViewFrame>
    </Skeleton>
  );
}
