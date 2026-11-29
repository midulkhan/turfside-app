import { RealtimeClient } from '@supabase/realtime-js';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, createElement, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { useConfig, useVenues } from './queries';

export type LiveState = 'live' | 'connecting' | 'polling';

let client: RealtimeClient | null = null;
let seq = 0;

/**
 * Live updates for all the owner's turfs (same feed as the dashboard and the player app).
 * The server touches `slot_updates(venue_id, day)` on every booking, closure or pause change;
 * any event (debounced 350 ms) refetches every query under 'live'. Nothing is read from the
 * socket itself. Without realtime, or while the socket isn't joined, poll every 20 s.
 */
export function useLiveUpdates(enabled: boolean): LiveState {
  const qc = useQueryClient();
  const rt = useConfig().data?.realtime;
  const ids = (useVenues().data ?? []).map((v) => v.id).slice(0, 25);
  const idKey = ids.join(',');
  const [joined, setJoined] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!enabled || !rt || !idKey) return;
    client ??= new RealtimeClient(`${rt.url.replace(/^http/, 'ws').replace(/\/+$/, '')}/realtime/v1`, {
      params: { apikey: rt.anonKey },
      heartbeatIntervalMs: 25_000,
    });
    const refresh = () => {
      if (timer.current) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        void qc.invalidateQueries({ queryKey: ['live'] });
      }, 350);
    };
    let ch = client.channel(`owner:${++seq}`);
    for (const id of idKey.split(',')) {
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: rt.table, filter: `venue_id=eq.${id}` }, refresh);
    }
    ch.subscribe((status) => {
      const ok = status === 'SUBSCRIBED';
      setJoined(ok);
      if (ok) refresh(); // catch anything missed while connecting
    });
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && client && !client.isConnected()) client.connect();
    });
    return () => {
      sub.remove();
      setJoined(false);
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      void client?.removeChannel(ch);
    };
  }, [enabled, rt, idKey, qc]);

  // Fallback: poll every 20 s while the app is in front and the socket isn't joined.
  useEffect(() => {
    if (!enabled || joined) return;
    const t = setInterval(() => {
      if (AppState.currentState === 'active') void qc.invalidateQueries({ queryKey: ['live'] });
    }, 20_000);
    return () => clearInterval(t);
  }, [enabled, joined, qc]);

  if (joined) return 'live';
  return rt === null ? 'polling' : rt ? 'connecting' : 'polling';
}

const LiveCtx = createContext<LiveState>('connecting');
/** Runs live updates once for the whole signed-in app. */
export function LiveProvider({ children }: { children: ReactNode }) {
  return createElement(LiveCtx.Provider, { value: useLiveUpdates(true) }, children);
}
export const useLive = () => useContext(LiveCtx);
