import { type ReactElement, type ReactNode } from 'react';
import { FeedColumn } from './FeedColumn.js';

export function ChatFeed({ rows }: { rows: readonly ReactElement[] }): ReactNode {
  return <FeedColumn>{rows}</FeedColumn>;
}
