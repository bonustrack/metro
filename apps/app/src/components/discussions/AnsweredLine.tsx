import { type ReactNode } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Text } from '@stage-labs/kit/react-native/text';
import { nameIn } from '../AgentModel.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { answeredWords, type AnsweredBy, type OtherModel } from '../../lib/chat-answered.js';
import { listQuery } from '../../lib/model-queries.js';

const fallbackOf = (other: OtherModel): string => other.fallback;

export function AnsweredLine({ answered }: { answered: AnsweredBy }): ReactNode {
  const lists = useQueries({ queries: answered.others.map((other) => listQuery(other.connection ?? '')) });
  const settled = answered.others.every((other, at) => {
    const list = lists[at];
    return other.connection === null || (list !== undefined && (list.data !== undefined || list.error !== null));
  });
  if (!settled) return <SkeletonText size="sm" sample={answeredWords(answered, fallbackOf)} />;
  const nameOf = (other: OtherModel, at: number): string => {
    const listed = nameIn(lists[at]?.data, other.model);
    return listed === other.model ? other.fallback : listed;
  };
  return <Text size="sm" color="secondary">{answeredWords(answered, nameOf)}</Text>;
}
