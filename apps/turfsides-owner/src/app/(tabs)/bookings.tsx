import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ChevronDown, Download, Plus, Search, X } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, SectionList, TextInput, View } from 'react-native';

import * as api from '@/api/client';
import type { Booking, BookingFilter } from '@/api/types';
import { useVenue } from '@/api/venue';
import { shareCsv } from '@/lib/csv';
import { addDays, clock, relDay, shortDay, todayDhaka } from '@/lib/format';
import { Button, Empty, ErrorNote, Field, Loading, Segments, Sheet, T, TabTitle } from '@/ui/kit';
import { BookingRow, TurfPicker } from '@/ui/parts';
import { font, useTheme } from '@/ui/theme';

type Period = 'upcoming' | 'today' | '7d' | '30d' | 'all' | 'dates';
type Status = 'all' | 'upcoming' | 'checked_in' | 'completed' | 'cancelled';
type Source = 'all' | 'app' | 'walkin';
const PERIODS: { key: Period; label: string }[] = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: 'all', label: 'All' },
  { key: 'dates', label: 'Dates' },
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
  { key: 'all', label: 'App + walk-in' },
  { key: 'app', label: 'App only' },
  { key: 'walkin', label: 'Walk-in only' },
];
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

function filterFor(p: Period, today: string, range: { from: string; to: string }): BookingFilter {
  if (p === 'dates') return { from: range.from, to: range.to, sort: 'day_desc' };
  if (p === 'upcoming') return { status: 'upcoming', sort: 'day_asc' };
  if (p === 'today') return { from: today, to: today, sort: 'day_asc' };
  if (p === '7d') return { from: addDays(today, -6), to: today, sort: 'day_desc' };
  if (p === '30d') return { from: addDays(today, -29), to: today, sort: 'day_desc' };
  return { sort: 'day_desc' };
}

export default function Bookings() {
  const { c } = useTheme();
  const { filterId, selected, venues } = useVenue();
  const today = todayDhaka();
  const [period, setPeriod] = useState<Period>('upcoming');
  const [source, setSource] = useState<Source>('all');
  const [status, setStatus] = useState<Status>('all');
  const [range, setRange] = useState({ from: addDays(today, -6), to: today });
  const [picker, setPicker] = useState<'status' | 'source' | 'dates' | null>(null);
  const [draft, setDraft] = useState(range);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);

  const base = filterFor(period, today, range);
  // A status choice narrows the period's list (Upcoming already means "not played yet").
  const filter: BookingFilter = { ...base, status: status === 'all' ? base.status : status, venueId: filterId, source, q: q || undefined, limit: 30 };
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
    const by = new Map<string, Booking[]>();
    for (const b of list.data?.pages.flatMap((p) => p.items) ?? []) by.set(b.day, [...(by.get(b.day) ?? []), b]);
    return [...by.entries()].map(([day, data]) => ({ day, title: relDay(day, today) === shortDay(day) ? shortDay(day) : `${relDay(day, today)} · ${shortDay(day)}`, data }));
  }, [list.data, today]);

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
        b.source === 'walkin' ? 'Walk-in' : 'App',
        b.status,
        b.amount,
        b.earning && b.earning.status !== 'refunded' ? b.earning.youGet : '',
      ]),
    ]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <TabTitle
        title="Bookings"
        subtitle="Every booking from the app and the counter"
        right={
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {venues.length > 1 ? <TurfPicker /> : null}
            <Button small kind="lime" label="Walk-in" icon={(fg) => <Plus size={16} color={fg} />} onPress={() => router.push('/walkin')} />
          </View>
        }
      />
      <View style={{ paddingHorizontal: 16, gap: 10, paddingBottom: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 46, borderRadius: 14, borderWidth: 1, borderColor: c.line, backgroundColor: c.card, paddingHorizontal: 12 }}>
          <Search size={18} color={c.dim} />
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Name, phone or code"
            placeholderTextColor={c.subtle}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="Search bookings"
            style={{ flex: 1, fontFamily: font.regular, fontSize: 15, color: c.text, minHeight: 44 }}
          />
          {text ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => setText('')}>
              <X size={18} color={c.dim} />
            </Pressable>
          ) : null}
        </View>
        <Segments
          items={PERIODS}
          value={period}
          onChange={(p) => {
            if (p === 'dates') {
              setDraft(range);
              setPicker('dates');
            }
            setPeriod(p);
          }}
        />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <FilterPill label={STATUSES.find((x) => x.key === status)!.label} onPress={() => setPicker('status')} />
          <FilterPill label={SOURCES.find((x) => x.key === source)!.label} onPress={() => setPicker('source')} />
          {period === 'dates' ? <FilterPill label={`${shortDay(range.from)} – ${shortDay(range.to)}`} onPress={() => (setDraft(range), setPicker('dates'))} /> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <T size={12} color={c.dim}>
            {list.isPending ? ' ' : `${total} booking${total === 1 ? '' : 's'} · ${selected === 'all' ? 'all turfs' : (venues.find((v) => v.id === selected)?.name ?? '')}`}
            {list.isFetching && !list.isPending ? ' · updating…' : ''}
          </T>
          <Pressable accessibilityRole="button" onPress={exportCsv} disabled={!total} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, opacity: total ? 1 : 0.4 }}>
            <Download size={15} color={c.dim} />
            <T size={12} weight="semibold" color={c.dim}>
              Export (CSV)
            </T>
          </Pressable>
        </View>
      </View>

      {list.isPending ? (
        <Loading />
      ) : list.error && !list.data ? (
        <View style={{ padding: 16 }}>
          <ErrorNote error={list.error} onRetry={() => void list.refetch()} />
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(b) => b.id}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
          refreshControl={<RefreshControl refreshing={list.isRefetching && !list.isFetchingNextPage} onRefresh={() => void list.refetch()} />}
          renderSectionHeader={({ section }) => (
            <T size={13} weight="semibold" color={c.dim} style={{ marginTop: 14, marginBottom: 8 }}>
              {section.title}
            </T>
          )}
          renderItem={({ item }) => (
            <View style={{ marginBottom: 8 }}>
              <BookingRow b={item} showVenue={selected === 'all' && venues.length > 1} />
            </View>
          )}
          ListEmptyComponent={
            <Empty title={q ? 'No bookings match' : 'No bookings here'} body={q ? 'Try a name, phone number or booking code.' : 'Bookings from the app and walk-ins show here the moment they’re made.'} />
          }
          ListFooterComponent={
            list.hasNextPage ? (
              <Button kind="outline" label="Load more" loading={list.isFetchingNextPage} onPress={() => void list.fetchNextPage()} style={{ marginTop: 8 }} />
            ) : list.isFetchingNextPage ? (
              <ActivityIndicator />
            ) : undefined
          }
        />
      )}

      <Sheet visible={picker === 'status' || picker === 'source'} onClose={() => setPicker(null)} title={picker === 'status' ? 'Status' : 'Source'}>
        {(picker === 'status' ? STATUSES : SOURCES).map((o) => {
          const on = picker === 'status' ? o.key === status : o.key === source;
          return (
            <Pressable
              key={o.key}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => {
                if (picker === 'status') setStatus(o.key as Status);
                else setSource(o.key as Source);
                setPicker(null);
              }}
              style={{ minHeight: 50, borderRadius: 14, borderWidth: 1, borderColor: on ? c.limeLine : c.line, backgroundColor: on ? c.limeSoft : c.card, paddingHorizontal: 14, justifyContent: 'center' }}
            >
              <T weight={on ? 'semibold' : 'regular'}>{o.label}</T>
            </Pressable>
          );
        })}
      </Sheet>

      <Sheet visible={picker === 'dates'} onClose={() => setPicker(null)} title="Dates">
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Field label="From" value={draft.from} onChangeText={(t) => setDraft((d) => ({ ...d, from: t }))} placeholder="YYYY-MM-DD" hint={isDay(draft.from) ? shortDay(draft.from) : undefined} />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="To" value={draft.to} onChangeText={(t) => setDraft((d) => ({ ...d, to: t }))} placeholder="YYYY-MM-DD" hint={isDay(draft.to) ? shortDay(draft.to) : undefined} />
          </View>
        </View>
        <Button
          label="Show bookings"
          disabled={!isDay(draft.from) || !isDay(draft.to) || draft.to < draft.from}
          onPress={() => {
            setRange(draft);
            setPeriod('dates');
            setPicker(null);
          }}
        />
      </Sheet>
    </View>
  );
}

/** A dropdown-style filter pill ("Any status ▾"), like the website's selects. */
function FilterPill({ label, onPress }: { label: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: c.line, backgroundColor: c.card }}
    >
      <T size={13} weight="semibold">
        {label}
      </T>
      <ChevronDown size={14} color={c.dim} />
    </Pressable>
  );
}
