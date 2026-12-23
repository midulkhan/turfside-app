import { Geist_400Regular, Geist_500Medium, Geist_600SemiBold, Geist_700Bold, useFonts } from '@expo-google-fonts/geist';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { Stack, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { setStatusBarStyle, StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { persistOptions, queryClient } from '@/api/query-client';
import { PushManager } from '@/api/push';
import { LiveProvider } from '@/api/realtime';
import { SessionProvider, useSession } from '@/api/session';
import { VenueProvider } from '@/api/venue';
import { installDeviceLabel } from '@/lib/device';
import { stackPage, useSide } from '@/ui/page';
import { SideMenu } from '@/ui/side-menu';
import { Opening } from '@/ui/splash';
import { ThemeProvider, useTheme } from '@/ui/theme';

installDeviceLabel();
SplashScreen.preventAutoHideAsync().catch(() => {});
setStatusBarStyle('light'); // as early as JS can: iOS itself shows a black clock for a moment before this
SplashScreen.setOptions({ fade: false, duration: 80 }); // the same picture is already under it
setTimeout(() => SplashScreen.hideAsync().catch(() => {}), 8000);

/** Forms slide up as a card on iPhone. An iPad would float them in a small window: there they're ordinary pages. */
const FORM = { presentation: Platform.OS === 'ios' && Platform.isPad ? 'card' : 'modal' } as const;

/** Once per start: not again if the root is rebuilt (after an error screen, say). */
let splashPlayed = false;

function Navigator({ onReady }: { onReady: () => void }) {
  const { ready, user } = useSession();
  // The status bar colour comes from expo-status-bar (in Themed), not the navigator: the navigator's
  // own statusBarStyle needs a different iOS setting and logs an error on every screen change.
  const { c, loaded: themeLoaded } = useTheme();
  const [fonts, fontError] = useFonts({
    Geist_400Regular,
    Geist_500Medium,
    Geist_600SemiBold,
    Geist_700Bold,
    'Taka-Medium': require('@/assets/fonts/Taka-Medium.ttf'),
    'Taka-Bold': require('@/assets/fonts/Taka-Bold.ttf'),
    'Taka-ExtraBold': require('@/assets/fonts/Taka-ExtraBold.ttf'),
  });
  const side = useSide();
  const [fontWaitOver, setFontWaitOver] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setFontWaitOver(true), 4000);
    return () => clearTimeout(t);
  }, []);
  const appReady = ready && themeLoaded && (fonts || !!fontError || fontWaitOver);
  useEffect(() => {
    if (appReady) onReady(); // the opening animation fades into the app
  }, [appReady, onReady]);
  if (!appReady) return null;

  const stack = (
    <Stack screenLayout={stackPage} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, ...(side ? { animation: 'fade' as const } : {}) }}>
      <Stack.Protected guard={!user}>
        <Stack.Screen name="sign-in" options={{ animation: 'fade' }} />
        <Stack.Screen name="sign-up" />
      </Stack.Protected>
      <Stack.Protected guard={!!user}>
        <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
        <Stack.Screen name="today" />
        <Stack.Screen name="booking/[id]" />
        <Stack.Screen name="walkin" options={FORM} />
        <Stack.Screen name="walkin-edit" options={FORM} />
        <Stack.Screen name="close-time" options={FORM} />
        <Stack.Screen name="notifications" />
        <Stack.Screen name="payouts" />
        <Stack.Screen name="closures" />
        <Stack.Screen name="reviews" />
        <Stack.Screen name="tournaments" />
        <Stack.Screen name="profile" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="search" options={{ animation: 'fade' }} />
        <Stack.Screen name="reports" />
        <Stack.Screen name="staff" />
        <Stack.Screen name="customers" />
        <Stack.Screen name="payout-account" />
        <Stack.Screen name="promos" />
        <Stack.Screen name="addons" />
        <Stack.Screen name="customer/[key]" />
        <Stack.Screen name="turfs" />
        <Stack.Screen name="turf/[id]" />
        <Stack.Screen name="tournament/[id]" />
        <Stack.Screen name="tournament/edit" options={FORM} />
      </Stack.Protected>
      {/* Signed in or not. Last, so it never becomes the first screen. */}
      <Stack.Screen name="legal/index" />
      <Stack.Screen name="legal/[doc]" />
    </Stack>
  );
  return user ? (
    <VenueProvider>
      <LiveProvider>
        {/* Sideways on a tablet (and on a Mac) the menu stays at the left of every page. */}
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: c.bg }}>
          {side ? <SideMenu key="menu" /> : null}
          <View key="pages" style={{ flex: 1 }}>
            {stack}
          </View>
        </View>
        {Platform.OS === 'web' ? null : <PushManager />}
      </LiveProvider>
    </VenueProvider>
  ) : (
    stack
  );
}

function Themed({ opening, children }: { opening: boolean; children: ReactNode }) {
  const { c, dark } = useTheme();
  // The window behind the app: on older Android (11–14, also in Expo Go) it shows under the
  // navigation bar and around a letterboxed tablet window, and is white unless set.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(c.bg).catch(() => {});
  }, [c.bg]);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {/* White on the dark opening, then the theme's. */}
      <StatusBar style={opening || dark ? 'light' : 'dark'} />
      {children}
    </View>
  );
}

export default function RootLayout() {
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  const [splashDone, setSplashDone] = useState(splashPlayed);
  const finishSplash = useCallback(() => {
    splashPlayed = true;
    setSplashDone(true);
  }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
          <ThemeProvider>
            <SessionProvider>
              <Themed opening={!splashDone}>
                <Navigator onReady={onReady} />
                {!splashDone ? <Opening appReady={ready} onDone={finishSplash} /> : null}
              </Themed>
            </SessionProvider>
          </ThemeProvider>
        </PersistQueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** Start-up crash: show what happened instead of a blank screen (plain RN, no providers). */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);
  return (
    <View style={{ flex: 1, backgroundColor: '#f4f5f0', paddingTop: 64, paddingHorizontal: 20 }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: '#12171a' }}>The app didn’t open</Text>
      <Text style={{ marginTop: 8, fontSize: 15, color: '#12171a' }}>Your bookings and money are safe. Try again, or update the app if it keeps happening.</Text>
      <ScrollView style={{ marginTop: 16, maxHeight: 360, flexGrow: 0 }}>
        <Text selectable style={{ fontSize: 12, color: '#12171a' }}>
          {String(error?.message ?? error)}
        </Text>
      </ScrollView>
      <Pressable onPress={retry} style={{ marginTop: 20, height: 52, borderRadius: 14, backgroundColor: '#12171a', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: '#fff', fontSize: 16, fontWeight: '600' }}>Try again</Text>
      </Pressable>
    </View>
  );
}
