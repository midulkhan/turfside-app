import { router } from 'expo-router';
import { Plus, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBlocks, useRemoveBlock } from '@/api/queries';
import { useVenue } from '@/api/venue';
import { addDays, onCalendar, shortDay, timeRange, todayDhaka } from '@/lib/format';
import { Button, Card, Empty, ErrorNote, Header, Loading, T } from '@/ui/kit';
import { TurfPicker } from '@/ui/parts';
import { tournamentClosure } from '@/ui/session-row';
import { useTheme } from '@/ui/theme';

const KIND: Record<string, string> = { closed: 'Closed', maintenance: 'Maintenance', event: 'Event', private: 'Private / corporate' };

/** Upcoming closures for the next 120 days. */
export default function Closures() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { venue, venues } = useVenue();
  const today = todayDhaka();
  const q = useBlocks(venue?.id, today, addDays(today, 120));
  const remove = useRemoveBlock();
  // Closures opened again leave the list at once; the server refetch can take a moment.
  const [gone, setGone] = useState<string[]>([]);
  const list = q.data?.filter((b) => !gone.includes(b.id));

  const ask = (id: string, label: string, tournamentId: string | null) => {
    if (tournamentId) return tournamentClosure(tournamentId);
    Alert.alert('Open this time again?', `${label} becomes bookable in the app at once.`, [
      { text: 'Keep closed', style: 'cancel' },
      { text: 'Open again', onPress: () => remove.mutate(id, { onSuccess: () => setGone((g) => [...g, id]), onError: (e) => Alert.alert('Couldn’t open it', e.message) }) },
    ]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Closures" subtitle={venue?.name} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 8 }}>
        {venues.length > 1 ? <TurfPicker allowAll={false} /> : null}
        <Button label="Close time" icon={(fg) => <Plus size={18} color={fg} />} onPress={() => router.push('/close-time')} />
        {q.isPending ? (
          <Loading />
        ) : q.error && !q.data ? (
          <ErrorNote error={q.error} onRetry={() => void q.refetch()} />
        ) : !list?.length ? (
          <Empty title="No closures coming up" body="Close time for maintenance, events or holidays, and players can’t book it." />
        ) : (
          list.map((b) => {
            const t = onCalendar(b); // a closure past midnight is on the next calendar day
            const label = `${shortDay(t.day)}, ${timeRange(t.start, t.end)}`;
            return (
              <Card key={b.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <T weight="semibold">{label}</T>
                  <T size={12} color={c.dim}>
                    {b.tournamentId ? 'Tournament' : (KIND[b.kind] ?? b.kind)}
                    {b.reason ? ` · ${b.reason}` : ''}
                  </T>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove closure ${label}`}
                  disabled={remove.isPending && remove.variables === b.id}
                  onPress={() => ask(b.id, label, b.tournamentId ?? null)}
                  style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center' }}
                >
                  {remove.isPending && remove.variables === b.id ? <ActivityIndicator size="small" color={c.dim} /> : <Trash2 size={16} color={c.dim} />}
                </Pressable>
              </Card>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}
