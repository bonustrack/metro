import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ChannelBudget } from '@metro-labs/client/api/chat-channel';
import type { Chat } from '@metro-labs/client/api/chats';
import { BUDGET_NOTE, budgetChoices, budgetLabel, budgetWords } from '../../lib/chat-budget.js';
import { saveChat } from '../../lib/chat-queries.js';
import { useHeldDraft } from '../../lib/use-action.js';
import { Dropdown, type MenuSide } from '../Dropdown.js';
import { PickerFrame, PickNote, PickRow, RowText } from './PickerParts.js';

const ROW = 28;
const GAP = 10;
const MENU_WIDTH = 280;

interface MenuProps {
  limit: number;
  side: MenuSide;
  room: number;
  onPick: (dollars: number) => void;
}

function BudgetMenu({ limit, side, room, onPick }: MenuProps): ReactNode {
  const [query, setQuery] = useState('');
  const choices = budgetChoices(limit, query);
  const submit = (): void => {
    const [only, more] = choices;
    if (only !== undefined && more === undefined) onPick(only);
  };
  return (
    <PickerFrame name="chat-budget" placeholder="Dollars a day" query={query} onQuery={setQuery} onSubmit={submit} side={side} room={room} width={MENU_WIDTH} footer={<PickNote text={BUDGET_NOTE} />}>
      {choices.map((dollars) => (
        <PickRow key={dollars} label={budgetLabel(dollars)} checked={dollars === limit} role="radio" onPress={() => { onPick(dollars); }}>
          <RowText text={budgetLabel(dollars)} />
        </PickRow>
      ))}
      {choices.length === 0 ? <PickNote text="Type an amount from 0 to 10,000." /> : null}
    </PickerFrame>
  );
}

export function BudgetRow({ chat, budget }: { chat: Chat; budget: ChannelBudget }): ReactNode {
  const client = useQueryClient();
  const draft = useHeldDraft<number>((next) => (next === budget.limit && budget.own ? null : saveChat(client, chat.id, { budget: next })), 'The budget was not saved.', 'chat budget');
  const shown = { ...budget, limit: draft.held ?? budget.limit };
  const words = <Text size="sm" numberOfLines={1}>{budgetWords(shown)}</Text>;
  const menu = (close: () => void, room: number, side: MenuSide): ReactNode => <BudgetMenu limit={shown.limit} side={side} room={room} onPick={(dollars) => { draft.save(dollars); close(); }} />;
  return (
    <Column>
      <Row align="center" gap={GAP} height={ROW}>
        <Text size="sm" color="secondary">Budget</Text>
        {chat.manage ? <Dropdown label={`Budget: ${budgetWords(shown)}. Change it`} align="start" menu={menu}>{words}</Dropdown> : words}
      </Row>
      {draft.error === null ? null : <Text size="xs" color="danger">{draft.error}</Text>}
    </Column>
  );
}
