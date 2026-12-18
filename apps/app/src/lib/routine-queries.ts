import { type QueryClient, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { fetchRoutine, fetchRoutines, type Routine, type RoutinePage } from '@metro-labs/client/api/routines';
import { logError } from './log.js';
import { useLivePoll } from './live-state.js';
import { orgKey } from './queries.js';

const routinesKey = (): string[] => orgKey('routines');
const routineKey = (id: string): string[] => orgKey('routines', id);

export const useRoutinesQuery = (): UseQueryResult<Routine[] | null> =>
  useQuery({ queryKey: routinesKey(), queryFn: () => fetchRoutines(), staleTime: 15_000, refetchInterval: useLivePoll(30_000), refetchOnMount: true, retry: false });

export const useRoutineQuery = (id: string): UseQueryResult<RoutinePage> =>
  useQuery({ queryKey: routineKey(id), queryFn: () => fetchRoutine(id), staleTime: 5_000, refetchInterval: useLivePoll(15_000), refetchOnMount: true, retry: false });

export const refreshRoutines = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: routinesKey() });

export function keepRoutine(client: QueryClient, page: RoutinePage): void {
  client.setQueryData(routineKey(page.routine.id), page);
  client.invalidateQueries({ queryKey: routinesKey(), exact: true }).catch(logError('routines'));
}

export function dropRoutine(client: QueryClient, id: string): void {
  client.removeQueries({ queryKey: routineKey(id) });
  client.setQueryData<Routine[] | null>(routinesKey(), (now) => (now === undefined || now === null ? now : now.filter((routine) => routine.id !== id)));
}
