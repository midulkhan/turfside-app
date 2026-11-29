import { router } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { API_URL } from '@/api/http';
import { useConfig } from '@/api/queries';
import { useLive } from '@/api/realtime';
import { Button, Card, Header, Segments, T } from '@/ui/kit';
import { useTheme, type ThemePref } from '@/ui/theme';

export default function Settings() {
  const { c, pref, setPref } = useTheme();
  const insets = useSafeAreaInsets();
  const config = useConfig();
  const live = useLive();

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Settings" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 12 }}>
        <Card style={{ gap: 10 }}>
          <View>
            <T weight="semibold">Appearance</T>
            <T size={12} color={c.dim}>
              Light, dark, or follow your device.
            </T>
          </View>
          <Segments<ThemePref>
            items={[
              { key: 'light', label: 'Light' },
              { key: 'dark', label: 'Dark' },
              { key: 'system', label: 'Automatic' },
            ]}
            value={pref}
            onChange={setPref}
          />
        </Card>

        <Card style={{ gap: 10 }}>
          <View>
            <T weight="semibold">Account & security</T>
            <T size={12} color={c.dim}>
              Your name, photo, password, 2-step sign-in and signed-in devices.
            </T>
          </View>
          <Button small kind="outline" label="Open profile" onPress={() => router.push('/profile')} style={{ alignSelf: 'flex-start' }} />
        </Card>

        <Card style={{ gap: 6 }}>
          <T weight="semibold">Connection</T>
          <T size={13} color={c.dim}>
            Server: {API_URL.replace(/^https?:\/\//, '')}
          </T>
          <T size={13} color={c.dim}>
            Live updates: {live === 'live' ? 'On' : live === 'connecting' ? 'Connecting…' : 'Refreshing every 20 seconds'}
          </T>
          {config.data ? (
            <T size={13} color={c.dim}>
              Bookings open up to {config.data.horizonDays} days ahead
            </T>
          ) : null}
        </Card>
      </ScrollView>
    </View>
  );
}
