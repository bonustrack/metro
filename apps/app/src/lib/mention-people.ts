import { createContext } from 'react';
import type { ChatMention } from '@metro-labs/core/chat-mentions';

const NOBODY: readonly ChatMention[] = [];

export const MentionPeopleContext = createContext<readonly ChatMention[]>(NOBODY);
