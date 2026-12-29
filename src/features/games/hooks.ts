import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import * as api from '@/features/api/client';
import { qk, useMyChallenges, useMyMatches } from '@/features/api/queries';
import type { Challenge, Match, MatchManage, Page } from '@/features/api/types';
import { useSession } from '@/features/session/session';
import { CLOSE_BEFORE_MS, daysOf, kickoffMs, type DayFilter } from '@/lib/games';
import { newIdempotencyKey } from '@/lib/ids';
import { dhakaInstant, dhakaToday, type DayKey } from '@/lib/time';

/** The time now, ticking every 20 s: countdowns, and games that close between refreshes. */
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/**
 * Refresh on a timer while the screen is in front and the app is open (requests without a booking have
 * no realtime event), and once when coming back to it. Returns whether the screen is in front.
 */
export function useFocusPoll(every: number, refresh: () => void) {
  const cb = useRef(refresh);
  useEffect(() => {
    cb.current = refresh;
  }, [refresh]);
  const front = useRef(true);
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      front.current = true;
      if (seen.current) cb.current();
      seen.current = true;
      const t = setInterval(() => {
        if (AppState.currentState === 'active') cb.current();
      }, every);
      return () => {
        front.current = false;
        clearInterval(t);
      };
    }, [every]),
  );
  return front;
}

/** One Idempotency-Key per thing being sent: the same until it succeeds or is refused. */
export function useIdempotency() {
  const key = useRef<string | null>(null);
  return useMemo(() => ({ get: () => (key.current ??= newIdempotencyKey()), done: () => (key.current = null) }), []);
}

// ── Lists ──────────────────────────────────────────────────────────────────

export type FeedItem = { id: string; at: number } & ({ kind: 'match'; m: Match } | { kind: 'challenge'; c: Challenge });

const MAX_PAGES = 10; // 200 games per day: far more than any day has
/** Every page for the chosen days (20 at a time), so the list is in true time order. */
async function allPages<T>(days: (DayKey | undefined)[], page: (day: DayKey | undefined, cursor: number) => Promise<Page<T>>) {
  const out: T[] = [];
  for (const day of days) {
    let cursor = 0;
    for (let i = 0; i < MAX_PAGES; i++) {
      const r = await page(day, cursor);
      out.push(...r.items);
      if (r.nextCursor == null) break;
      cursor = r.nextCursor;
    }
  }
  return out;
}

/**
 * Join as a player: booked games with open spots. Find an opponent: booked games that want a team and
 * requests without a booking, together. Soonest first; your own are in My games, not here.
 */
export function useGamesFeed(kind: 'players' | 'opponent', filter: DayFilter, near: { lat: number; lng: number } | null, now: number) {
  const { user } = useSession();
  const today = dhakaToday(now);
  const days = daysOf(filter, today);
  const lat = near?.lat;
  const lng = near?.lng;
  const opponents = kind === 'opponent';
  // The account is in the key: signing in changes what comes back (your status, names).
  const who = user?.id ?? 'guest';
  const games = useQuery({
    queryKey: ['matches', 'feed', kind, days, lat, lng, who],
    queryFn: ({ signal }) => allPages(days, (day, cursor) => api.getMatches({ type: kind, day, lat, lng }, cursor, signal)),
    staleTime: 20_000,
    gcTime: 5 * 60_000,
  });
  const requests = useQuery({
    queryKey: ['challenges', 'feed', days, lat, lng, who],
    queryFn: ({ signal }) => allPages(days, (day, cursor) => api.getChallenges({ day, lat, lng }, cursor, signal)),
    enabled: opponents,
    staleTime: 20_000,
    gcTime: 5 * 60_000,
  });

  const all = useMemo<FeedItem[] | null>(() => {
    if (!games.data || (opponents && !requests.data)) return null;
    const list: FeedItem[] = games.data.filter((m) => m.my !== 'owner').map((m) => ({ kind: 'match', id: m.id, at: kickoffMs(m), m }));
    if (opponents) for (const c of requests.data ?? []) if (c.my !== 'owner') list.push({ kind: 'challenge', id: c.id, at: dhakaInstant(c.day, c.from), c });
    return [...new Map(list.map((x) => [x.id, x])).values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  }, [games.data, requests.data, opponents]);
  // Between refreshes, one that has just closed leaves the list here too.
  const items = useMemo(
    () => all?.filter((x) => (x.kind === 'match' ? x.at - now > CLOSE_BEFORE_MS : x.c.open && x.c.closesAt > now)) ?? null,
    [all, now],
  );
  return {
    items,
    error: !items ? (games.error ?? (opponents ? requests.error : null)) : null,
    refetch: () => Promise.all([games.refetch(), opponents ? requests.refetch() : null]),
  };
}

// ── Yours ──────────────────────────────────────────────────────────────────

const LIVE = new Set<Match['status']>(['open', 'paused', 'full']);

/** What waits for your answer as a host: requests on your games, and challenges to your open requests. */
export function useNeedsAnswer() {
  const { user } = useSession();
  const hosting = useMyMatches(!!user);
  const mine = useMyChallenges(!!user);
  const live = (user && hosting.data?.matches.filter((m) => LIVE.has(m.status))) || [];
  const manage = useQueries({
    queries: live.map((m) => ({
      queryKey: qk.matchManage(m.id),
      queryFn: ({ signal }: { signal: AbortSignal }): Promise<MatchManage> => api.getMatchManage(m.id, signal),
      staleTime: 20_000,
    })),
  });
  const games = live.map((m, i) => ({ m, waiting: manage[i]?.data?.requests.length ?? 0 })).filter((x) => x.waiting > 0);
  const challenges = ((user && mine.data) || []).filter((c) => c.status === 'open' && (c.pendingCount ?? 0) > 0);
  return {
    games,
    challenges,
    count: games.reduce((n, x) => n + x.waiting, 0) + challenges.reduce((n, c) => n + (c.pendingCount ?? 0), 0),
  };
}

/** Refresh everything the Games tab shows (only what is on screen loads). */
export function useRefreshGames() {
  const qc = useQueryClient();
  return useCallback(
    () => Promise.all(['matches', 'challenges', 'match-manage'].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
    [qc],
  );
}
