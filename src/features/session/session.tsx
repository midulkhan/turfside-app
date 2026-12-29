import { router } from 'expo-router';
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import * as api from '@/features/api/client';
import { tokens } from '@/features/api/tokens';
import type { AuthResult, User } from '@/features/api/types';
import { KNOWN_AREAS } from '@/lib/places';
import { persister, queryClient } from '@/lib/query-client';
import { prefs } from '@/lib/storage';

/** The location Explore searches around. `savedId` links it to a saved location. */
export type Place = {
  name: string;
  city: string;
  lat: number;
  lng: number;
  source: 'gps' | 'map' | 'manual' | 'saved';
  savedId?: string;
  label?: string;
};

type SessionState = {
  ready: boolean;
  onboarded: boolean;
  user: User | null;
  place: Place;
  completeOnboarding: () => void;
  /** Store the tokens from sign-in / sign-up and enter the app. */
  signIn: (auth: AuthResult) => Promise<void>;
  signOut: () => Promise<void>;
  /** Replace the cached profile after an edit (e.g. a new photo). */
  updateUser: (u: User) => void;
  setPlace: (p: Place) => void;
  /** False until they choose a location: `place` is then only a default, so never show distances from it. */
  placeSet: boolean;
  /** Explore's distance filter (km): remembered across tabs and app restarts. */
  radiusKm: number;
  setRadiusKm: (km: number) => void;
};

/** Explore's starting distance (km), until the user picks another. */
export const DEFAULT_RADIUS_KM = 5;

const SessionContext = createContext<SessionState | null>(null);
const DEFAULT_PLACE: Place = { ...KNOWN_AREAS[0], source: 'manual' };

/** Drop every cached response (bookings, saved turfs…) so the next account never sees them. */
async function clearUserData() {
  queryClient.clear();
  await persister.removeClient();
  await prefs.remove('ts.user');
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [onboarded, setOnboarded] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [place, setPlaceState] = useState<Place>(DEFAULT_PLACE);
  const [placeSet, setPlaceSet] = useState(false);
  const [radiusKm, setRadiusState] = useState(DEFAULT_RADIUS_KM);

  useEffect(() => {
    // All reads in parallel so start-up is a single round trip to storage.
    Promise.all([prefs.get('ts.onboarded'), prefs.get('ts.user'), prefs.get('ts.place'), prefs.get('ts.radius'), tokens.load()])
      .then(([ob, u, p, r]) => {
        const km = Number(r);
        if (Number.isInteger(km) && km >= 1 && km <= 100) setRadiusState(km);
        setOnboarded(ob === '1');
        // A cached profile only counts if there is a refresh token to back it.
        if (u && tokens.refresh) setUser(JSON.parse(u));
        else if (u) prefs.remove('ts.user');
        if (p) {
          setPlaceState(JSON.parse(p));
          setPlaceSet(true);
        }
      })
      .catch(() => {})
      .finally(() => setReady(true));
    // Start-up never waits on storage for more than 3 s (the reads above still apply when they land).
    const t = setTimeout(() => setReady(true), 3000);
    return () => clearTimeout(t);
  }, []);

  // Refresh the profile in the background (roles may have changed). A revoked
  // session surfaces as an "expired" event from the HTTP layer below.
  const signedIn = !!user;
  useEffect(() => {
    if (!signedIn) return;
    const ctrl = new AbortController();
    api
      .me(ctrl.signal)
      .then((u) => {
        setUser(u);
        prefs.set('ts.user', JSON.stringify(u));
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [signedIn]);

  useEffect(
    () =>
      tokens.onExpired(() => {
        clearUserData().finally(() => setUser(null));
      }),
    [],
  );

  const completeOnboarding = useCallback(() => {
    setOnboarded(true);
    prefs.set('ts.onboarded', '1');
  }, []);

  const signIn = useCallback(async (auth: AuthResult) => {
    queryClient.clear(); // nothing from a previous account survives
    await tokens.set(auth.accessToken, auth.refreshToken);
    await prefs.set('ts.user', JSON.stringify(auth.user)); // profile only, no secrets
    setOnboarded(true);
    prefs.set('ts.onboarded', '1');
    setUser(auth.user);
  }, []);

  const signOut = useCallback(async () => {
    await api.logout().catch(() => {}); // revoke the refresh token server-side (best effort); also drops this phone's push token
    await prefs.remove('ts.pushToken').catch(() => {});
    await tokens.clear();
    await clearUserData();
    setUser(null);
    // Back to the home page, so signing in again starts there and not on the page they left.
    if (router.canDismiss()) router.dismissAll();
    router.replace('/explore');
  }, []);

  const updateUser = useCallback((u: User) => {
    setUser(u);
    prefs.set('ts.user', JSON.stringify(u));
  }, []);

  const setPlace = useCallback((p: Place) => {
    setPlaceState(p);
    setPlaceSet(true);
    prefs.set('ts.place', JSON.stringify(p));
  }, []);

  const setRadiusKm = useCallback((km: number) => {
    setRadiusState(km);
    prefs.set('ts.radius', String(km));
  }, []);

  const value = useMemo(
    () => ({ ready, onboarded, user, place, completeOnboarding, signIn, signOut, updateUser, setPlace, placeSet, radiusKm, setRadiusKm }),
    [ready, onboarded, user, place, completeOnboarding, signIn, signOut, updateUser, setPlace, placeSet, radiusKm, setRadiusKm],
  );
  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession() {
  const ctx = use(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}
