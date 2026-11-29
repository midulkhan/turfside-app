import { router, useLocalSearchParams } from 'expo-router';
import { ChevronLeft, Footprints, Lock, LockOpen, Plus } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDaySheet, useRemoveBlock } from '@/api/queries';
import type { DaySession } from '@/api/types';
import { useVenue } from '@/api/venue';
import { addDays, clock, dayNum, longDay, period, taka, takaShort, timeRange, todayDhaka, toHHMM, weekdayShort } from '@/lib/format';
import { Button, Empty, ErrorNote, Loading, T, useLightStatusBar, goBack } from '@/ui/kit';
import { BellButton, LiveChip, payLine, TurfPicker } from '@/ui/parts';
import { useTheme } from '@/ui/theme';

const KIND: Record<string, string> = { closed: 'Closed', maintenance: 'Maintenance', event: 'Event', private: 'Private / corporate', tournament: 'Tournament' };

/** The day sheet of one turf (design: "Today"). */
export default function Today() {
  const { c } = useTheme();
  useLightStatusBar();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ day?: string }>();
  const today = todayDhaka();
  const [day, setDay] = useState(params.day && /^\d{4}-\d{2}-\d{2}$/.test(params.day) ? params.day : today);
  const { venue } = useVenue();
  const q = useDaySheet(venue?.id, day);
  const remove = useRemoveBlock();
  // Never show another day's sheet while this one loads.
  const sheet = q.data?.day === day && q.data.venue.id === venue?.id ? q.data : undefined;

  const strip = Array.from({ length: 15 }, (_, i) => addDays(day, i - 3));
  const stripRef = useRef<ScrollViewInstance>(null);
  // Open the sheet at the first session that hasn't ended yet (not at opening time), once per day shown.
  const listRef = useRef<ScrollViewInstance>(null);
  const scrolledFor = useRef('');
  const firstUpcoming = sheet ? sheet.sessions.findIndex((x) => !x.past) : -1;
  const onUpcomingLayout = (y: number) => {
    const key = `${venue?.id}:${day}`;
    if (scrolledFor.current === key) return;
    scrolledFor.current = key;
    listRef.current?.scrollTo({ y: Math.max(0, y - 8), animated: false });
  };
  useEffect(() => {
    stripRef.current?.scrollTo({ x: 2 * 54, animated: false });
  }, [day]);

  const reopen = (s: DaySession) => {
    if (!s.block) return;
    if (s.block.tournamentId) return Alert.alert('Tournament closure', 'Change the tournament on the owner dashboard to remove it.');
    Alert.alert('Open this time again?', `${timeRange(s.start, s.end)} becomes bookable in the app at once.`, [
      { text: 'Keep closed', style: 'cancel' },
      { text: 'Open again', onPress: () => remove.mutate(s.block!.id, { onError: (e) => Alert.alert('Couldn’t open it', e.message) }) },
    ]);
  };
  const closeOne = (s: DaySession) =>
    router.push({ pathname: '/close-time', params: { day, start: toHHMM(s.start), end: toHHMM(s.end) } });

  const openCount = sheet?.sessions.filter((s) => s.status === 'available' && !s.past).length ?? 0;
  // A hold running out writes nothing (no realtime event): reload the day when the earliest one ends.
  const nextHoldEnd = sheet?.sessions.reduce<number | null>((m, x) => (x.status === 'held' && x.heldUntil && (m === null || x.heldUntil < m) ? x.heldUntil : m), null) ?? null;
  useEffect(() => {
    if (!nextHoldEnd) return;
    const t = setTimeout(() => void q.refetch(), Math.max(0, nextHoldEnd - Date.now() + 800));
    return () => clearTimeout(t);
  }, [nextHoldEnd, q]);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ backgroundColor: c.hero, paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 20, borderBottomLeftRadius: 28, borderBottomRightRadius: 28, gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => goBack()} style={{ width: 40, height: 44, justifyContent: 'center' }}>
            <ChevronLeft size={24} color="#ffffff" />
          </Pressable>
          <View style={{ flex: 1, minWidth: 0 }}>
            <TurfPicker onDark allowAll={false} label="Your turf" />
          </View>
          <BellButton onDark />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <View>
            <T size={13} color={c.heroDim}>
              {longDay(day)}
            </T>
            <T size={30} weight="semibold" color="#ffffff" style={{ letterSpacing: -0.6 }}>
              {day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : day === addDays(today, -1) ? 'Yesterday' : weekdayShort(day)}
            </T>
          </View>
          <LiveChip onDark />
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <HeroStat label="Booked" value={sheet ? String(sheet.summary.booked) : '–'} />
          <HeroStat label="Open" value={sheet ? String(sheet.summary.available) : '–'} />
          <HeroStat label="Closed" value={sheet ? String(sheet.summary.blocked) : '–'} />
          <HeroStat label="Revenue" value={sheet ? takaShort(sheet.summary.revenue) : '–'} lime />
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 16 }}>
        <Button label="Walk-in" icon={(fg) => <Plus size={18} color={fg} />} style={{ flex: 1 }} disabled={!openCount} onPress={() => router.push({ pathname: '/walkin', params: { day } })} />
        <Button kind="outline" label="Close time" icon={<Lock size={17} color={c.text} />} style={{ flex: 1 }} onPress={() => router.push({ pathname: '/close-time', params: { day } })} />
      </View>

      <View>
        <ScrollView ref={stripRef} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingVertical: 12 }}>
          {strip.map((d) => {
            const on = d === day;
            return (
              <Pressable
                key={d}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={longDay(d)}
                onPress={() => setDay(d)}
                style={{ width: 48, height: 58, borderRadius: 14, backgroundColor: on ? c.hero : c.card, borderWidth: on ? 0 : 1, borderColor: c.line, alignItems: 'center', justifyContent: 'center', gap: 2 }}
              >
                <T size={11} color={on ? c.lime : c.dim}>
                  {weekdayShort(d)}
                </T>
                <T size={16} weight="bold" color={on ? '#ffffff' : c.text}>
                  {String(dayNum(d))}
                </T>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView
        ref={listRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 8 }}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}
      >
        {!venue ? (
          <Empty title="No turf yet" />
        ) : q.error && !sheet ? (
          <ErrorNote error={q.error} onRetry={() => q.refetch()} />
        ) : !sheet ? (
          <Loading />
        ) : sheet.sessions.length === 0 ? (
          <Empty title="Closed this day" body="No sessions are set for this day." />
        ) : (
          sheet.sessions.map((s, i) => (
            <View key={`${s.kind ?? 's'}-${s.start}-${s.booking?.id ?? i}`} onLayout={i === firstUpcoming && i > 0 ? (e) => onUpcomingLayout(e.nativeEvent.layout.y) : undefined}>
              <SessionRow s={s} day={day} onReopen={reopen} onClose={closeOne} />
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

function HeroStat({ label, value, lime }: { label: string; value: string; lime?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: lime ? c.lime : c.heroRaised, borderRadius: 14, padding: 10 }}>
      <T size={11} color={lime ? '#3d4a00' : c.heroDim}>
        {label}
      </T>
      <T size={lime ? 16 : 20} weight={lime ? 'bold' : 'semibold'} color={lime ? c.onLime : '#ffffff'} numberOfLines={1} adjustsFontSizeToFit style={{ marginTop: 4 }}>
        {value}
      </T>
    </View>
  );
}

function SessionRow({ s, day, onReopen, onClose }: { s: DaySession; day: string; onReopen: (s: DaySession) => void; onClose: (s: DaySession) => void }) {
  const { c } = useTheme();
  const b = s.booking;
  const walkin = b?.source === 'walkin';
  const time = (
    <View style={{ width: 56 }}>
      <T size={13} weight="semibold" color={s.past ? c.dim : c.text}>
        {clock(s.start, false)}
      </T>
      <T size={11} weight="medium" color={c.dim}>
        {period(s.start)}
      </T>
    </View>
  );
  const box = (bg: string, line: string, dashed = false) => ({
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    backgroundColor: bg,
    borderWidth: dashed ? 1.5 : 1,
    borderStyle: dashed ? ('dashed' as const) : ('solid' as const),
    borderColor: line,
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 14,
    opacity: s.past && s.status === 'available' ? 0.55 : 1,
  });

  if ((s.status === 'booked' || s.status === 'checked_in') && b) {
    return (
      <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/booking/[id]', params: { id: b.id } })} style={box(walkin ? c.orangeSoft : c.card, walkin ? c.orangeLine : c.line)}>
        {time}
        <View style={{ flex: 1, minWidth: 0 }}>
          <T weight="semibold" numberOfLines={1}>
            {b.customer.name}
          </T>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {walkin ? <Footprints size={13} color={c.orange} /> : null}
            <T size={12} color={walkin ? c.orange : c.dim} numberOfLines={1}>
              {payLine(b)}
              {s.bookedFor ? ` · from ${weekdayShort(s.bookedFor)}` : ''}
              {b.start !== s.start || b.end !== s.end ? ` · ${timeRange(b.start, b.end)}` : ''}
            </T>
          </View>
        </View>
        <T weight="semibold">{taka(s.price)}</T>
      </Pressable>
    );
  }
  if (s.status === 'blocked') {
    return (
      <Pressable accessibilityRole="button" accessibilityHint="Opens this time again" onPress={() => onReopen(s)} style={box(c.muted, c.line)}>
        {time}
        <View style={{ flex: 1, minWidth: 0 }}>
          <T weight="semibold">Closed · {KIND[s.block?.tournamentId ? 'tournament' : (s.block?.kind ?? 'closed')] ?? 'Closed'}</T>
          {s.block?.reason ? (
            <T size={12} color={c.dim} numberOfLines={1}>
              {s.block.reason}
            </T>
          ) : null}
        </View>
        <LockOpen size={18} color={c.dim} />
      </Pressable>
    );
  }
  if (s.status === 'held') {
    return (
      <View style={box(c.infoSoft, c.infoLine)}>
        {time}
        <View style={{ flex: 1 }}>
          <T weight="semibold">Being paid now</T>
          <T size={12} color={c.info}>
            {s.heldUntil ? <HoldLeft until={s.heldUntil} /> : 'A player is paying in the app'}
          </T>
        </View>
        <T weight="semibold">{taka(s.price)}</T>
      </View>
    );
  }
  if (s.past) {
    return (
      <View style={box(c.card, c.line)}>
        {time}
        <View style={{ flex: 1 }}>
          <T weight="semibold" color={c.dim}>
            Not booked
          </T>
        </View>
        <T weight="semibold" color={c.dim}>
          {taka(s.price)}
        </T>
      </View>
    );
  }
  return (
    <View style={box(c.card, c.dash, true)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${clock(s.start)}, open, ${taka(s.price)}. Add a walk-in`}
        onPress={() => router.push({ pathname: '/walkin', params: { day, start: String(s.start) } })}
        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 }}
      >
        {time}
        <View style={{ flex: 1 }}>
          <T weight="semibold" color={c.limeText}>
            Open
          </T>
          <T size={12} color={c.dim}>
            Tap to add a walk-in
          </T>
        </View>
        <T weight="semibold">{taka(s.price)}</T>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={`Close ${clock(s.start)}`} hitSlop={6} onPress={() => onClose(s)} style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center' }}>
        <Lock size={15} color={c.dim} />
      </Pressable>
    </View>
  );
}

/** "Free in 3:05 if they don't pay" — counts down each second. */
function HoldLeft({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  const sec = Math.max(0, Math.ceil((until - now) / 1000));
  return sec > 0 ? `Free in ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} if they don’t pay` : 'Freeing up…';
}
