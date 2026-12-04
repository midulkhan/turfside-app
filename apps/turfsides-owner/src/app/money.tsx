import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useRole, useSummary } from '@/api/queries';
import type { MoneySummary } from '@/api/types';
import { useVenue } from '@/api/venue';
import { addDays, monthTitle, rangeLabel, relDay, shortDay, taka, todayDhaka, weekStart } from '@/lib/format';
import { Card, Empty, ErrorNote, Header, Loading, Segments, T } from '@/ui/kit';
import { TurfPicker } from '@/ui/parts';
import { useTheme } from '@/ui/theme';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';

/**
 * Daily summary: bookings, what came in and what's still owed, for a day, a week or a month.
 * Owners only.
 */
type Period = 'day' | 'week' | 'month';

function rangeFor(p: Period, offset: number, today: string) {
  if (p === 'day') {
    const d = addDays(today, offset);
    return { from: d, to: d, label: relDay(d, today) };
  }
  if (p === 'week') {
    const from = addDays(weekStart(today), offset * 7);
    return { from, to: addDays(from, 6), label: rangeLabel(from, addDays(from, 6)) };
  }
  const [y, m] = today.split('-').map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1 + offset, 1));
  const from = first.toISOString().slice(0, 10);
  const to = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  return { from, to, label: monthTitle(from) };
}

export default function Money() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const staff = useRole().data?.role === 'staff';
  const { filterId, venues } = useVenue();
  const today = todayDhaka();
  const [period, setPeriod] = useState<Period>('day');
  const [offset, setOffset] = useState(0);
  const r = rangeFor(period, offset, today);
  const sum = useSummary(filterId, r.from, r.to, !staff);
  const pull = usePullToRefresh(sum.refetch);

  if (staff) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Daily summary" />
        <Empty title="Owner only" body="Only the turf owner sees the daily summary." />
      </View>
    );
  }

  const s = sum.data?.from === r.from && sum.data.to === r.to ? sum.data : undefined;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Daily summary" subtitle="Bookings and money in" />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 12 }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}>
        {venues.length > 1 ? (
          <View style={{ flexDirection: 'row' }}>
            <TurfPicker />
          </View>
        ) : null}
        <Segments
          items={[
            { key: 'day', label: 'Day' },
            { key: 'week', label: 'Week' },
            { key: 'month', label: 'Month' },
          ]}
          value={period}
          onChange={(p) => (setPeriod(p), setOffset(0))}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Arrow dir="left" onPress={() => setOffset((o) => o - 1)} />
          <T weight="semibold">{r.label}</T>
          <Arrow dir="right" disabled={offset >= 0} onPress={() => setOffset((o) => Math.min(0, o + 1))} />
        </View>

        {sum.error ? (
          <ErrorNote error={sum.error} onRetry={() => void sum.refetch()} />
        ) : !s ? (
          <Loading />
        ) : (
          <SummaryCards s={s} period={period} />
        )}

      </ScrollView>

    </View>
  );
}

function SummaryCards({ s, period }: { s: MoneySummary; period: Period }) {
  const { c } = useTheme();
  const n = s.bookings.app + s.bookings.walkin;
  return (
    <>
      <Card tone="lime" style={{ gap: 4 }}>
        <T size={13} color={c.dim}>
          Money in
        </T>
        <T size={28} weight="bold" tabular>
          {taka(s.income)}
        </T>
        <T size={13} color={c.dim}>
          {taka(s.app.youGet)} from the app · {taka(s.walkin.taken)} walk-ins
        </T>
      </Card>
      <Card style={{ gap: 12 }}>
        <Line
          label="Bookings"
          value={String(n)}
          sub={`${s.bookings.app} in the app · ${s.bookings.walkin} walk-in · ${fmtHours(s.bookings.hours)}`}
        />
        {s.bookings.cancelled ? <Line label="Cancelled" value={String(s.bookings.cancelled)} /> : null}
        <Line label="App bookings" value={taka(s.app.youGet)} sub={`${taka(s.app.price)} price − ${taka(s.app.fee)} TurfSides fee`} />
        {s.app.dueAtTurf ? (
          <Line
            label="App players pay at the turf"
            value={taka(s.app.dueAtTurf)}
            sub="Part-paid bookings not checked in yet"
            tone="warning"
          />
        ) : null}
        <Line label="Walk-ins taken" value={taka(s.walkin.taken)} sub={s.walkin.price ? `of ${taka(s.walkin.price)}` : undefined} />
        {s.walkin.due ? <Line label="Walk-ins still owe" value={taka(s.walkin.due)} tone="warning" /> : null}
      </Card>
      {period !== 'day' ? (
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row' }}>
            <T size={12.5} color={c.dim} style={{ flex: 1 }}>
              Day
            </T>
            <T size={12.5} color={c.dim} style={{ width: 96, textAlign: 'right' }}>
              Money in
            </T>
          </View>
          {s.days.map((d) => (
            <View key={d.day} style={{ flexDirection: 'row' }}>
              <T size={13.5} style={{ flex: 1 }}>
                {shortDay(d.day)}
              </T>
              <T size={13.5} weight="semibold" tabular style={{ width: 96, textAlign: 'right' }}>
                {d.income ? taka(d.income) : '–'}
              </T>
            </View>
          ))}
        </Card>
      ) : null}
    </>
  );
}

const fmtHours = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} h`;

function Line({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'warning' }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
      <View style={{ flex: 1 }}>
        <T color={tone === 'warning' ? c.warning : c.text}>{label}</T>
        {sub ? (
          <T size={12.5} color={c.dim}>
            {sub}
          </T>
        ) : null}
      </View>
      <T weight="semibold" tabular color={tone === 'warning' ? c.warning : c.text}>
        {value}
      </T>
    </View>
  );
}

function Arrow({ dir, onPress, disabled }: { dir: 'left' | 'right'; onPress: () => void; disabled?: boolean }) {
  const { c } = useTheme();
  const Icon = dir === 'left' ? ChevronLeft : ChevronRight;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={dir === 'left' ? 'Earlier' : 'Later'}
      disabled={disabled}
      onPress={onPress}
      style={{
        width: 40,
        height: 40,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: c.line,
        backgroundColor: c.card,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.35 : 1,
      }}>
      <Icon size={18} color={c.text} />
    </Pressable>
  );
}
