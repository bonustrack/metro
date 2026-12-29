import type { ReportReason } from '@metro-labs/core/chat-report';

export const REASON_WORDS: Record<ReportReason, string> = {
  offensive: 'Hateful or offensive',
  sexual: 'Sexual content',
  dangerous: 'Dangerous or illegal',
  other: 'Something else',
};
