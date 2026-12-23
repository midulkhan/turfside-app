import { router } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useInbox, useIsStaff, useMarkSeen } from '@/api/queries';
import type { OwnerNotification } from '@/api/types';
import { ago, dhakaDayOf, todayDhaka } from '@/lib/format';
import { Badge, Card, Empty, ErrorNote, Header, Loading, T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';

const KIND = {
  booking: { label: 'New booking', tone: 'lime' },
  cancel: { label: 'Cancelled', tone: 'danger' },
  review: { label: 'Review', tone: 'info' },
  tournament: { label: 'Team', tone: 'orange' },
  turfsides: { label: 'TurfSides', tone: 'neutral' },
} as const;
/** A kind this version doesn't know yet (the server adds them) shows as a TurfSides notice. */
const kindOf = (k: string) => KIND[k as keyof typeof KIND] ?? KIND.turfsides;

function open(n: OwnerNotification, staff: boolean) {
  if ((n.kind === 'booking' || n.kind === 'cancel') && n.ref) router.push({ pathname: '/booking/[id]', params: { id: n.ref } });
  else if (n.kind === 'review') router.push('/reviews');
  // Tournaments are the owner's to manage (staff can't open them).
  else if (n.kind === 'tournament' && !staff) router.push('/tournaments');
  else if (n.kind === 'turfsides' && !staff) router.push('/turfs');
}

export default function Notifications() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const q = useInbox();
  const staff = useIsStaff();
  const pull = usePullToRefresh(q.refetch);
  const seen = useMarkSeen();
  const unread = q.data?.unread ?? 0;
  // Opening this page marks everything seen (the dots stay until the next visit).
  useEffect(() => {
    if (unread) seen.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread > 0]);

  const today = todayDhaka();
  const items = q.data?.items ?? [];
  const groups = [
    { title: 'Today', items: items.filter((n) => dhakaDayOf(n.at) === today) },
    { title: 'Earlier', items: items.filter((n) => dhakaDayOf(n.at) !== today) },
  ].filter((g) => g.items.length);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Notifications" subtitle="Bookings, reviews and messages from TurfSides" right={unread ? <Badge label={`${unread} new`} tone="orange" /> : undefined} />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 8 }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
      >
        {q.isPending ? (
          <Loading />
        ) : q.error && !q.data ? (
          <ErrorNote error={q.error} onRetry={() => void q.refetch()} />
        ) : groups.length === 0 ? (
          <Empty title="Nothing new" body="New app bookings, cancellations, reviews, team entries and messages from TurfSides show here for 30 days." />
        ) : (
          groups.map((g) => (
            <View key={g.title} style={{ gap: 8 }}>
              <T size={13} weight="semibold" color={c.dim} style={{ marginTop: 8 }}>
                {g.title}
              </T>
              {g.items.map((n) => (
                <Pressable key={n.id} accessibilityRole="button" onPress={() => open(n, staff)}>
                  <Card style={{ gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      {n.unread ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.orangeDot }} /> : null}
                      <Badge label={kindOf(n.kind).label} tone={kindOf(n.kind).tone} />
                      <T size={12} color={c.dim} style={{ marginLeft: 'auto' }}>
                        {ago(n.at)}
                      </T>
                    </View>
                    <T weight="semibold">{n.title}</T>
                    <T size={13} color={c.dim}>
                      {n.body}
                    </T>
                    <T size={12} color={c.subtle}>
                      {n.venue.name}
                    </T>
                  </Card>
                </Pressable>
              ))}
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}
