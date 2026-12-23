import { router } from 'expo-router';
import { ChevronRight, Plus, Store, X } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBookings } from '@/api/queries';
import { useVenue } from '@/api/venue';
import { ago, initials, relDay, taka, timesLabel } from '@/lib/format';
import { Button, Card, Empty, ErrorNote, Loading, T } from '@/ui/kit';
import { DaySchedule } from '@/ui/day-schedule';
import { useTheme } from '@/ui/theme';

export default function Home() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { venues, filterId, loading, error, retry } = useVenue();

  const latest = useBookings({ venueId: filterId, sort: 'created_desc', limit: 5 });

  const refresh = () => {
    void latest.refetch();
  };

  if (error) {
    return (
      <View style={{ flex: 1, paddingTop: insets.top + 40, paddingHorizontal: 16, backgroundColor: c.bg }}>
        <ErrorNote error={error} onRetry={retry} />
      </View>
    );
  }
  if (!loading && venues.length === 0) {
    return (
      <View style={{ flex: 1, paddingTop: insets.top + 40, backgroundColor: c.bg }}>
        <Empty
          title="List your first turf"
          body="Add your turf with its address, opening hours and price. You can add photos and more prices later in Turfs."
          action={<Button label="Add a turf" icon={(fg) => <Plus size={18} color={fg} />} onPress={() => router.push({ pathname: '/turf/[id]', params: { id: 'new' } })} />}
        />
      </View>
    );
  }


  return (
    <DaySchedule
      quickActions
      onRefresh={refresh}
      footer={
        <>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <T size={18} weight="semibold">
            Latest activity
          </T>
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => router.push('/bookings')} style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
            <T size={14} weight="semibold" color={c.limeText}>
              See all
            </T>
            <ChevronRight size={16} color={c.limeText} />
          </Pressable>
        </View>
        {latest.isPending ? (
          <Loading />
        ) : latest.error && !latest.data ? (
          <ErrorNote error={latest.error} onRetry={() => void latest.refetch()} />
        ) : latest.data?.items.length ? (
          // One card, rows with hairlines (like a bank's transaction list).
          <Card style={{ padding: 0, borderRadius: 20, overflow: 'hidden' }}>
            {latest.data.items.map((b, i) => {
              const cancelled = b.status === 'cancelled';
              const walkin = b.source === 'walkin';
              const when = cancelled && b.cancelledAt ? b.cancelledAt : b.createdAt;
              const kind = cancelled ? (walkin ? 'Walk-in cancelled' : 'Cancelled · refunded') : walkin ? 'Walk-in' : 'App booking';
              const tile = cancelled ? { bg: c.dangerSoft, fg: c.danger } : walkin ? { bg: c.limeSoft, fg: c.limeText } : { bg: c.chip, fg: c.text };
              return (
                <Pressable
                  key={b.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${b.customer.name}, ${kind}, ${timesLabel(b, relDay)}, ${taka(b.amount)}`}
                  onPress={() => router.push({ pathname: '/booking/[id]', params: { id: b.id } })}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: c.line, backgroundColor: pressed ? c.muted : 'transparent' })}
                >
                  <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: tile.bg, alignItems: 'center', justifyContent: 'center' }}>
                    {cancelled ? (
                      <X size={18} color={tile.fg} strokeWidth={2.4} />
                    ) : walkin ? (
                      <Store size={18} color={tile.fg} />
                    ) : (
                      <T size={14} weight="bold" color={tile.fg}>
                        {initials(b.customer.name)}
                      </T>
                    )}
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <T weight="semibold" numberOfLines={1}>
                      {b.customer.name}
                    </T>
                    <T size={12} color={c.dim} numberOfLines={2}>
                      {kind} · {timesLabel(b, relDay)}
                    </T>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <T weight="bold" color={cancelled ? c.subtle : c.text} style={cancelled ? { textDecorationLine: 'line-through' } : undefined}>
                      {taka(b.amount)}
                    </T>
                    <T size={11} color={c.subtle}>
                      {ago(when)}
                    </T>
                  </View>
                </Pressable>
              );
            })}
          </Card>
        ) : (
          <Card style={{ borderRadius: 20, alignItems: 'center', paddingVertical: 24, gap: 6 }}>
            <T weight="semibold">No bookings yet</T>
            <T size={13} color={c.dim} align="center">
              New bookings and walk-ins show here the moment they’re made.
            </T>
          </Card>
        )}
        </>
      }
    />
  );
}
