export interface TextPart {
  type: 'text';
  text: string;
  note?: true;
  notice?: true;
}

const JOINED_NOTICE = 'Metro: the agent answers this message together with the next one, below.';

export const isJoinedNotice = (part: { type: string; text?: string }): boolean => part.type === 'text' && part.text === JOINED_NOTICE;
