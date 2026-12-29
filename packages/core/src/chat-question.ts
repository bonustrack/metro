import { isRecord } from './is-record.js';

export const QUESTION_TOOL = 'AskUserQuestion';
const QUESTIONS_MAX = 4;
const QUESTION_OPTIONS_MIN = 2;
const QUESTION_OPTIONS_MAX = 4;
const QUESTION_TEXT_MAX = 1_000;
const QUESTION_HEADER_MAX = 60;
const OPTION_LABEL_MAX = 200;
export const CHAT_ANSWER_MAX = 2_000;

export interface QuestionOption {
  label: string;
  description: string;
}

export interface ChatQuestion {
  question: string;
  header: string;
  options: QuestionOption[];
  multiSelect: boolean;
}

export type ChatAnswers = Record<string, string>;

export interface ChatDecision {
  allow: boolean;
  answers?: ChatAnswers;
}

const text = (raw: unknown, max: number): string | null => (typeof raw === 'string' && raw.trim() !== '' && raw.length <= max ? raw : null);

function optionOf(raw: unknown): QuestionOption | null {
  const label = isRecord(raw) ? text(raw.label, OPTION_LABEL_MAX) : null;
  if (!isRecord(raw) || label === null) return null;
  const description = typeof raw.description === 'string' && raw.description.length <= QUESTION_TEXT_MAX ? raw.description : '';
  return { label, description };
}

function optionsOf(raw: unknown): QuestionOption[] | null {
  if (!Array.isArray(raw) || raw.length < QUESTION_OPTIONS_MIN || raw.length > QUESTION_OPTIONS_MAX) return null;
  const options = raw.map(optionOf).filter((option): option is QuestionOption => option !== null);
  return options.length === raw.length && new Set(options.map((option) => option.label)).size === options.length ? options : null;
}

function questionOf(raw: unknown): ChatQuestion | null {
  if (!isRecord(raw)) return null;
  const question = text(raw.question, QUESTION_TEXT_MAX);
  const options = optionsOf(raw.options);
  if (question === null || options === null) return null;
  const header = typeof raw.header === 'string' ? raw.header.trim().slice(0, QUESTION_HEADER_MAX) : '';
  return { question, header, options, multiSelect: raw.multiSelect === true };
}

export function questionsOf(raw: unknown): ChatQuestion[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > QUESTIONS_MAX) return null;
  const questions = raw.map(questionOf).filter((question): question is ChatQuestion => question !== null);
  return questions.length === raw.length && new Set(questions.map((one) => one.question)).size === questions.length ? questions : null;
}

export function chatAnswersOf(raw: unknown): ChatAnswers | null {
  if (!isRecord(raw)) return null;
  const entries = Object.entries(raw);
  if (entries.length === 0 || entries.length > QUESTIONS_MAX) return null;
  const kept = entries.filter((entry): entry is [string, string] => text(entry[0], QUESTION_TEXT_MAX) !== null && text(entry[1], CHAT_ANSWER_MAX) !== null);
  return kept.length === entries.length ? Object.fromEntries(kept.map(([question, answer]) => [question, answer.trim()])) : null;
}

export function answersTo(questions: readonly ChatQuestion[] | null, answers: ChatAnswers | null): ChatAnswers | null {
  if (questions === null || answers === null) return null;
  const known = questions.flatMap((one): [string, string][] => (Object.hasOwn(answers, one.question) ? [[one.question, answers[one.question] ?? '']] : []));
  return known.length === questions.length ? Object.fromEntries(known) : null;
}

const REASON_MAX = 300;
const PRIVATE_INPUT_TOOL = 'mcp__metro__generate_video';

export interface AskReason {
  reason?: string;
}

export const reasonOf = (tool: string, raw: unknown): AskReason => (tool !== PRIVATE_INPUT_TOOL && typeof raw === 'string' && raw.trim() !== '' ? { reason: raw.trim().slice(0, REASON_MAX) } : {});

export function askedFieldsOf(raw: Record<string, unknown>): { questions?: ChatQuestion[]; answers?: ChatAnswers } {
  const questions = questionsOf(raw.questions);
  if (questions === null) return {};
  const answers = answersTo(questions, chatAnswersOf(raw.answers));
  return answers === null ? { questions } : { questions, answers };
}
