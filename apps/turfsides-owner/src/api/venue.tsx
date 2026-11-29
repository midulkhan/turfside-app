import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { prefs } from '@/lib/storage';

import { useVenues } from './queries';
import type { Venue } from './types';

type Ctx = {
  /** All the owner's turfs that aren't removed. */
  venues: Venue[];
  loading: boolean;
  /** The turf list couldn't be loaded (never shown as "no turfs"). */
  error: Error | null;
  retry: () => void;
  /** 'all' or one turf id (remembered on the phone). */
  selected: string;
  select: (id: string) => void;
  /** The chosen turf for pages that need one (falls back to the first). */
  venue: Venue | undefined;
  /** venueId for filters: undefined means all turfs. */
  filterId: string | undefined;
};
const VenueCtx = createContext<Ctx | null>(null);
const KEY = 'ts.owner.venue';

export function VenueProvider({ children }: { children: ReactNode }) {
  const q = useVenues();
  const [selected, setSelected] = useState('all');
  useEffect(() => {
    prefs.get(KEY).then((v) => v && setSelected(v));
  }, []);

  const value = useMemo<Ctx>(() => {
    const venues = (q.data ?? []).filter((v) => v.status !== 'suspended');
    // One turf: always that turf. A removed turf falls back to All.
    const sel = venues.length === 1 ? venues[0]!.id : venues.some((v) => v.id === selected) ? selected : 'all';
    const venue = venues.find((v) => v.id === sel) ?? venues[0];
    return {
      venues,
      loading: q.isPending,
      error: q.data ? null : q.error,
      retry: () => void q.refetch(),
      selected: sel,
      select: (id) => {
        setSelected(id);
        void prefs.set(KEY, id);
      },
      venue,
      filterId: sel === 'all' ? undefined : sel,
    };
  }, [q, selected]);

  return <VenueCtx.Provider value={value}>{children}</VenueCtx.Provider>;
}

export function useVenue() {
  const c = useContext(VenueCtx);
  if (!c) throw new Error('useVenue outside VenueProvider');
  return c;
}
