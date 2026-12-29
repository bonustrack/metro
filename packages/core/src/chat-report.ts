export const REPORT_REASONS = ['offensive', 'sexual', 'dangerous', 'other'] as const;

export type ReportReason = (typeof REPORT_REASONS)[number];

export const reportReasonOf = (value: unknown): ReportReason | null => REPORT_REASONS.find((reason) => reason === value) ?? null;
