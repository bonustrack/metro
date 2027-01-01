import { Fragment, type ReactElement, type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { ChatSidebar, SidebarBody, type SidebarProps } from './ChatSidebar.js';
import { ChatFeed } from './ChatFeed.js';
import { ChatScroll } from './ChatScroll.js';
import { BELOW_BAR, useFill } from './ChatTop.js';
import { FeedColumn } from './FeedColumn.js';
import type { FeedPlace } from '../../lib/chat-place.js';
import { WEB } from '../../lib/style.js';

interface LayoutProps {
  narrow: boolean;
  sideOpen: boolean;
  top: ReactNode;
  main: ReactNode;
  rows: ReactElement[] | null;
  place: FeedPlace;
  dock: ReactNode;
  sidebar: SidebarProps;
}

function Feed({ chat, main, rows, place }: Pick<LayoutProps, 'main' | 'rows' | 'place'> & { chat: string }): ReactNode {
  if (rows !== null) return <ChatFeed key={chat} rows={rows} place={place} />;
  return (
    <ChatScroll follow>
      <FeedColumn>{main}</FeedColumn>
    </ChatScroll>
  );
}

export function ChatLayout({ narrow, sideOpen, top, main, rows, place, dock, sidebar }: LayoutProps): ReactNode {
  return (
    <Column weight={1} style={useFill()}>
      {top}
      <Row weight={1} align={WEB ? 'start' : 'stretch'}>
        <Column weight={1} minWidth={0} style={BELOW_BAR}>
          {narrow && sideOpen ? (
            <ChatScroll follow={false}>
              <SidebarBody {...sidebar} />
            </ChatScroll>
          ) : (
            <Fragment>
              <Feed chat={sidebar.chat?.id ?? ''} main={main} rows={rows} place={place} />
              {dock}
            </Fragment>
          )}
        </Column>
        {!narrow && sideOpen ? <ChatSidebar {...sidebar} /> : null}
      </Row>
    </Column>
  );
}
