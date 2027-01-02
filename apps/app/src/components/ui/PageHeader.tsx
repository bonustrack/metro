import { Fragment, type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE } from '@stage-labs/kit/tokens';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { InBar, useBar, useBarBack, useInBar } from '../shell/TopBar.js';
import { SkeletonText, type SkeletonWidth } from './Skeleton.js';
import { ICON_SIZE, PAGE_TOP } from './sizes.js';
import { useIsNarrow } from '../../lib/media.js';
import { SHRINK } from '../../lib/style.js';

export interface Crumb {
  label: string;
  href?: string;
  pending?: SkeletonWidth;
}

interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  crumbs?: Crumb[];
  leading?: ReactNode;
  action?: ReactNode;
  tabs?: ReactNode;
}

const CRUMBS_HEIGHT = 56;
const TITLE_HEIGHT = 56;
const TABS_TOP = 24;

const present = (node: ReactNode): boolean => node !== undefined && node !== null;

const backCrumb = (items: Crumb[] | undefined): Crumb | undefined => items?.findLast((item) => item.href !== undefined);

function CrumbLabel({ item, last }: { item: Crumb; last: boolean }): ReactNode {
  if (item.pending !== undefined) return <SkeletonText size="xs" width={item.pending} />;
  const text = (
    <Text size="xs" color={last ? undefined : 'secondary'} numberOfLines={1} style={SHRINK}>
      {item.label}
    </Text>
  );
  if (last || item.href === undefined) return text;
  return (
    <RouteLink to={item.href} label={item.label}>
      {text}
    </RouteLink>
  );
}

export function Crumbs({ items }: { items: Crumb[] }): ReactNode {
  const palette = useKitPalette();
  const back = backCrumb(items);
  return (
    <Row align="center" gap={8} minHeight={CRUMBS_HEIGHT} minWidth={0}>
      {back?.href === undefined ? null : (
        <RouteLink to={back.href} label={`Back to ${back.label}`}>
          <Icon name="arrowLeft" size={ICON_SIZE.lg} color={palette.link} />
        </RouteLink>
      )}
      {items.map((item, index) => {
        const last = index === items.length - 1;
        return (
          <Fragment key={`${String(index)}:${item.label}`}>
            <CrumbLabel item={item} last={last} />
            {last ? null : <Icon name="chevronRight" size={ICON_SIZE.sm} color={palette.sub} />}
          </Fragment>
        );
      })}
    </Row>
  );
}

const BAR_SCALE = FONT_SIZE.xl / FONT_SIZE.xs;

const barWidth = (width: SkeletonWidth): SkeletonWidth => (typeof width === 'number' ? Math.round(width * BAR_SCALE) : width);

function BarCrumb({ item }: { item: Crumb }): ReactNode {
  if (item.pending !== undefined) return <SkeletonText size="xl" width={barWidth(item.pending)} />;
  const text = (
    <Text size="xl" color="secondary" numberOfLines={1}>
      {item.label}
    </Text>
  );
  if (item.href === undefined) return text;
  return (
    <RouteLink to={item.href} label={item.label}>
      {text}
    </RouteLink>
  );
}

function BarTitle({ title, current }: { title: ReactNode; current: Crumb | undefined }): ReactNode {
  if (title === undefined && current?.pending !== undefined) return <SkeletonText size="xl" width={barWidth(current.pending)} />;
  const shown = title ?? current?.label;
  if (typeof shown !== 'string') return shown;
  return (
    <Text accessibilityRole="header" size="xl" numberOfLines={1} style={SHRINK}>
      {shown}
    </Text>
  );
}

function BarTrail({ crumbs = [], title }: { crumbs?: Crumb[]; title?: ReactNode }): ReactNode {
  const palette = useKitPalette();
  const narrow = useIsNarrow();
  const last = crumbs.at(-1);
  const current = last?.href === undefined ? last : undefined;
  const parents = narrow ? [] : current === undefined ? crumbs : crumbs.slice(0, -1);
  return (
    <Row align="center" gap={8} minWidth={0} style={SHRINK}>
      {parents.map((item, index) => (
        <Fragment key={`${String(index)}:${item.label}`}>
          <BarCrumb item={item} />
          <Icon name="chevronRight" size={ICON_SIZE.sm} color={palette.sub} />
        </Fragment>
      ))}
      <BarTitle title={title} current={current} />
    </Row>
  );
}

export function PageCrumbs({ items }: { items: Crumb[] }): ReactNode {
  const narrow = useIsNarrow();
  const bar = useBar();
  const back = backCrumb(items);
  useBarBack(back?.href);
  if (bar !== null) return <InBar title={<BarTrail crumbs={items} />} />;
  if (!narrow)
    return (
      <Column margin={{ top: -PAGE_TOP }}>
        <Crumbs items={items} />
      </Column>
    );
  return back === undefined ? null : <Crumbs items={[back]} />;
}

export function PageTitleSkeleton({ width }: { width: number }): ReactNode {
  return useInBar() ? <SkeletonText size="xl" width={width} /> : <SkeletonText size="2xl" fontWeight="semibold" width={width} />;
}

function Subtitle({ subtitle }: { subtitle: ReactNode }): ReactNode {
  if (!present(subtitle)) return null;
  if (typeof subtitle !== 'string') return subtitle;
  return (
    <Text size="xs" color="secondary" numberOfLines={2}>
      {subtitle}
    </Text>
  );
}

function Tabs({ tabs, top }: { tabs: ReactNode; top: number }): ReactNode {
  if (!present(tabs)) return null;
  return <Column margin={{ top }}>{tabs}</Column>;
}

function BarHeader({ title, subtitle, crumbs, leading, action, tabs }: PageHeaderProps): ReactNode {
  const head = present(leading) || present(subtitle);
  useBarBack(backCrumb(crumbs)?.href);
  return (
    <>
      <InBar title={<BarTrail crumbs={crumbs} title={title} />} action={present(action) ? <Row align="center" gap={12}>{action}</Row> : undefined} />
      {head || present(tabs) ? (
        <Column>
          {head ? (
            <Row align="center" gap={16} minWidth={0}>
              {leading}
              <Column weight={1} minWidth={0}>
                <Subtitle subtitle={subtitle} />
              </Column>
            </Row>
          ) : null}
          <Tabs tabs={tabs} top={head ? TABS_TOP : 0} />
        </Column>
      ) : null}
    </>
  );
}

function InlineHeader({ title, subtitle, crumbs, leading, action, tabs }: PageHeaderProps): ReactNode {
  return (
    <Column>
      {crumbs === undefined || crumbs.length === 0 ? null : <PageCrumbs items={crumbs} />}
      <Row align="center" justify="spaceBetween" gap={16} minHeight={TITLE_HEIGHT}>
        <Row align="center" gap={16} weight={1} minWidth={0}>
          {leading}
          <Column gap={2} weight={1} minWidth={0}>
            {typeof title === 'string' ? (
              <Text accessibilityRole="header" size="2xl" fontWeight="semibold" numberOfLines={2}>
                {title}
              </Text>
            ) : (
              title
            )}
            <Subtitle subtitle={subtitle} />
          </Column>
        </Row>
        {present(action) ? (
          <Row align="center" gap={12}>
            {action}
          </Row>
        ) : null}
      </Row>
      <Tabs tabs={tabs} top={TABS_TOP} />
    </Column>
  );
}

export function PageHeader(props: PageHeaderProps): ReactNode {
  return useBar() === null ? <InlineHeader {...props} /> : <BarHeader {...props} />;
}
