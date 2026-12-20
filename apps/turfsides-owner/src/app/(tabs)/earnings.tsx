import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ChevronRight, Landmark } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';

import { qk, useEarnings, useEntries, useIsOwner, usePayoutAccount } from '@/api/queries';
import type { EarningsRange } from '@/api/types';
import { useVenue } from '@/api/venue';
import { fromPoisha } from '@/lib/format';
import { payoutAccountShort } from '@/lib/payout';
import { Button, Card, ErrorNote, Loading, T } from '@/ui/kit';
import { AppHeader, EntryLine } from '@/ui/parts';
import { useTheme } from '@/ui/theme';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';

const RANGES: { key: EarningsRange; label: string; span: string }[] = [
  { key: 'today', label: 'Today', span: 'today' },
  { key: 'month', label: 'This month', span: 'this month' },
  { key: '1y', label: '1 year', span: 'last 12 months' },
  { key: 'all', label: 'All time', span: 'all time' },
];

/**
 * Everything the turf made in the period (poisha): app bookings after commission plus walk-ins
 * taken at the turf, then the nightly payout of the app money.
 */
export default function EarningsScreen() {
  const { c } = useTheme();
  const qc = useQueryClient();
  const { filterId } = useVenue();
  const [range, setRange] = useState<EarningsRange>('today');
  const q = useEarnings(range, filterId);
  const owner = useIsOwner(); // where payouts go is the owner's alone (not staff with full access)
  const pending = useEntries('pending');
  const pull = usePullToRefresh(() => Promise.all([q.refetch(), pending.refetch(), qc.invalidateQueries({ queryKey: qk.payoutAccount })]));
  // While a new range loads, show nothing rather than the last range's numbers.
  const e = q.data?.range === range ? q.data : undefined;
  const nb = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <AppHeader eyebrow="App bookings and walk-ins" title="Earnings" />
      <View style={{ marginHorizontal: 16, flexDirection: 'row', gap: 4, backgroundColor: c.chip, borderRadius: 14, padding: 4 }}>
        {RANGES.map((r) => {
          const on = r.key === range;
          return (
            <Pressable
              key={r.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => setRange(r.key)}
              style={{
                flex: 1,
                minHeight: 38,
                borderRadius: 10,
                backgroundColor: on ? c.card : 'transparent',
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <T size={13} weight={on ? 'semibold' : 'medium'} color={on ? c.text : c.dim}>
                {r.label}
              </T>
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}>
        {/* Everything made in the period: app money (after commission) plus walk-ins. */}
        <View style={{ backgroundColor: c.hero, borderRadius: 22, padding: 18, gap: 6 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <T size={13} color={c.heroDim}>
              Total · {RANGES.find((r) => r.key === range)!.span}
            </T>
            <View style={{ backgroundColor: c.lime, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 }}>
              <T size={11} weight="semibold" color={c.onLime}>
                {filterId ? 'This turf' : 'All turfs'}
              </T>
            </View>
          </View>
          <T size={36} weight="bold" color="#ffffff" style={{ letterSpacing: -0.7 }}>
            {e ? fromPoisha(e.earnings + e.walkins.amount) : '—'}
          </T>
          <T size={13} color={c.heroDim}>
            {e ? `App ${fromPoisha(e.earnings)} · Walk-ins ${fromPoisha(e.walkins.amount)}` : ' '}
          </T>
        </View>

        {/* App money comes to you every night; walk-in money you already have. */}
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <T size={12.5} color={c.dim}>
              Next payout · tonight at 12:00 AM
            </T>
            <T size={22} weight="bold">
              {q.data ? fromPoisha(q.data.balance.nextPayout) : '—'}
            </T>
            <T size={12.5} color={c.dim}>
              {!q.data
                ? ' '
                : q.data.balance.pending < 0
                  ? `${fromPoisha(-q.data.balance.pending)} of refunds come off it`
                  : q.data.balance.pendingEntries
                    ? `${nb(q.data.balance.pendingEntries, 'app booking')} not paid out yet`
                    : 'No app bookings waiting'}
            </T>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/payouts')}
            style={{
              minHeight: 40,
              paddingHorizontal: 12,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: c.line,
              justifyContent: 'center',
            }}>
            <T size={13} weight="semibold">
              Payout history
            </T>
          </Pressable>
        </Card>

        {owner ? <PayoutAccountRow /> : null}

        {q.error && !q.data ? <ErrorNote error={q.error} onRetry={() => void q.refetch()} /> : null}

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Tile label="Sales" value={e ? fromPoisha(e.sales.gross) : null} sub={e ? `${nb(e.sales.bookings, 'app booking')}` : ''} />
          <Tile
            lime
            // Sales less the fee, cash collected at the turf for part payments included: what the
            // turf earned, not what's paid out (that's the balance below).
            label="Earned after fee"
            value={e ? fromPoisha(e.earnings) : null}
            sub={e ? (e.cancelled.app.bookings ? 'app bookings, after cancellations' : 'from app bookings') : ''}
          />
          <Tile
            label="Cancelled"
            value={e ? String(e.cancelled.bookings) : null}
            sub={e ? (e.cancelled.lost ? `${fromPoisha(e.cancelled.lost)} lost` : 'Nothing lost') : ''}
          />
          <Tile
            label="Walk-ins"
            value={e ? String(e.walkins.bookings) : null}
            sub={
              e
                ? `${fromPoisha(e.walkins.amount)} in walk-in sales${e.cancelled.walkin.bookings ? ` (${e.cancelled.walkin.bookings} cancelled)` : ''}`
                : ''
            }
          />
        </View>

        <Card style={{ paddingVertical: 6 }}>
          <T size={12} weight="semibold" color={c.dim} style={{ letterSpacing: 0.7, marginTop: 8, marginBottom: 2 }}>
            IN THE NEXT PAYOUT
          </T>
          {pending.isPending ? (
            <Loading />
          ) : pending.error && !pending.data ? (
            <ErrorNote error={pending.error} onRetry={() => void pending.refetch()} />
          ) : pending.data?.items.length ? (
            <>
              {pending.data.items.map((x, i) => (
                <EntryLine key={x.id} x={x} last={i === pending.data!.items.length - 1 && !pending.hasNextPage} />
              ))}
              {pending.hasNextPage ? (
                <Button
                  small
                  kind="outline"
                  label="Show more"
                  loading={pending.isFetchingNextPage}
                  onPress={() => void pending.fetchNextPage()}
                  style={{ alignSelf: 'center', marginVertical: 8 }}
                />
              ) : null}
            </>
          ) : (
            <T size={13} color={c.dim} style={{ paddingVertical: 12 }}>
              Nothing waiting. New app bookings are added here.
            </T>
          )}
        </Card>
      </ScrollView>
    </View>
  );
}

function Tile({ label, value, sub, lime }: { label: string; value: string | null; sub: string; lime?: boolean }) {
  const { c } = useTheme();
  return (
    <Card tone={lime ? 'lime' : undefined} style={{ width: '48.4%', borderRadius: 18, gap: 2 }}>
      <T size={12.5} color={lime ? c.limeText : c.dim}>
        {label}
      </T>
      {value === null ? (
        <View style={{ height: 26, width: '70%', borderRadius: 6, backgroundColor: c.chip, marginTop: 6 }} />
      ) : (
        <T size={20} weight="bold" style={{ marginTop: 4 }} numberOfLines={1} adjustsFontSizeToFit>
          {value}
        </T>
      )}
      <T size={12} color={lime ? c.limeText : c.dim}>
        {sub}
      </T>
    </Card>
  );
}

/** Where payouts go, or a nudge to add an account. */
function PayoutAccountRow() {
  const { c } = useTheme();
  const acct = usePayoutAccount();
  // Still loading: nothing yet. Couldn't load: still show the way in (the screen retries).
  if (acct.isPending && !acct.error) return null;
  const a = acct.data?.account ?? null;
  const unknown = !acct.data;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push('/payout-account')}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        padding: 14,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: a || unknown ? c.line : c.orange,
        backgroundColor: pressed ? c.line : a || unknown ? c.card : c.orangeSoft,
      })}>
      <Landmark size={18} color={a || unknown ? c.text : c.orange} />
      <View style={{ flex: 1 }}>
        <T size={12.5} color={a || unknown ? c.dim : c.orange}>
          {a ? 'Payouts go to' : unknown ? 'Payout account' : 'Add where we send your payouts'}
        </T>
        <T weight="semibold">{a ? payoutAccountShort(a) : unknown ? 'See or change where payouts go' : 'bKash, Nagad, Rocket or bank'}</T>
      </View>
      <ChevronRight size={18} color={c.dim} />
    </Pressable>
  );
}
