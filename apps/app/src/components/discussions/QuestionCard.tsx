import { type ReactNode, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { TextField } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import { CHAT_ANSWER_MAX, type ChatAnswers, type ChatQuestion, type QuestionOption } from '@metro-labs/core/chat-question';
import type { ChatPerson } from '@metro-labs/client/api/chats';
import { activeAccount } from '@metro-labs/client/auth/account';
import { Icon } from '../Icon.js';
import { hideRailTip, topTip } from '../shell/RailTip.js';
import { useHover } from '../ui/hover.js';
import { RoundButton } from '../ui/RoundButton.js';
import { CHAT_LINE, ICON_SIZE } from '../ui/sizes.js';
import { onlyAnswerer } from '../../lib/chat-askers.js';
import type { Conversation } from '../../lib/chat-conversation.js';
import { answerOf, answersAtOnce, answersOf, NO_PICK, pickLabel, pickOther, questionName, waitingQuestion, type AskedPart, type Picked } from '../../lib/chat-question.js';
import { replyGoing } from '../../lib/chat-turn.js';
import { queryError } from '../../lib/queries.js';
import { hoverColor } from '../../lib/theme.js';
import { webOnly } from '../../lib/style.js';

const MARK = 16;
const TICK = 12;
const ROOM = 0.4;

const styles = StyleSheet.create({
  option: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8 },
  mark: { width: MARK, height: MARK, marginTop: (CHAT_LINE - MARK) / 2, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  round: { borderRadius: MARK / 2 },
  square: { borderRadius: 4 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 26, paddingHorizontal: 10, borderRadius: 13 },
  off: { opacity: 0.5 },
  skip: { marginRight: -6, marginVertical: -4 },
  list: { marginHorizontal: -10 },
  centered: { alignItems: 'center' },
  level: { marginTop: 0 },
});

type AnswerQuestion = (approval: string, allow: boolean, answers?: ChatAnswers) => Promise<void>;

function Mark({ multi, on, level = false }: { multi: boolean; on: boolean; level?: boolean }): ReactNode {
  const palette = useKitPalette();
  const frame = StyleSheet.flatten([styles.mark, multi ? styles.square : styles.round, level ? styles.level : null, { borderColor: on ? palette.link : palette.sub, backgroundColor: on ? palette.link : 'transparent' }]);
  const dot = StyleSheet.flatten([styles.dot, { backgroundColor: palette.bg }]);
  const tick = multi ? <Icon name="check" size={TICK} color={palette.bg} /> : <View style={dot} />;
  return <View style={frame}>{on ? tick : null}</View>;
}

interface RowState {
  multi: boolean;
  on: boolean;
  off: boolean;
}

function useRowFrame(on: boolean, off: boolean): { frame: ViewStyle; hover: ReturnType<typeof useHover>[1] } {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const lit = on || (hovered && !off);
  return { frame: StyleSheet.flatten([styles.option, lit ? { backgroundColor: hoverColor(palette) } : null, off ? styles.off : null]), hover };
}

function OptionRow({ option, multi, on, off, onPress }: { option: QuestionOption; onPress: () => void } & RowState): ReactNode {
  const { frame, hover } = useRowFrame(on, off);
  return (
    <Pressable accessibilityRole={multi ? 'checkbox' : 'radio'} accessibilityLabel={option.label} accessibilityState={{ checked: on, disabled: off }} disabled={off} onPress={onPress} style={frame} {...hover}>
      <Mark multi={multi} on={on} />
      <Column weight={1} minWidth={0} gap={2}>
        <Text size="md" fontWeight={on ? 'semibold' : undefined}>{option.label}</Text>
        {option.description === '' ? null : <Text size="sm" color="secondary">{option.description}</Text>}
      </Column>
    </Pressable>
  );
}

function OtherRow({ text, multi, off, onText, onEnter }: { text: string | null; multi: boolean; off: boolean; onText: (text: string | null) => void; onEnter: () => void }): ReactNode {
  const palette = useKitPalette();
  const on = text !== null;
  const [focus, setFocus] = useState(0);
  const { frame, hover } = useRowFrame(on, off);
  const press = (): void => {
    if (on && multi) {
      onText(null);
      return;
    }
    onText(text ?? '');
    setFocus((n) => n + 1);
  };
  return (
    <Pressable accessibilityRole={multi ? 'checkbox' : 'radio'} accessibilityLabel="Something else" accessibilityState={{ checked: on, disabled: off }} disabled={off} onPress={press} style={[frame, styles.centered]} {...hover}>
      <Mark multi={multi} on={on} level />
      <Column weight={1} minWidth={0}>
        <TextField
          appearance="plain"
          value={text ?? ''}
          placeholder="Something else"
          disabled={off}
          onChangeText={onText}
          onSubmit={onEnter}
          focusNonce={focus === 0 ? undefined : focus}
          inputProps={{ onFocus: () => { if (!on) onText(''); } }}
          fontSize={FONT_SIZE.md}
          fontFamily={fontName.sans}
          color={palette.link}
          placeholderColor={palette.sub}
          paddingX={0}
          paddingY={0}
          lineHeight={CHAT_LINE}
          maxLength={CHAT_ANSWER_MAX}
        />
      </Column>
    </Pressable>
  );
}

function StepChip({ name, current, done, onPress }: { name: string; current: boolean; done: boolean; onPress: () => void }): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const lit = current || hovered;
  const frame = StyleSheet.flatten([styles.chip, current ? { backgroundColor: hoverColor(palette) } : null]);
  return (
    <Pressable accessibilityRole="tab" accessibilityLabel={name} accessibilityState={{ selected: current }} onPress={onPress} style={frame} {...hover}>
      {done ? <Icon name="check" size={TICK} color={lit ? palette.link : palette.sub} /> : null}
      <Text size="sm" color={lit ? 'link' : 'secondary'} fontWeight={current ? 'semibold' : undefined} numberOfLines={1}>{name}</Text>
    </Pressable>
  );
}

interface Asking {
  step: number;
  picks: readonly Picked[];
  busy: boolean;
  failed: string | null;
  sent: boolean;
  go: (step: number) => void;
  choose: (label: string) => void;
  other: (text: string | null) => void;
  forward: () => void;
  skip: () => void;
}

function useAsking(part: AskedPart, onAnswer: AnswerQuestion): Asking {
  const { questions } = part;
  const last = questions.length - 1;
  const [picks, setPicks] = useState<readonly Picked[]>(() => questions.map(() => NO_PICK));
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const question = questions[step];
  const send = (allow: boolean, answers?: ChatAnswers): void => {
    setBusy(true);
    setFailed(null);
    onAnswer(part.id, allow, answers)
      .then(() => { setSent(true); })
      .catch((err: unknown) => { setFailed(queryError(err, 'The answer did not reach the agent.')); })
      .finally(() => { setBusy(false); });
  };
  const put = (next: Picked): readonly Picked[] => {
    const all = picks.map((pick, n) => (n === step ? next : pick));
    setPicks(all);
    return all;
  };
  const submit = (all: readonly Picked[]): void => {
    const answers = answersOf(questions, all);
    if (answers !== null) send(true, answers);
  };
  const choose = (label: string): void => {
    if (question === undefined) return;
    const all = put(pickLabel(question, picks[step] ?? NO_PICK, label));
    if (answersAtOnce(questions)) submit(all);
    else if (!question.multiSelect && step < last) setStep(step + 1);
  };
  const other = (text: string | null): void => {
    if (question !== undefined) put(pickOther(question, picks[step] ?? NO_PICK, text));
  };
  const forward = (): void => {
    if (step < last) setStep(step + 1);
    else submit(picks);
  };
  return { step, picks, busy, failed, sent, go: setStep, choose, other, forward, skip: () => { send(false); } };
}

function Head({ questions, asking, off }: { questions: readonly ChatQuestion[]; asking: Asking; off: boolean }): ReactNode {
  const palette = useKitPalette();
  const first = questions[0];
  return (
    <Row align="center" gap={8} minHeight={32}>
      <Row weight={1} minWidth={0} align="center" gap={6} wrap>
        {questions.length > 1 || first === undefined ? (
          questions.map((one, n) => (
            <StepChip key={one.question} name={questionName(one, n)} current={n === asking.step} done={answerOf(one, asking.picks[n] ?? NO_PICK) !== null} onPress={() => { asking.go(n); }} />
          ))
        ) : (
          <>
            <Icon name="question" size={ICON_SIZE.sm} color={palette.sub} />
            <Text size="sm" color="secondary" numberOfLines={1}>{first.header === '' ? 'Question' : first.header}</Text>
          </>
        )}
      </Row>
      {off ? null : (
        <View style={styles.skip}>
          <RoundButton ghost label="Skip the question" icon="close" disabled={asking.busy} onPress={asking.skip} tip={topTip('Skip')} />
        </View>
      )}
    </Row>
  );
}

function Foot({ questions, asking }: { questions: readonly ChatQuestion[]; asking: Asking }): ReactNode {
  const { step, picks, busy } = asking;
  const question = questions[step];
  const pick = picks[step] ?? NO_PICK;
  if (question === undefined || (answersAtOnce(questions) && pick.other === null)) return null;
  const end = step === questions.length - 1;
  const ready = end ? answersOf(questions, picks) !== null : answerOf(question, pick) !== null;
  return (
    <Row align="center" justify="end" gap={8}>
      {step > 0 ? <Button color="secondary" size="sm" label="Back" disabled={busy} onPress={() => { asking.go(step - 1); }} /> : null}
      <Button variant="primary" size="sm" label={end ? 'Submit' : 'Next'} loading={busy && end} disabled={busy || !ready} onPress={asking.forward} />
    </Row>
  );
}

export function QuestionCard({ part, only, onAnswer }: { part: AskedPart; only: string | null | undefined; onAnswer: AnswerQuestion }): ReactNode {
  const palette = useKitPalette();
  const { height } = useWindowDimensions();
  const asking = useAsking(part, onAnswer);
  useEffect(() => hideRailTip, []);
  const question = part.questions[asking.step];
  if (asking.sent || question === undefined) return null;
  const off = only !== null || asking.busy;
  const pick = asking.picks[asking.step] ?? NO_PICK;
  const room = { maxHeight: Math.round(height * ROOM) };
  const lifted = webOnly({ boxShadow: `0 8px 28px ${palette.bg}` });
  return (
    <Column padding={{ bottom: 8 }}>
      <Column radius="sm" gap={8} padding={{ x: 14, top: 8, bottom: 12 }} background={palette.border} style={lifted}>
        <Head questions={part.questions} asking={asking} off={only !== null} />
        <Text size="md" fontWeight="semibold" selectable>{question.question}</Text>
        <ScrollView style={[room, styles.list]} keyboardShouldPersistTaps="handled">
          <Column gap={2} accessibilityRole={question.multiSelect ? undefined : 'radiogroup'}>
            {question.options.map((option) => (
              <OptionRow key={option.label} option={option} multi={question.multiSelect} on={pick.labels.includes(option.label)} off={off} onPress={() => { asking.choose(option.label); }} />
            ))}
            <OtherRow key={question.question} text={pick.other} multi={question.multiSelect} off={off} onText={asking.other} onEnter={asking.forward} />
          </Column>
        </ScrollView>
        {typeof only === 'string' ? <Text size="sm" color="secondary">{only}</Text> : <Foot questions={part.questions} asking={asking} />}
        {asking.failed === null ? null : <Text size="sm" color="danger">{asking.failed}</Text>}
      </Column>
    </Column>
  );
}

interface QuestionDockProps {
  talk: Conversation;
  people: readonly ChatPerson[];
  guests: readonly string[];
  onReply: AnswerQuestion;
  onPost: AnswerQuestion;
}

export function QuestionDock({ talk, people, guests, onReply, onPost }: QuestionDockProps): ReactNode {
  const { reply, post } = talk;
  const asked = talk.watched && replyGoing(reply.live) ? waitingQuestion(reply.live.parts) : null;
  if (asked !== null) return <QuestionCard key={asked.id} part={asked} only={onlyAnswerer(talk.asker, activeAccount()?.user.id ?? null, people, talk.status, guests)} onAnswer={onReply} />;
  const posted = post !== null && !post.done ? waitingQuestion(post.parts) : null;
  return posted === null ? null : <QuestionCard key={posted.id} part={posted} only={null} onAnswer={onPost} />;
}
