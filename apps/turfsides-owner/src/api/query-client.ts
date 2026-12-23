import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { AppState, Platform } from 'react-native';

import { ApiError } from './types';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      gcTime: 12 * 3600_000,
      // Retry once on network errors, never on 4xx.
      retry: (count, e) => e instanceof ApiError && e.code === 'network' && count < 1,
      refetchOnReconnect: true,
      // Ask even when the phone says it's offline: the page then says so, instead of loading for ever.
      networkMode: 'always',
    },
    mutations: { retry: 0, networkMode: 'always' },
  },
});

/** Saved between launches (shown at once while fresh data loads). Cleared on sign-in and sign-out. */
export const persister = createAsyncStoragePersister({ storage: AsyncStorage, key: 'ts.owner.cache', throttleTime: 1500 });
export const persistOptions = {
  persister,
  maxAge: 12 * 3600_000,
  buster: 'owner-v2',
  dehydrateOptions: {
    // Search results are never saved, nor which times are free (a day sheet from earlier could
    // show a time as open that someone has since booked).
    shouldDehydrateQuery: (q: { queryKey: readonly unknown[]; state: { status: string } }) =>
      q.state.status === 'success' &&
      !q.queryKey.includes('search') &&
      !JSON.stringify(q.queryKey).includes('"q":') &&
      !(q.queryKey[0] === 'live' && q.queryKey[1] === 'day'),
  },
};

export async function clearCache() {
  queryClient.clear();
  await persister.removeClient();
}

// The app coming to the foreground counts as window focus: everything stale refetches.
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (s) => focusManager.setFocused(s === 'active'));
  onlineManager.setEventListener((setOnline) => {
    const sub = Network.addNetworkStateListener((s) => setOnline(s.isConnected !== false));
    // The listener only hears changes: an app opened with no connection has to ask once.
    Network.getNetworkStateAsync()
      .then((s) => setOnline(s.isConnected !== false))
      .catch(() => {});
    return () => sub.remove();
  });
}
