import { router, useFocusEffect } from 'expo-router';
import { Lock, Plus } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, useWindowDimensions, View, type ScrollViewInstance, type ViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDaySheet, useIsStaff } from '@/api/queries';
import { useVenue } from '@/api/venue';
import { addDays, longDay, todayDhaka } from '@/lib/format';
import { Button, Empty, ErrorNote, Loading, T } from '@/ui/kit';
import { AppHeader, LiveChip, MoneySplit } from '@/ui/parts';
import { WeekStrip } from '@/ui/week-strip';
import { useSide, useWide } from '@/ui/page';
import { SessionTimeline, useSessionActions } from '@/ui/session-row';
import { setQuickDay } from '@/ui/quick-actions';
import { useTheme } from '@/ui/theme';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';

/**
 * The day sheet of one turf (design: "Today"): the light header with the day's numbers, Walk-in
 * and Close time, a sticky day strip, then every session. `lead` replaces the turf pill in the
 * header (the Schedule page's back button + turf); `footer` goes under the sessions.
 * `quickActions`: Home, where the owner's + in the tab bar has Walk-in and Close time instead of
 * the buttons (it opens them on the day shown here). Staff have no +, so they get Walk-in here.
 */
export function DaySchedule({
  lead,
  footer,
  initialDay,
  onRefresh,
  quickActions,
}: {
  lead?: React.ReactNode;
  footer?: React.ReactNode;
  initialDay?: string;
  onRefresh?: () => void;
  quickActions?: boolean;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const today = todayDhaka();
  const [day, setDay] = useState(initialDay && /^\d{4}-\d{2}-\d{2}$/.test(initialDay) ? initialDay : today);
  const { venue } = useVenue();
  const q = useDaySheet(venue?.id, day);
  const pull = usePullToRefresh(() => (onRefresh?.(), q.refetch()));
  const staff = useIsStaff();
  const buttons = !quickActions || staff;
  useFocusEffect(
    useCallback(() => {
      if (!quickActions) return;
      setQuickDay(day);
      return () => setQuickDay(null);
    }, [quickActions, day]),
  );
  // Never show another day's sheet while this one loads.
  const sheet = q.data?.day === day && q.data.venue.id === venue?.id ? q.data : undefined;

  // One page scrolls (header, stats, buttons, sessions); the day strip sticks under the status bar.
  // On opening a day, bring the first session that hasn't ended into view, only when it's off-screen
  // (so the stats stay in sight for a morning check).
  const { height: screenH } = useWindowDimensions();
  const wide = useWide();
  const side = useSide();
  const listRef = useRef<ScrollViewInstance>(null);
  const stripH = useRef(82);
  const upcomingRef = useRef<ViewInstance>(null);
  const scrolledFor = useRef('');
  const firstUpcoming = sheet ? sheet.sessions.findIndex((x) => !x.past) : -1;
  // Measured against the page a moment after layout, once every row is in place (scrolling any
  // earlier stops short, at the end of the rows laid out so far).
  const scrollToUpcoming = () => {
    const key = `${venue?.id}:${day}`;
    if (scrolledFor.current === key) return;
    scrolledFor.current = key;
    setTimeout(() => {
      const row = upcomingRef.current;
      const page = listRef.current;
      if (!row || !page) return;
      row.measureLayout(page, (_x: number, y: number) => {
        if (y + 80 > screenH - insets.top - 24) page.scrollTo({ y: Math.max(0, y - stripH.current - 8), animated: false });
      });
    }, 120);
  };

  const { closeOne, reopenNow } = useSessionActions(day);

  const openCount = sheet?.sessions.filter((s) => s.status === 'available' && !s.past).length ?? 0;
  // A hold running out writes nothing (no realtime event): reload the day when the earliest one ends.
  const nextHoldEnd =
    sheet?.sessions.reduce<number | null>(
      (m, x) => (x.status === 'held' && x.heldUntil && (m === null || x.heldUntil < m) ? x.heldUntil : m),
      null,
    ) ?? null;
  useEffect(() => {
    if (!nextHoldEnd) return;
    const t = setTimeout(() => void q.refetch(), Math.max(0, nextHoldEnd - Date.now() + 800));
    return () => clearTimeout(t);
  }, [nextHoldEnd, q]);

  const header = (
    <AppHeader
      inset={false}
      lead={lead}
      allTurfs={false}
      eyebrow={longDay(day)}
      title={
        day === today
          ? 'Today'
          : day === addDays(today, 1)
            ? 'Tomorrow'
            : day === addDays(today, -1)
              ? 'Yesterday'
              : longDay(day).split(',')[0]!
      }
      right={<LiveChip />}
    />
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {/* Status bar band: the sticky day strip slides up to here, never under the notch. */}
      <View style={{ height: insets.top, backgroundColor: c.bg }} />
      {/* On a tablet the title row stays; a phone needs the height, so it scrolls away. */}
      {wide ? header : null}
      <ScrollView
        ref={listRef}
        style={{ flex: 1 }}
        // The day strip: 3rd child, or 2nd when the button row is left out (the owner's Home).
        stickyHeaderIndices={[buttons ? 2 : 1]}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={c.dim} />}>
        <View>
          {wide ? null : header}
          {/* The day's takings are the owner's: staff see the schedule only. */}
          {staff ? null : (
            <View style={{ paddingHorizontal: 16 }}>
              <MoneySplit sheet={sheet} label={day === today ? 'today' : 'this day'} />
            </View>
          )}
        </View>

        {/* Staff can add walk-ins but not close time (owner only). The side menu has its own Walk-in button. */}
        {!buttons || (side && (quickActions || staff)) ? null : quickActions || staff ? (
          <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 12 }}>
            <Button
              small
              label="Walk-in"
              icon={(fg) => <Plus size={15} color={fg} />}
              style={{ flex: 1, minHeight: 36 }}
              disabled={!openCount}
              onPress={() => router.push({ pathname: '/walkin', params: { day } })}
            />
          </View>
        ) : (
          <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 12 }}>
            <Button
              small
              label="Walk-in"
              icon={(fg) => <Plus size={15} color={fg} />}
              style={{ flex: 1, minHeight: 36 }}
              disabled={!openCount}
              onPress={() => router.push({ pathname: '/walkin', params: { day } })}
            />
            <Button
              small
              kind="outline"
              label="Close time"
              icon={<Lock size={14} color={c.text} />}
              style={{ flex: 1, minHeight: 36 }}
              onPress={() => router.push({ pathname: '/close-time', params: { day } })}
            />
          </View>
        )}

        {/* Sticky: stays at the top while the sessions scroll under it. */}
        <View onLayout={(e) => (stripH.current = e.nativeEvent.layout.height)}>
          <WeekStrip day={day} today={today} onChange={setDay} />
        </View>

        <View style={{ paddingHorizontal: 16, gap: 8 }}>
          {!venue ? (
            <Empty title="No turf yet" />
          ) : q.error ? (
            // A sheet that couldn't be refreshed isn't shown: its open times may be booked by now.
            <ErrorNote error={q.error} onRetry={() => q.refetch()} />
          ) : !sheet ? (
            <Loading />
          ) : sheet.sessions.length === 0 ? (
            <Empty title="Closed this day" body="No sessions are set for this day." />
          ) : (
            <SessionTimeline
              sessions={sheet.sessions}
              day={day}
              onReopen={staff ? undefined : reopenNow}
              onClose={staff ? undefined : closeOne}
              mark={firstUpcoming > 0 ? { index: firstUpcoming, ref: upcomingRef, onLayout: scrollToUpcoming } : undefined}
            />
          )}
        </View>
        {footer ? <View style={{ paddingHorizontal: 16, paddingTop: 24, gap: 14 }}>{footer}</View> : null}
      </ScrollView>
    </View>
  );
}

export function HeroStat({ label, value, lime }: { label: string; value: string; lime?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: lime ? c.lime : c.heroRaised, borderRadius: 14, padding: 10 }}>
      <T size={11} color={lime ? '#3d4a00' : c.heroDim}>
        {label}
      </T>
      <T
        size={lime ? 16 : 20}
        weight={lime ? 'bold' : 'semibold'}
        color={lime ? c.onLime : '#ffffff'}
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{ marginTop: 4 }}>
        {value}
      </T>
    </View>
  );
}
