import type { ApprovalPart, ChatPart } from '@metro-labs/core/chat';
import { CHAT_ANSWER_MAX, type ChatAnswers, type ChatQuestion } from '@metro-labs/core/chat-question';

export type AskedPart = ApprovalPart & { questions: ChatQuestion[] };

export const isAsked = (part: ChatPart): part is AskedPart => part.type === 'approval' && part.questions !== undefined;

export const waitingQuestion = (parts: readonly ChatPart[]): AskedPart | null => parts.filter(isAsked).filter((part) => part.state === 'waiting').at(-1) ?? null;

export interface Picked {
  labels: readonly string[];
  other: string | null;
}

export const NO_PICK: Picked = { labels: [], other: null };

export function pickLabel(question: ChatQuestion, pick: Picked, label: string): Picked {
  if (!question.multiSelect) return { labels: [label], other: null };
  const labels = pick.labels.includes(label) ? pick.labels.filter((one) => one !== label) : [...pick.labels, label];
  return { ...pick, labels };
}

export const pickOther = (question: ChatQuestion, pick: Picked, text: string | null): Picked => (question.multiSelect ? { ...pick, other: text } : { labels: text === null ? pick.labels : [], other: text });

export function answerOf(question: ChatQuestion, pick: Picked): string | null {
  const labels = question.options.map((option) => option.label).filter((label) => pick.labels.includes(label));
  const other = pick.other?.replace(/\s+/g, ' ').trim() ?? '';
  const answer = [...labels, ...(other === '' ? [] : [other])].join(', ').slice(0, CHAT_ANSWER_MAX);
  return answer === '' ? null : answer;
}

export function answersOf(questions: readonly ChatQuestion[], picks: readonly Picked[]): ChatAnswers | null {
  const answers = questions.map((question, n) => answerOf(question, picks[n] ?? NO_PICK));
  if (answers.includes(null)) return null;
  return Object.fromEntries(questions.map((question, n) => [question.question, answers[n] ?? '']));
}

export const answerTo = (answers: ChatAnswers | undefined, question: string): string | null => (answers !== undefined && Object.hasOwn(answers, question) ? (answers[question] ?? null) : null);

export const answersAtOnce = (questions: readonly ChatQuestion[]): boolean => questions.length === 1 && questions[0]?.multiSelect === false;

export const questionName = (question: ChatQuestion, n: number): string => (question.header === '' ? `Question ${String(n + 1)}` : question.header);

export function askedWords(part: Pick<ApprovalPart, 'state'>, live: boolean, settled: boolean): string {
  if (part.state === 'allowed') return 'Answered.';
  if (part.state === 'denied') return 'Not answered.';
  if (live) return 'Waiting for an answer.';
  return settled ? 'No answer was given.' : 'Waiting for an answer.';
}
