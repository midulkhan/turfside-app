import { router } from 'expo-router';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCalendar, useStats } from '@/api/queries';
import type { Stats } from '@/api/types';
import { useVenue } from '@/api/venue';
import { shareCsv } from '@/lib/csv';
import { addDays, taka, takaShort, todayDhaka, weekStart } from '@/lib/format';
import { Button, Card, ErrorNote, Header, Loading, Segments, T } from '@/ui/kit';
import { TurfPicker } from '@/ui/parts';
import { useTheme } from '@/ui/theme';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';

/** The website's Overview analytics, on one phone screen ("Stats & reports"). */
type Period = 'week' | 'month' | 'year';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function rangeFor(p: Period, offset: number, today: string) {
  if (p === 'week') {
    const from = addDays(weekStart(today), offset * 7);
    return { from, to: addDays(from, 6), label: `${shortLabel(from)} – ${shortLabel(addDays(from, 6))}` };
  }
  const [y, m] = today.split('-').map(Number) as [number, number];
  if (p === 'month') {
    const d = new Date(Date.UTC(y, m - 1 + offset, 1));
    const from = d.toISOString().slice(0, 10);
    const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    return { from, to, label: `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` };
  }
  // Last 12 months (monthly buckets), shifted a year per step.
  const end = new Date(Date.UTC(y + offset, m, 0));
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1));
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10), label: `${MONTHS[start.getUTCMonth()]} ${start.getUTCFullYear()} – ${MONTHS[end.getUTCMonth()]} ${end.getUTCFullYear()}` };
}
const shortLabel = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
const change = (cur: number, prev: number) => (prev > 0 ? Math.round(((cur - prev) / prev) * 100) : cur > 0 ? null : 0);

export default function StatsScreen() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { filterId, venues } = useVenue();
  const today = todayDhaka();
  const [period, setPeriod] = useState<Period>('week');
  const [offset, setOffset] = useState(0);
  const r = rangeFor(period, offset, today);
  const q = useStats(filterId, r.from, r.to);
  const pull = usePullToRefresh(q.refetch);
  const s = q.data?.range.from === r.from && q.data.range.to === r.to ? q.data : undefined;

  const exportCsv = () => {
    if (!s) return;
    void shareCsv(`turfsides-stats-${r.from}-to-${r.to}.csv`, [
      ['Period', `${r.from} to ${r.to}`],
      [],
      ['Bucket', 'Revenue', 'Walk-in revenue', 'Bookings'],
      ...s.series.map((x) => [x.key, x.revenue, x.walkinRevenue ?? 0, x.bookings]),
      [],
      ['Total revenue', s.current.revenue],
      ['App revenue', s.current.appRevenue],
      ['Walk-in revenue', s.current.walkinRevenue],
      ['Bookings', s.current.bookings],
      ['Hours booked', s.current.hours],
      ['Occupancy %', s.current.occupancy],
      ['Players', s.current.players],
      ['Cancelled', s.current.cancelled],
      [],
      ['Turf', 'Revenue', 'Bookings'],
      ...s.venues.map((v) => [v.name, v.revenue, v.bookings]),
    ]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Stats & reports" subtitle="How your turfs are doing" />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 12 }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
      >
        {venues.length > 1 ? (
          <View style={{ flexDirection: 'row' }}>
            <TurfPicker />
          </View>
        ) : null}
        <Segments
          items={[
            { key: 'week', label: 'This week' },
            { key: 'month', label: 'This month' },
            { key: 'year', label: 'Last 12 months' },
          ]}
          value={period}
          onChange={(p) => (setPeriod(p), setOffset(0))}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Arrow dir="left" onPress={() => setOffset((o) => o - 1)} />
          <T weight="semibold">{r.label}</T>
          <Arrow dir="right" disabled={offset >= 0} onPress={() => setOffset((o) => Math.min(0, o + 1))} />
        </View>

        {!s && q.error && !q.isFetching ? (
          <ErrorNote error={q.error} onRetry={() => q.refetch()} />
        ) : !s ? (
          <Loading />
        ) : (
          <>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Kpi label="Total revenue" value={takaShort(s.current.revenue)} delta={change(s.current.revenue, s.previous.revenue)} prev={`${takaShort(s.previous.revenue)} the period before`} />
              <Kpi label="Total bookings" value={String(s.current.bookings)} delta={change(s.current.bookings, s.previous.bookings)} prev={`${s.previous.bookings} the period before · ${s.current.hours} h booked`} />
            </View>
            <Kpi
              label="Occupancy"
              value={`${s.current.occupancy}%`}
              delta={change(s.current.occupancy, s.previous.occupancy)}
              prev={`of bookable time · ${s.current.players} app player${s.current.players === 1 ? '' : 's'} · ${s.current.cancelled} cancelled`}
            />
            <RevenueChart s={s} period={period} />
            <Sources s={s} />
            <BusiestHours s={s} />
            <BusiestDays s={s} />
            {venues.length > 1 || s.venues.length > 1 ? <TurfPerformance s={s} /> : null}
          </>
        )}

        <MonthCalendar venueId={filterId} />
        <Button kind="outline" label="Export statistics" icon={(fg) => <Download size={16} color={fg} />} disabled={!s} onPress={exportCsv} />
      </ScrollView>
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
      style={{ width: 40, height: 40, borderRadius: 12, borderWidth: 1, borderColor: c.line, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.35 : 1 }}
    >
      <Icon size={18} color={c.text} />
    </Pressable>
  );
}

function Kpi({ label, value, delta, prev }: { label: string; value: string; delta: number | null; prev: string }) {
  const { c } = useTheme();
  return (
    <Card style={{ flex: 1, gap: 4, borderRadius: 18 }}>
      <T size={12.5} color={c.dim}>
        {label}
      </T>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <T size={22} weight="bold" numberOfLines={1} adjustsFontSizeToFit style={{ flexShrink: 1 }}>
          {value}
        </T>
        <View style={{ backgroundColor: !delta ? c.chip : delta > 0 ? c.successSoft : c.dangerSoft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
          <T size={11} weight="semibold" color={!delta ? c.dim : delta > 0 ? c.success : c.danger}>
            {delta === null ? 'new' : delta === 0 ? '0%' : `${delta > 0 ? '+' : '−'}${Math.abs(delta)}%`}
          </T>
        </View>
      </View>
      <T size={12} color={c.dim}>
        {prev}
      </T>
    </Card>
  );
}

function RevenueChart({ s, period }: { s: Stats; period: Period }) {
  const { c, dark } = useTheme();
  // App bookings in dark ink, walk-ins (paid at the turf) in lime: the brand's two colours.
  const appInk = dark ? '#f2f4f1' : c.hero;
  const max = Math.max(1, ...s.series.map((x) => x.revenue));
  const label = (key: string) =>
    period === 'year' ? MONTHS[Number(key.slice(5, 7)) - 1]!.slice(0, 1) : period === 'week' ? WEEKDAYS[new Date(`${key}T00:00:00Z`).getUTCDay()]!.slice(0, 1) : String(Number(key.slice(8)));
  const showLabel = (i: number) => period !== 'month' || i % 5 === 0;
  return (
    <Card style={{ gap: 12, borderRadius: 18 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View>
          <T size={16} weight="semibold">
            Revenue analytics
          </T>
          <View style={{ flexDirection: 'row', gap: 12, marginTop: 4 }}>
            <Legend color={appInk} label="App bookings" />
            <Legend color={c.lime} label="Walk-ins" />
          </View>
        </View>
        <T size={20} weight="bold">
          {taka(s.current.revenue)}
        </T>
      </View>
      <View accessibilityRole="image" accessibilityLabel="Revenue per period" style={{ flexDirection: 'row', alignItems: 'flex-end', gap: period === 'month' ? 2 : 6, height: 130 }}>
        {s.series.map((x, i) => {
          const walk = x.walkinRevenue ?? 0;
          const app = Math.max(0, x.revenue - walk);
          return (
            <View key={x.key} style={{ flex: 1, alignItems: 'center', gap: 4, height: '100%', justifyContent: 'flex-end' }}>
              <View style={{ width: '100%', borderRadius: 4, overflow: 'hidden', backgroundColor: c.chip, height: Math.max(3, Math.round((x.revenue / max) * 106)) }}>
                <View style={{ flex: app || 1, backgroundColor: app ? appInk : c.chip }} />
                {walk ? <View style={{ flex: walk, backgroundColor: c.lime }} /> : null}
              </View>
              <T size={10} color={c.dim}>
                {showLabel(i) ? label(x.key) : ' '}
              </T>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 9, height: 9, borderRadius: 2, backgroundColor: color }} />
      <T size={12} color={c.dim}>
        {label}
      </T>
    </View>
  );
}

function Sources({ s }: { s: Stats }) {
  const { c, dark } = useTheme();
  // App bookings in dark ink, walk-ins (paid at the turf) in lime: the brand's two colours.
  const appInk = dark ? '#f2f4f1' : c.hero;
  const total = s.current.appRevenue + s.current.walkinRevenue;
  const appPct = total ? Math.round((s.current.appRevenue / total) * 100) : 0;
  return (
    <Card style={{ gap: 10, borderRadius: 18 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <T size={16} weight="semibold">
          Booking sources
        </T>
        <T weight="semibold">{takaShort(total)}</T>
      </View>
      <View style={{ flexDirection: 'row', height: 12, borderRadius: 999, overflow: 'hidden', backgroundColor: c.chip }}>
        <View style={{ width: `${appPct}%`, backgroundColor: appInk }} />
        <View style={{ width: `${total ? 100 - appPct : 0}%`, backgroundColor: c.lime }} />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Legend color={appInk} label={`TurfSides app ${appPct}%`} />
        <Legend color={c.lime} label={`Walk-in & phone ${total ? 100 - appPct : 0}%`} />
      </View>
    </Card>
  );
}

function BusiestHours({ s }: { s: Stats }) {
  const { c } = useTheme();
  const hours = s.byHour.filter((h) => h.hour >= 5 || h.bookings > 0);
  const max = Math.max(1, ...hours.map((h) => h.bookings));
  const peak = [...s.byHour].sort((a, b) => b.bookings - a.bookings)[0];
  const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? 'AM' : 'PM'}`;
  const day = s.byHour.filter((h) => h.hour >= 6 && h.hour <= 23);
  const quiet = [...day].sort((a, b) => a.bookings - b.bookings)[0];
  // Name one quiet hour only when there's enough data and it really is the quietest; with a few
  // bookings most hours tie at zero, and picking the first would be arbitrary.
  const total = s.byHour.reduce((n, h) => n + h.bookings, 0);
  const empty = day.filter((h) => h.bookings === 0).length;
  const quietTip =
    !quiet || !peak || quiet.bookings >= peak.bookings
      ? ''
      : empty > 1
        ? ` ${empty} hours had no bookings: a lower time-of-day price can fill them.`
        : total >= 5
          ? ` Quietest is ${hourLabel(quiet.hour)}: a lower time-of-day price there can fill it.`
          : '';
  return (
    <Card style={{ gap: 10, borderRadius: 18 }}>
      <View>
        <T size={16} weight="semibold">
          Busiest hours
        </T>
        <T size={12} color={c.dim}>
          Bookings playing in each hour of the day
        </T>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 80 }}>
        {hours.map((h) => (
          <View key={h.hour} style={{ flex: 1, height: Math.max(3, Math.round((h.bookings / max) * 76)), borderRadius: 3, backgroundColor: h === peak && h.bookings ? c.lime : c.bar }} />
        ))}
      </View>
      <View style={{ backgroundColor: c.chip, borderRadius: 12, padding: 10 }}>
        <T size={13}>
          {peak && peak.bookings ? (
            <>
              Peak is <T size={13} weight="bold">{hourLabel(peak.hour)}</T>.
              {quietTip}
            </>
          ) : (
            'No bookings in this period yet.'
          )}
        </T>
      </View>
    </Card>
  );
}

function BusiestDays({ s }: { s: Stats }) {
  const { c } = useTheme();
  const order = [1, 2, 3, 4, 5, 6, 0];
  const max = Math.max(1, ...s.byWeekday.map((d) => d.bookings));
  return (
    <Card style={{ gap: 8, borderRadius: 18 }}>
      <View>
        <T size={16} weight="semibold">
          Busiest days
        </T>
        <T size={12} color={c.dim}>
          Bookings and revenue by weekday
        </T>
      </View>
      {order.map((dow) => {
        const d = s.byWeekday.find((x) => x.day === dow) ?? { day: dow, bookings: 0, revenue: 0 };
        return (
          <View key={dow} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <T size={12} color={c.dim} style={{ width: 30 }}>
              {WEEKDAYS[dow]}
            </T>
            <View style={{ flex: 1, height: 10, borderRadius: 5, backgroundColor: c.chip, overflow: 'hidden' }}>
              <View style={{ width: `${(d.bookings / max) * 100}%`, height: '100%', backgroundColor: c.limeText }} />
            </View>
            <T size={12} weight="semibold" style={{ width: 22 }} align="right">
              {String(d.bookings)}
            </T>
            <T size={12} color={c.dim} style={{ width: 52 }} align="right">
              {takaShort(d.revenue)}
            </T>
          </View>
        );
      })}
    </Card>
  );
}

function TurfPerformance({ s }: { s: Stats }) {
  const { c } = useTheme();
  const { venues } = useVenue();
  const total = Math.max(1, s.venues.reduce((n, v) => n + v.revenue, 0));
  return (
    <Card style={{ gap: 10, borderRadius: 18 }}>
      <T size={16} weight="semibold">
        Turf performance
      </T>
      {s.venues.map((v) => {
        const info = venues.find((x) => x.id === v.id);
        return (
          <View key={v.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <T weight="semibold" numberOfLines={1}>
                {v.name}
              </T>
              <T size={12} color={c.dim}>
                {v.bookings} booking{v.bookings === 1 ? '' : 's'} · {Math.round((v.revenue / total) * 100)}% share
                {info?.reviewCount ? ` · ★ ${info.rating.toFixed(1)}` : ''}
              </T>
            </View>
            <T weight="semibold">{taka(v.revenue)}</T>
          </View>
        );
      })}
    </Card>
  );
}

/** The month with each day's bookings; tap a day to open its day sheet. */
function MonthCalendar({ venueId }: { venueId?: string }) {
  const { c } = useTheme();
  const today = todayDhaka();
  const [month, setMonth] = useState(today.slice(0, 7));
  const q = useCalendar(month, venueId);
  const days = useMemo(() => {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const first = new Date(Date.UTC(y, m - 1, 1));
    const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const lead = (first.getUTCDay() + 6) % 7; // weeks start on Monday
    return [...Array.from({ length: lead }, () => null), ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  }, [month]);
  const byDay = new Map((q.data ?? []).map((d) => [d.day, d]));
  const shift = (n: number) => {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(d.toISOString().slice(0, 7));
  };
  const [y, m] = month.split('-').map(Number) as [number, number];
  return (
    <Card style={{ gap: 10, borderRadius: 18 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Arrow dir="left" onPress={() => shift(-1)} />
        <T weight="semibold">
          {MONTHS[m - 1]} {y}
        </T>
        <Arrow dir="right" onPress={() => shift(1)} />
      </View>
      <View style={{ flexDirection: 'row' }}>
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <T key={i} size={11} color={c.dim} align="center" style={{ flex: 1 }}>
            {d}
          </T>
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {days.map((d, i) => {
          if (!d) return <View key={`x${i}`} style={{ width: `${100 / 7}%`, aspectRatio: 1 }} />;
          const info = byDay.get(d);
          const isToday = d === today;
          return (
            <Pressable
              key={d}
              accessibilityRole="button"
              accessibilityLabel={`${d}${info?.bookings ? `, ${info.bookings} bookings` : ''}`}
              onPress={() => router.push({ pathname: '/today', params: { day: d } })}
              style={{ width: `${100 / 7}%`, aspectRatio: 1, padding: 2 }}
            >
              <View style={{ flex: 1, borderRadius: 10, backgroundColor: isToday ? c.lime : info?.bookings ? c.limeSoft : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                <T size={13} weight={isToday ? 'bold' : 'medium'} color={isToday ? c.onLime : c.text}>
                  {String(Number(d.slice(8)))}
                </T>
                {info?.bookings ? <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: isToday ? c.onLime : c.limeText, marginTop: 2 }} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    </Card>
  );
}
