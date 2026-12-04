import { useEffect, useState } from 'react';
import { BackHandler, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useEntries, usePayouts } from '@/api/queries';
import type { Payout } from '@/api/types';
import { dhakaDateTime, fromPoisha } from '@/lib/format';
import { Badge, Button, Card, Empty, ErrorNote, Header, Loading, Segments, T } from '@/ui/kit';
import { EntryLine } from '@/ui/parts';
import { useTheme } from '@/ui/theme';

export default function Payouts() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<'next' | 'paid'>('next');
  const [open, setOpen] = useState<Payout | null>(null);
  const pending = useEntries('pending', undefined, tab === 'next');
  const paid = usePayouts(tab === 'paid');
  const lines = useEntries(undefined, open?.id, !!open);
  // Android back closes the payout's details first, like the header's back arrow.
  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setOpen(null);
      return true;
    });
    return () => sub.remove();
  }, [open]);

  if (open) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header
          title={fromPoisha(open.amount)}
          subtitle={`${open.status === 'void' ? 'Voided · was paid' : 'Paid'} ${dhakaDateTime(open.paidAt)}`}
          onBack={() => setOpen(null)}
        />
        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 24, gap: 12 }}>
          <Card style={{ gap: 8 }}>
            <Row label="Bookings’ price" value={fromPoisha(open.gross)} />
            <Row label="Paid to you" value={fromPoisha(open.amount)} strong />
            <Row label="Bookings" value={String(open.bookings)} />
            {open.reference ? <Row label="Reference" value={open.reference} /> : null}
          </Card>
          <Card style={{ paddingVertical: 6 }}>
            {lines.isPending ? (
              <Loading />
            ) : lines.error && !lines.data ? (
              <ErrorNote error={lines.error} onRetry={() => void lines.refetch()} />
            ) : (
              lines.data?.items.map((x, i) => <EntryLine key={x.id} x={x} last={i === lines.data!.items.length - 1} />)
            )}
          </Card>
          <More q={lines} />
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Payout history" subtitle="TurfSides pays every night at 12:00 AM" />
      <View style={{ paddingHorizontal: 20, paddingBottom: 10 }}>
        <Segments
          items={[
            { key: 'next', label: 'Next payout' },
            { key: 'paid', label: 'Paid' },
          ]}
          value={tab}
          onChange={setTab}
        />
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 24, gap: 10 }}>
        {tab === 'next' ? (
          pending.isPending ? (
            <Loading />
          ) : pending.error ? (
            <ErrorNote error={pending.error} onRetry={() => void pending.refetch()} />
          ) : pending.data?.items.length ? (
            <>
              <Card style={{ paddingVertical: 6 }}>
                {pending.data.items.map((x, i) => (
                  <EntryLine key={x.id} x={x} last={i === pending.data!.items.length - 1} />
                ))}
              </Card>
              <More q={pending} />
            </>
          ) : (
            <Empty title="Nothing waiting" body="App bookings are added here until tonight’s payout." />
          )
        ) : paid.isPending ? (
          <Loading />
        ) : paid.error ? (
          <ErrorNote error={paid.error} onRetry={() => void paid.refetch()} />
        ) : paid.data?.items.length ? (
          paid.data.items
            .map((p) => (
              <Pressable key={p.id} accessibilityRole="button" onPress={() => setOpen(p)}>
                <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <T weight="semibold">{fromPoisha(p.amount)}</T>
                    <T size={12} color={c.dim}>
                      {dhakaDateTime(p.paidAt)} · {p.bookings} line{p.bookings === 1 ? '' : 's'}
                      {p.reference ? ` · ${p.reference}` : ''}
                    </T>
                  </View>
                  <Badge label={p.status === 'paid' ? 'Paid' : 'Voided'} tone={p.status === 'paid' ? 'success' : 'neutral'} />
                </Card>
              </Pressable>
            ))
            .concat(<More key="more" q={paid} />)
        ) : (
          <Empty title="No payouts yet" body="Your first payout arrives the night after your first app booking." />
        )}
      </ScrollView>
    </View>
  );
}

/** "Show more" under a paged list (30 at a time), while there are more. */
function More({ q }: { q: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown } }) {
  if (!q.hasNextPage) return null;
  return (
    <Button
      small
      kind="outline"
      label="Show more"
      loading={q.isFetchingNextPage}
      onPress={() => void q.fetchNextPage()}
      style={{ alignSelf: 'center' }}
    />
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <T color={c.dim}>{label}</T>
      <T weight={strong ? 'bold' : 'semibold'}>{value}</T>
    </View>
  );
}
