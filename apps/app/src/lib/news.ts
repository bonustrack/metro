import { useEffect, useSyncExternalStore } from 'react';
import { focusManager, useMutation, useMutationState, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { fetchNews, markNewsRead, type Change, type News } from '@metro-labs/client/api/news';
import { activeAccount } from '@metro-labs/client/auth/account';
import { currentOrganization, forOrganization } from '@metro-labs/client/auth/org-route';
import { orgKey } from './queries.js';
import { useSharedPoll } from './shared-poll.js';

const newsKey = (): string[] => orgKey('news', activeAccount()?.user.id ?? '');

export function useNews(): UseQueryResult<News> {
  const key = newsKey();
  const org = currentOrganization();
  useSharedPoll(org === null ? [] : [key], 60_000);
  return useQuery({ queryKey: key, queryFn: () => forOrganization(org, fetchNews), enabled: org !== null, staleTime: 5_000, refetchOnMount: true, refetchOnWindowFocus: true });
}

export function useUnreadNews(): number {
  const { data } = useNews();
  const pending = useMutationState({ filters: { mutationKey: newsKey(), status: 'pending' }, select: (mutation) => Number(mutation.state.variables) });
  if (data === undefined) return 0;
  const through = Math.max(data.read, ...pending);
  return data.news.filter((change) => change.id > through).length;
}

const subscribeFocus = (notify: () => void): (() => void) => focusManager.subscribe(notify);
const focused = (): boolean => focusManager.isFocused();

export function useNewsVisit({ news, read }: News) {
  const client = useQueryClient();
  const org = currentOrganization();
  const key = newsKey();
  const visible = useSyncExternalStore(subscribeFocus, focused, focused);
  const latest = news[0]?.id ?? 0;
  const { mutate, variables, isPending, error } = useMutation({
    mutationKey: key,
    mutationFn: (id: number) => forOrganization(org, () => markNewsRead(id)),
    onSuccess: async (saved) => {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData<News>(key, (current) => current === undefined ? undefined : {
        news: (current.news[0]?.id ?? 0) > (saved.news[0]?.id ?? 0) ? current.news : saved.news,
        read: Math.max(saved.read, current.read),
      });
    },
  });
  useEffect(() => {
    if (visible && latest > read && !isPending && variables !== latest) mutate(latest);
  }, [visible, latest, read, isPending, variables, mutate]);
  return { error: latest > read ? error : null, retry: () => { mutate(latest); } };
}

export function changeDays(news: Change[], since: number): Map<string, Change[]> {
  const days = new Map<string, Change[]>();
  for (const change of news) {
    if (change.id <= since) continue;
    const day = days.get(change.date);
    if (day === undefined) days.set(change.date, [change]);
    else day.push(change);
  }
  return days;
}
