import { router } from 'expo-router';
import { CalendarDays, ChevronRight, Lock, Pause, Plus, ScanLine, WalletCards } from 'lucide-react-native';
import { useMemo } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBookings, useDaySheet, useEarnings, useStats } from '@/api/queries';
import { useSession } from '@/api/session';
import { useVenue } from '@/api/venue';
import { addDays, clock, fromPoisha, initials, nowMinutesDhaka, relDay, shortDay, taka, timeRange, todayDhaka, weekStart, ago } from '@/lib/format';
import { Avatar, Button, Card, Empty, ErrorNote, Loading, SectionTitle, T } from '@/ui/kit';
import { BellButton, LiveChip, SearchButton, TurfPicker } from '@/ui/parts';
import { useTheme } from '@/ui/theme';

function greeting() {
  const m = nowMinutesDhaka();
  return m < 12 * 60 ? 'Good morning' : m < 17 * 60 ? 'Good afternoon' : 'Good evening';
}

export default function Home() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useSession();
  const { venues, venue, filterId, selected, loading, error, retry } = useVenue();
  const today = todayDhaka();
  const mon = weekStart(today);

  const next = useBookings({ venueId: filterId, status: 'upcoming', sort: 'day_asc', limit: 1 });
  const sheet = useDaySheet(venue?.id, today);
  const earn = useEarnings('24h');
  const week = useStats(filterId, mon, addDays(mon, 6));
  const latest = useBookings({ venueId: filterId, sort: 'created_desc', limit: 5 });

  const refreshing = next.isRefetching || sheet.isRefetching || week.isRefetching;
  const refresh = () => {
    void next.refetch();
    void sheet.refetch();
    void earn.refetch();
    void week.refetch();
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
          body="Add your turf with its address, opening hours and price. Add photos and more prices on the owner dashboard later."
          action={<Button label="Add a turf" icon={(fg) => <Plus size={18} color={fg} />} onPress={() => router.push({ pathname: '/turf/[id]', params: { id: 'new' } })} />}
        />
      </View>
    );
  }

  const nextGame = next.data?.items[0];
  const firstName = user?.name.split(/\s+/)[0] ?? '';

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: 32, gap: 14 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Avatar text={initials(user?.name ?? '')} size={44} tone="lime" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T size={13} color={c.dim} numberOfLines={1}>
            {greeting()}
          </T>
          <T size={22} weight="semibold" numberOfLines={1}>
            {firstName}
          </T>
        </View>
        <TurfPicker />
        <SearchButton />
        <BellButton />
      </View>

      <NextGame booking={nextGame} loading={next.isPending} />

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Action label="Walk-in" tone="orange" icon={<Plus size={18} color={c.orange} />} onPress={() => router.push('/walkin')} />
        <Action label="Schedule" tone="lime" icon={<CalendarDays size={18} color={c.limeText} />} onPress={() => router.push('/today')} />
        <Action label="Close time" icon={<Lock size={17} color={c.text} />} onPress={() => router.push('/close-time')} />
        <Action label="Pause" icon={<Pause size={17} color={c.text} />} onPress={() => router.push('/more')} />
      </View>

      <TodayCard title={`${venues.length > 1 && selected === 'all' && venue ? `${venue.name} · ` : 'Today · '}${shortDay(today)}`} sheet={sheet.data} loading={sheet.isPending} />

      <Pressable accessibilityRole="button" onPress={() => router.push('/earnings')}>
        <Card tone="lime" style={{ flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 20, padding: 16 }}>
          <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: c.lime, alignItems: 'center', justifyContent: 'center' }}>
            <WalletCards size={20} color={c.onLime} />
          </View>
          <View style={{ flex: 1 }}>
            <T size={13} weight="medium" color={c.limeText}>
              Tonight’s payout · 12:00 AM
            </T>
            <T size={24} weight="bold">
              {earn.data ? fromPoisha(earn.data.balance.nextPayout) : '—'}
            </T>
            <T size={12} color={c.dim}>
              {earn.data
                ? earn.data.balance.pendingEntries
                  ? `${earn.data.balance.pendingEntries} app booking${earn.data.balance.pendingEntries === 1 ? '' : 's'}, all turfs`
                  : 'Nothing pending yet'
                : ' '}
            </T>
          </View>
          <ChevronRight size={20} color={c.dim} />
        </Card>
      </Pressable>

      <WeekCard stats={week.data} today={today} />

      <SectionTitle title="Latest activity" action="All bookings" onAction={() => router.push('/bookings')} />
      {latest.isPending ? (
        <Loading />
      ) : latest.data?.items.length ? (
        latest.data.items.map((b) => {
          const cancelled = b.status === 'cancelled';
          const walkin = b.source === 'walkin';
          const dot = cancelled ? c.danger : walkin ? c.orangeDot : c.success;
          const title = walkin ? `Walk-in · ${b.customer.name}` : `${b.customer.name} ${cancelled ? 'cancelled' : 'booked'}`;
          const when = cancelled && b.cancelledAt ? b.cancelledAt : b.createdAt;
          const sub = [`${relDay(b.day)}, ${timeRange(b.start, b.end)}`, cancelled && !walkin ? 'refunded' : null, walkin ? 'added by you' : ago(when)].filter(Boolean).join(' · ');
          return (
            <Pressable key={b.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/booking/[id]', params: { id: b.id } })}>
              <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T weight="semibold" numberOfLines={1}>
                    {title}
                  </T>
                  <T size={12} color={c.dim} numberOfLines={1}>
                    {sub}
                  </T>
                </View>
                <T weight="semibold" color={cancelled ? c.dim : c.text} style={cancelled ? { textDecorationLine: 'line-through' } : undefined}>
                  {taka(b.amount)}
                </T>
              </Card>
            </Pressable>
          );
        })
      ) : (
        <Card>
          <T color={c.dim}>No bookings yet. New ones show here the moment they’re made.</T>
        </Card>
      )}
    </ScrollView>
  );
}

function Action({ label, icon, tone, onPress }: { label: string; icon: React.ReactNode; tone?: 'orange' | 'lime'; onPress: () => void }) {
  const { c } = useTheme();
  const bg = tone === 'orange' ? c.orangeSoft : tone === 'lime' ? c.limeSoft : c.chip;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({ flex: 1, minHeight: 76, borderRadius: 16, backgroundColor: c.card, borderWidth: 1, borderColor: c.line, alignItems: 'center', justifyContent: 'center', gap: 6, opacity: pressed ? 0.8 : 1 })}
    >
      <View style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>{icon}</View>
      <T size={12} weight="semibold">
        {label}
      </T>
    </Pressable>
  );
}

function NextGame({ booking: b, loading }: { booking?: import('@/api/types').Booking; loading: boolean }) {
  const { c } = useTheme();
  const today = todayDhaka();
  if (loading) return null;
  if (!b) {
    return (
      <View style={{ backgroundColor: c.hero, borderRadius: 24, padding: 18, gap: 10 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <T size={12} weight="semibold" color={c.heroDim} style={{ letterSpacing: 0.7 }}>
            NEXT GAME
          </T>
          <LiveChip onDark />
        </View>
        <T size={18} weight="semibold" color="#ffffff">
          No games coming up
        </T>
        <T size={13} color={c.heroDim}>
          New bookings from the app appear here instantly.
        </T>
      </View>
    );
  }
  const now = nowMinutesDhaka();
  const mins = b.day === today ? b.start - now : null;
  const lead =
    mins === null
      ? `${relDay(b.day)} · until ${clock(b.end)}`
      : mins > 0
        ? `Starts in ${mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`} · until ${clock(b.end)}`
        : `Playing now · until ${clock(b.end)}`;
  const paid = b.source === 'walkin' ? 'Walk-in' : b.payment?.mode === 'partial' && b.payment.dueAtVenue > 0 ? `${taka(b.payment.dueAtVenue)} due` : 'Paid';
  return (
    <View style={{ backgroundColor: c.hero, borderRadius: 24, padding: 18, gap: 14 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <T size={12} weight="semibold" color={c.heroDim} style={{ letterSpacing: 0.7 }}>
          NEXT GAME
        </T>
        <LiveChip onDark />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <T size={32} weight="bold" color="#ffffff" style={{ letterSpacing: -0.6 }}>
            {clock(b.start)}
          </T>
          <T size={14} color="#c9d0d3">
            {lead}
          </T>
        </View>
        <View style={{ backgroundColor: c.lime, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 }}>
          <T size={12} weight="semibold" color={c.onLime}>
            {paid}
          </T>
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 14, padding: 10 }}>
        <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: '#2d373b', alignItems: 'center', justifyContent: 'center' }}>
          <T size={13} weight="bold" color="#ffffff">
            {initials(b.customer.name)}
          </T>
        </View>
        <View style={{ flex: 1 }}>
          <T weight="semibold" color="#ffffff" numberOfLines={1}>
            {b.customer.name}
          </T>
          <T size={12} color={c.heroDim} numberOfLines={1}>
            {b.venue.name}
          </T>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button kind="lime" label="Scan to check in" icon={<ScanLine size={18} color={c.onLime} />} style={{ flex: 1 }} onPress={() => router.push('/scan')} />
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/booking/[id]', params: { id: b.id } })}
          style={{ minHeight: 48, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1, borderColor: c.heroLine, justifyContent: 'center' }}
        >
          <T weight="semibold" color="#ffffff">
            Details
          </T>
        </Pressable>
      </View>
    </View>
  );
}

function TodayCard({ title, sheet, loading }: { title: string; sheet?: import('@/api/types').DaySheet; loading: boolean }) {
  const { c } = useTheme();
  const open = (sheet?.sessions ?? []).filter((s) => s.status === 'available' && !s.past);
  const total = sheet?.summary.total ?? 0;
  const booked = sheet?.summary.booked ?? 0;
  const blocked = sheet?.summary.blocked ?? 0;
  return (
    <Card style={{ borderRadius: 20, padding: 16, gap: 12 }}>
      <SectionTitle title={title} action="Day sheet" onAction={() => router.push('/today')} />
      {loading || !sheet ? (
        <Loading />
      ) : (
        <>
          <View
            accessibilityRole="image"
            accessibilityLabel={`${booked} booked, ${blocked} closed, ${sheet.summary.available} open of ${total} sessions`}
            style={{ flexDirection: 'row', height: 10, borderRadius: 999, overflow: 'hidden', backgroundColor: c.chip }}
          >
            <View style={{ width: `${total ? (booked / total) * 100 : 0}%`, backgroundColor: c.barOn }} />
            <View style={{ width: `${total ? (blocked / total) * 100 : 0}%`, backgroundColor: c.bar }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Stat value={String(booked)} label={`booked of ${total}`} />
            <Stat value={String(sheet.summary.available)} label="open to book" />
            <Stat value={taka(sheet.summary.revenue)} label="revenue" />
          </View>
          {open.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <T size={12} color={c.dim}>
                Open:
              </T>
              {open.slice(0, 2).map((s) => (
                <Chip key={s.start} label={`${clock(s.start)} · ${taka(s.price)}`} onPress={() => router.push({ pathname: '/walkin', params: { start: String(s.start) } })} />
              ))}
              {open.length > 2 ? <Chip label={`+${open.length - 2}`} onPress={() => router.push('/today')} /> : null}
            </View>
          ) : null}
        </>
      )}
    </Card>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <T size={22} weight="bold" numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </T>
      <T size={12} color={c.dim}>
        {label}
      </T>
    </View>
  );
}

function Chip({ label, onPress }: { label: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={{ minHeight: 36, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1.5, borderStyle: 'dashed', borderColor: c.dash, justifyContent: 'center' }}>
      <T size={13} weight="semibold">
        {label}
      </T>
    </Pressable>
  );
}

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function WeekCard({ stats, today }: { stats?: import('@/api/types').Stats; today: string }) {
  const { c } = useTheme();
  const mon = weekStart(today);
  const bars = useMemo(() => {
    const by = new Map((stats?.series ?? []).map((s) => [s.key, s.revenue]));
    const vals = WEEK.map((_, i) => by.get(addDays(mon, i)) ?? 0);
    const max = Math.max(1, ...vals);
    return vals.map((v, i) => ({ v, day: addDays(mon, i), h: Math.max(4, Math.round((v / max) * 92)) }));
  }, [stats, mon]);
  if (!stats) return null;
  const cur = stats.current.revenue;
  const prev = stats.previous.revenue;
  const change = prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null;
  const busiest = [...stats.byHour].sort((a, b) => b.bookings - a.bookings)[0];
  return (
    <Card style={{ borderRadius: 20, padding: 16, gap: 14 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Pressable accessibilityRole="button" accessibilityHint="Opens stats and reports" onPress={() => router.push('/stats')}>
          <T size={16} weight="semibold">
            This week ›
          </T>
          <T size={24} weight="bold">
            {taka(cur)}
          </T>
          <T size={12} color={c.dim}>
            so far · {stats.current.bookings} booking{stats.current.bookings === 1 ? '' : 's'}
          </T>
        </Pressable>
        {change !== null ? (
          <View style={{ backgroundColor: change >= 0 ? c.successSoft : c.dangerSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 }}>
            <T size={12} weight="semibold" color={change >= 0 ? c.success : c.danger}>
              {change >= 0 ? '+' : '−'}
              {Math.abs(change)}% vs last week
            </T>
          </View>
        ) : null}
      </View>
      <View accessibilityRole="image" accessibilityLabel="Revenue per day this week" style={{ flexDirection: 'row', gap: 8, height: 120, alignItems: 'flex-end' }}>
        {bars.map((b, i) => {
          const isToday = b.day === today;
          const ahead = b.day > today;
          return (
            <View key={b.day} style={{ flex: 1, alignItems: 'center', gap: 6, justifyContent: 'flex-end', height: '100%' }}>
              <View
                style={{
                  width: '100%',
                  height: ahead ? 40 : b.h,
                  borderRadius: 8,
                  backgroundColor: ahead ? 'transparent' : isToday ? c.lime : c.bar,
                  borderWidth: ahead ? 1.5 : 0,
                  borderStyle: 'dashed',
                  borderColor: c.dash,
                }}
              />
              <T size={11} weight={isToday ? 'bold' : 'medium'} color={isToday ? c.text : c.dim}>
                {WEEK[i]}
              </T>
            </View>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1, backgroundColor: c.chip, borderRadius: 14, padding: 12 }}>
          <T size={12} color={c.dim}>
            Occupancy
          </T>
          <T size={18} weight="bold">
            {Math.round(stats.current.occupancy)}%
          </T>
        </View>
        <View style={{ flex: 1, backgroundColor: c.chip, borderRadius: 14, padding: 12 }}>
          <T size={12} color={c.dim}>
            Busiest hour
          </T>
          <T size={18} weight="bold">
            {busiest && busiest.bookings > 0 ? timeRange(busiest.hour * 60, busiest.hour * 60 + 60).replace(/:00/g, '') : '—'}
          </T>
        </View>
      </View>
    </Card>
  );
}
