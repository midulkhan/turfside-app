import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { ArrowUpDown, ChevronLeft, ChevronRight, Download, Search, SlidersHorizontal, X } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, SectionList, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import * as api from '@/api/client';
import { useBookings, useIsStaff, useStats } from '@/api/queries';
import type { Booking, BookingFilter } from '@/api/types';
import { useVenue } from '@/api/venue';
import { shareCsv } from '@/lib/csv';
import { prefs } from '@/lib/storage';
import { addDays, clock, dayNum, daysBetween, monthRange, monthShort, onCalendar, rangeLabel, relDay, shortDay, taka, weekdayShort, weekStart, yearOf } from '@/lib/format';
import { RangeCalendar } from '@/ui/calendar';
import { PeriodStrip, type StripItem } from '@/ui/period-strip';
import { Button, Empty, ErrorNote, Loading, Segments, SideSheet, T } from '@/ui/kit';
import { useToday } from '@/lib/use-today';
import { useWide } from '@/ui/page';
import { AppHeader, BookingRow, SummaryCard, sourceLabel } from '@/ui/parts';
import { font, useTheme } from '@/ui/theme';

type Period = 'upcoming' | 'today' | '7d' | '30d' | 'month' | 'all' | 'dates';
type Status = 'all' | 'upcoming' | 'checked_in' | 'completed' | 'cancelled';
type Source = 'all' | 'mobile' | 'web' | 'walkin';
const PERIODS: { key: Period; label: string }[] = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'today', label: 'Day' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: 'month', label: 'Month' },
  { key: 'all', label: 'All time' },
  { key: 'dates', label: 'Pick dates' },
];
// The website's filters: "Any status / Upcoming / Checked in / Played / Cancelled" and "App + walk-in / App only / Walk-in only".
const STATUSES: { key: Status; label: string }[] = [
  { key: 'all', label: 'Any status' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'checked_in', label: 'Checked in' },
  { key: 'completed', label: 'Played' },
  { key: 'cancelled', label: 'Cancelled' },
];
const SOURCES: { key: Source; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'mobile', label: 'App' },
  { key: 'web', label: 'Website' },
  { key: 'walkin', label: 'Walk-in' },
];
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
type Filters = { period: Period; status: Status; source: Source; range: { from: string; to: string } };

type Range = { from: string; to: string };
/** Where Day / 7 days / 30 days / Month start when picked: today, the last 7 or 30 days, this month. */
function startRange(p: Period, today: string): Range {
  if (p === 'today') return { from: today, to: today };
  if (p === '7d') return { from: addDays(today, -6), to: today };
  if (p === '30d') return { from: addDays(today, -29), to: today };
  if (p === 'month') return monthRange(today);
  return { from: addDays(today, -6), to: today };
}
const keyOf = (r: Range) => `${r.from}_${r.to}`;
/** The chips for the swipeable strip, in date order, ending a little after now. */
function stripItems(p: Period, today: string): { items: StripItem[]; width: number } | null {
  const item = (r: Range, top: string, main: string, now: boolean): StripItem => ({ key: keyOf(r), from: r.from, to: r.to, top, main, now });
  const months = (r: Range) => (monthShort(r.from) === monthShort(r.to) ? monthShort(r.to) : `${monthShort(r.from)}–${monthShort(r.to)}`);
  if (p === 'today') {
    const items = Array.from({ length: 91 }, (_, i) => {
      const d = addDays(today, i - 60);
      return item({ from: d, to: d }, d === today ? 'Today' : weekdayShort(d), String(dayNum(d)).padStart(2, '0'), d === today);
    });
    return { items, width: 66 };
  }
  if (p === '7d' || p === '30d') {
    const len = p === '7d' ? 7 : 30;
    const items = Array.from({ length: p === '7d' ? 30 : 14 }, (_, i) => {
      const k = (p === '7d' ? 25 : 11) - i; // how many stretches back from now
      const to = addDays(today, -len * k);
      const r = { from: addDays(to, -(len - 1)), to };
      return item(r, months(r), `${dayNum(r.from)}–${dayNum(r.to)}`, k === 0);
    });
    return { items, width: p === '7d' ? 84 : 96 };
  }
  if (p === 'month') {
    const items = Array.from({ length: 27 }, (_, i) => {
      const r = monthRange(today, i - 23);
      return item(r, String(yearOf(r.from)), monthShort(r.from), i === 23);
    });
    return { items, width: 64 };
  }
  return null;
}

/** 'new': the booking made last on top. 'time': in the order they're played, under a heading per day. */
type Order = 'new' | 'time';
const ORDER_KEY = 'ts.owner.bookings.order';
function filterFor(p: Period, range: Range, order: Order): BookingFilter {
  const sort = order === 'new' ? 'created_desc' : p === 'upcoming' || p === 'today' ? 'day_asc' : 'day_desc';
  if (p === 'upcoming') return { status: 'upcoming', sort };
  if (p === 'all') return { sort };
  return { from: range.from, to: range.to, sort };
}

export default function Bookings() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const wide = useWide();
  const { filterId, selected, venues } = useVenue();
  const today = useToday();
  // Applied filters, and the copy the filter sheet edits until "Show bookings".
  const [applied, setApplied] = useState<Filters>({ period: 'upcoming', status: 'all', source: 'all', range: startRange('today', today) });
  const { period, status, source, range } = applied;
  // Left open past midnight: a list that starts or ends at today moves on with it.
  const [lastToday, setLastToday] = useState(today);
  if (lastToday !== today) {
    setLastToday(today);
    if (keyOf(range) === keyOf(startRange(period, lastToday))) setApplied({ ...applied, range: startRange(period, today) });
  }
  const [order, setOrder] = useState<Order>('new');
  useEffect(() => {
    prefs.get(ORDER_KEY).then((v) => v === 'time' && setOrder('time')).catch(() => {});
  }, []);
  const flipOrder = () => {
    const next = order === 'new' ? 'time' : 'new';
    setOrder(next);
    void prefs.set(ORDER_KEY, next).catch(() => {});
  };
  const [open, setOpen] = useState(false);
  // The pull-to-refresh spinner only for a pull, not every time a filter or search reloads the list.
  const [pulling, setPulling] = useState(false);
  const [draft, setDraft] = useState(applied);
  const active = (period !== 'upcoming' && period !== 'today' ? 1 : 0) + (status !== 'all' ? 1 : 0) + (source !== 'all' ? 1 : 0);
  // Day / 7 days / 30 days / Month: a strip of chips to swipe through. Picked dates: ‹ range › arrows.
  // Upcoming shows the day strip too (no day picked): tap a day to see just that day.
  const strip = useMemo(() => stripItems(period === 'upcoming' ? 'today' : period, today), [period, today]);
  const dayStrip = period === 'upcoming' || period === 'today';
  const span = period === 'dates' ? range : null;
  const step = (dir: -1 | 1) => {
    if (!span) return;
    const n = daysBetween(span.from, span.to) * dir;
    setApplied((a) => ({ ...a, range: { from: addDays(span.from, n), to: addDays(span.to, n) } }));
  };
  const periodLabel = period === 'dates' ? rangeLabel(range.from, range.to) : PERIODS.find((x) => x.key === period)!.label;
  const summary = [span || (strip && period !== 'upcoming') ? null : periodLabel, status !== 'all' ? STATUSES.find((x) => x.key === status)!.label : null, source !== 'all' ? SOURCES.find((x) => x.key === source)!.label : null]
    .filter(Boolean)
    .join(' · ');
  const draftOk = draft.period !== 'dates' || (isDay(draft.range.from) && isDay(draft.range.to) && draft.range.to >= draft.range.from);
  const draftSpan = draft.period === 'dates' && isDay(draft.range.from) ? draft.range : null;
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);

  const base = filterFor(period, range, order);
  // A status choice narrows the period's list (Upcoming already means "not played yet").
  // With Upcoming, another status (Checked in, Cancelled…) keeps to today on, not every past one.
  const narrowed = period === 'upcoming' && status !== 'all' && status !== 'upcoming' ? { from: today } : {};
  const filter: BookingFilter = { ...base, ...narrowed, status: status === 'all' ? base.status : status, venueId: filterId, source, q: q || undefined, limit: 30 };
  const list = useInfiniteQuery({
    queryKey: ['live', 'bookings', 'list', filter],
    queryFn: ({ pageParam, signal }) => api.bookings({ ...filter, cursor: pageParam }, signal),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });

  const total = list.data?.pages[0]?.total ?? 0;
  const sections = useMemo(() => {
    const items = list.data?.pages.flatMap((p) => p.items) ?? [];
    // Newest first jumps between days, so each row carries its own day instead of a heading.
    if (order === 'new') return items.length ? [{ day: '', title: '', data: items }] : [];
    const by = new Map<string, Booking[]>();
    // The calendar day it's played: Friday's 1:00 AM session is on Saturday, like in the booking itself.
    for (const b of items) {
      const d = onCalendar(b).day;
      by.set(d, [...(by.get(d) ?? []), b]);
    }
    return [...by.entries()].map(([day, data]) => ({ day, title: relDay(day, today) === shortDay(day) ? shortDay(day) : `${relDay(day, today)} · ${shortDay(day)}`, data }));
  }, [list.data, today, order]);

  // "Export page (CSV)": the bookings loaded so far, same columns as the website.
  const exportCsv = () => {
    const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
    void shareCsv(`turfsides-bookings-${today}.csv`, [
      ['Code', 'Date', 'Start', 'End', 'Turf', 'Customer', 'Phone', 'Source', 'Status', 'Amount', 'You get'],
      ...rows.map((b) => [
        b.code,
        b.day,
        clock(b.start),
        clock(b.end),
        b.venue.name,
        b.customer.name,
        b.customer.phone ?? '',
        sourceLabel(b),
        b.status,
        b.amount,
        b.earning && b.earning.status !== 'refunded' ? b.earning.youGet : '',
      ]),
    ]);
  };

  // The numbers in the dark panel (like Home): today, still to come, this week.
  const mon = weekStart(today);
  const todayQ = useBookings({ venueId: filterId, from: today, to: today, limit: 1 });
  const upQ = useBookings({ venueId: filterId, status: 'upcoming', limit: 1 });
  const week = useStats(filterId, mon, addDays(mon, 6));
  // Today's count for owners comes from the same stats as the week, so cancelled bookings don't count.
  const todayStats = useStats(filterId, today, today);
  // Staff don't see revenue (owner only): their panel counts bookings.
  const staff = useIsStaff();
  const num = (n: number | undefined) => (n == null ? '–' : String(n));

  const upChip = (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: period === 'upcoming' }}
      accessibilityLabel="Upcoming bookings"
      onPress={() => setApplied((a) => ({ ...a, period: 'upcoming' }))}
      style={({ pressed }) => ({
        width: 92,
        height: 72,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        backgroundColor: period === 'upcoming' ? c.lime : c.card,
        borderWidth: 1,
        borderColor: period === 'upcoming' ? c.lime : c.line,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <T size={12} color={period === 'upcoming' ? c.onLime : c.dim}>
        From now
      </T>
      <T size={15} weight="bold" color={period === 'upcoming' ? c.onLime : c.text}>
        Upcoming
      </T>
    </Pressable>
  );

  const title = <AppHeader inset={false} eyebrow="From the app and the counter" title="Bookings" />;
  const header = (
    <View>
      {wide ? null : title}
      <View style={{ paddingHorizontal: 16, gap: 12 }}>
        {staff ? (
          <SummaryCard label="Bookings today" value={num(todayQ.data?.total)} side={{ value: num(upQ.data?.total), label: 'upcoming' }} chips={[]} />
        ) : (
          <SummaryCard
            label="Revenue this week"
            value={week.data ? taka(week.data.current.revenue) : '–'}
            side={{ value: num(upQ.data?.total), label: 'upcoming' }}
            chips={[
              { label: `${num(todayStats.data?.current.bookings)} today`, tone: 'lime' },
              { label: `${num(week.data?.current.bookings)} this week` },
            ]}
          />
        )}
        {/* Search, with the filter button beside it (filters live in a side panel, not a wall of pills). */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, borderRadius: 23, borderWidth: 1, borderColor: c.line, backgroundColor: c.card, paddingHorizontal: 14 }}>
            <Search size={18} color={c.dim} />
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder="Name, phone, or code"
              placeholderTextColor={c.subtle}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel="Search bookings"
              style={{ flex: 1, fontFamily: font.regular, fontSize: 15, color: c.text, height: 44, paddingVertical: 0 }}
            />
            {text ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => setText('')}>
                <X size={18} color={c.dim} />
              </Pressable>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={active ? `Filters, ${active} on` : 'Filters'}
            onPress={() => {
              setDraft(applied);
              setOpen(true);
            }}
            style={({ pressed }) => ({
              width: 46,
              height: 46,
              borderRadius: 23,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: active ? 0 : 1,
              borderColor: c.line,
              backgroundColor: active ? c.hero : c.card,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <SlidersHorizontal size={19} color={active ? '#ffffff' : c.text} />
            {active ? (
              <View style={{ position: 'absolute', top: -4, right: -4, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: c.lime, borderWidth: 2, borderColor: c.bg, alignItems: 'center', justifyContent: 'center' }}>
                <T size={10} weight="bold" color={c.onLime}>
                  {String(active)}
                </T>
              </View>
            ) : null}
          </Pressable>
        </View>
      </View>

      <View style={{ paddingHorizontal: 16, paddingTop: 12, gap: 10 }}>
        {strip ? (
          <PeriodStrip
            items={strip.items}
            value={period === 'upcoming' ? '' : keyOf(range)}
            width={strip.width}
            lead={dayStrip ? upChip : undefined}
            onSelect={(it) => setApplied((a) => ({ ...a, period: a.period === 'upcoming' ? 'today' : a.period, range: { from: it.from, to: it.to } }))}
          />
        ) : null}
        {span ? (
          // ‹ range › : step to the previous or next stretch of the same length.
          <View style={{ flexDirection: 'row', alignItems: 'center', height: 52, borderRadius: 14, borderWidth: 1, borderColor: c.line, backgroundColor: c.card }}>
            <StepButton label="Earlier" onPress={() => step(-1)}>
              <ChevronLeft size={20} color={c.text} />
            </StepButton>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <T size={15} weight="semibold" numberOfLines={1}>
                {rangeLabel(span.from, span.to)}
              </T>
              <T size={11} color={c.dim}>
                {`${daysBetween(span.from, span.to)} day${daysBetween(span.from, span.to) === 1 ? '' : 's'}`}
              </T>
            </View>
            <StepButton label="Later" onPress={() => step(1)}>
              <ChevronRight size={20} color={c.text} />
            </StepButton>
          </View>
        ) : null}
        {/* One quiet line: what's shown, how many, and Export. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <T size={12} color={c.dim} numberOfLines={1} style={{ flex: 1 }}>
            {summary ? (
              <T size={12} weight="semibold" color={c.text}>
                {`${summary} · `}
              </T>
            ) : null}
            {list.isPending ? '' : `${total} booking${total === 1 ? '' : 's'}`}
            {venues.length > 1 ? ` · ${selected === 'all' ? 'all turfs' : (venues.find((v) => v.id === selected)?.name ?? '')}` : ''}
            {list.isFetching && !list.isPending ? ' · updating…' : ''}
          </T>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Order: ${order === 'new' ? 'newest booking first' : 'by play time'}. Change`}
            hitSlop={4}
            onPress={flipOrder}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 40 }}>
            <ArrowUpDown size={15} color={c.text} />
            <T size={12} weight="semibold">
              {order === 'new' ? 'Newest first' : 'By play time'}
            </T>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Export CSV" hitSlop={6} onPress={exportCsv} disabled={!total} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 40, marginLeft: 6, opacity: total ? 1 : 0.4 }}>
            <Download size={15} color={c.dim} />
            <T size={12} weight="semibold" color={c.dim}>
              Export
            </T>
          </Pressable>
        </View>
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {/* Status bar band: the dark panel scrolls up under it, never under the notch. */}
      <View style={{ height: insets.top, backgroundColor: c.bg }} />
      {/* On a tablet the title row stays while the list scrolls. */}
      {wide ? title : null}
      <SectionList
        sections={list.isPending ? [] : sections}
        keyExtractor={(b) => b.id}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={pulling}
            tintColor={c.dim}
            onRefresh={() => {
              setPulling(true);
              void Promise.all([list.refetch(), todayQ.refetch(), upQ.refetch(), staff ? null : week.refetch()]).finally(() => setPulling(false));
            }}
          />
        }
        renderSectionHeader={({ section }) => !section.title ? <View style={{ height: 8 }} /> : (
          <T size={13} weight="semibold" color={c.dim} style={{ marginTop: 14, marginBottom: 8, marginHorizontal: 16 }}>
            {section.title}
          </T>
        )}
        renderItem={({ item }) => (
          <View style={{ marginBottom: 8, marginHorizontal: 16 }}>
            <BookingRow b={item} showDay={order === 'new'} showVenue={selected === 'all' && venues.length > 1} />
          </View>
        )}
        ListEmptyComponent={
          list.isPending ? (
            <Loading />
          ) : list.error && !list.data ? (
            <View style={{ padding: 16 }}>
              <ErrorNote error={list.error} onRetry={() => void list.refetch()} />
            </View>
          ) : (
            <Empty title={q ? 'No bookings match' : 'No bookings here'} body={q ? 'Try a name, phone number or booking code.' : 'Bookings from the app and walk-ins show here the moment they’re made.'} />
          )
        }
        ListFooterComponent={
          list.hasNextPage ? (
            <Button kind="outline" label="Load more" loading={list.isFetchingNextPage} onPress={() => void list.fetchNextPage()} style={{ marginTop: 8, marginHorizontal: 16 }} />
          ) : list.isFetchingNextPage ? (
            <ActivityIndicator />
          ) : undefined
        }
      />

      <SideSheet
        visible={open}
        onClose={() => setOpen(false)}
        title="Filters"
        footer={
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button kind="outline" label="Reset" style={{ flex: 1 }} onPress={() => setDraft((d) => ({ ...d, period: 'upcoming', status: 'all', source: 'all' }))} />
            <Button
              label="Show"
              style={{ flex: 1 }}
              disabled={!draftOk}
              onPress={() => {
                // A newly picked Day / 7 days / 30 days / Month starts at now; picked dates use the calendar.
                const r = draft.period === 'dates' ? draft.range : draft.period === applied.period ? applied.range : startRange(draft.period, today);
                setApplied({ ...draft, range: r });
                setOpen(false);
              }}
            />
          </View>
        }
      >
        <FilterGroup label="When">
          <Segments items={PERIODS} value={draft.period} onChange={(p) => setDraft((d) => ({ ...d, period: p }))} />
          {draft.period === 'dates' ? (
            <View style={{ gap: 8 }}>
              <RangeCalendar from={draft.range.from} to={draft.range.to} onChange={(r) => setDraft((d) => ({ ...d, range: r }))} />
              <T size={12} color={c.dim} align="center">
                {draftSpan ? (draft.range.to ? rangeLabel(draft.range.from, draft.range.to) : `From ${shortDay(draft.range.from)} — now tap the last day`) : 'Tap the first day, then the last'}
              </T>
            </View>
          ) : null}
        </FilterGroup>
        <FilterGroup label="Status">
          <Segments items={STATUSES} value={draft.status} onChange={(x) => setDraft((d) => ({ ...d, status: x }))} />
        </FilterGroup>
        <FilterGroup label="Booked from">
          <Segments items={SOURCES} value={draft.source} onChange={(x) => setDraft((d) => ({ ...d, source: x }))} />
        </FilterGroup>
      </SideSheet>
    </View>
  );
}

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <T size={13} weight="semibold" color={c.dim}>
        {label}
      </T>
      {children}
    </View>
  );
}

function StepButton({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => ({ width: 48, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: pressed ? c.muted : 'transparent' })}
    >
      {children}
    </Pressable>
  );
}
