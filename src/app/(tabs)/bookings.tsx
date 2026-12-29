import { ArrowRight, CalendarDays, Clock3, QrCode, RotateCcw, UsersRound } from 'lucide-react-native';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useQueryClient } from '@tanstack/react-query';
import { router, useScrollToTop } from 'expo-router';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';

import { GuestTab } from '@/components/navigation/guest-tab';
import { openGames } from '@/features/games/open-games';
import { useSession } from '@/features/session/session';
import { useTabBarSpace } from '@/components/navigation/tab-bar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { Segmented } from '@/components/ui/segmented';
import { END_THRESHOLD, ListLoader } from '@/components/ui/list-loader';
import { Overline } from '@/components/ui/headers';
import { StickyHeader, useScrolled } from '@/components/ui/sticky-header';
import { Photo } from '@/components/ui/photo';
import { PressableScale } from '@/components/ui/pressable-scale';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Text } from '@/components/ui/text';
import * as api from '@/features/api/client';
import { qk, useBookingPages, useJoinedMatches } from '@/features/api/queries';
import type { Booking, Match } from '@/features/api/types';
import { formatTaka } from '@/lib/money';
import { ticketTimes, timesText } from '@/lib/ticket-times';
import { dhakaInstant, dhakaToday, formatDay, formatRange, onCalendar } from '@/lib/time';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';
import { colors, gutter, radius, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

// FlashList v2 keeps an anchor item in view by default, which makes the page jump when data changes.
const NO_ANCHOR = { disabled: true };

type Filter = 'all' | 'open' | 'closed';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'closed', label: 'Closed' },
];

/**
 * Open = a game still ahead of you or being played: its last time hasn't ended (a game that ended
 * this morning is closed; a 1:00 AM game after midnight is still open). Everything else is closed.
 */
const isOpen = (b: Booking) => {
  if (b.status !== 'confirmed' && b.status !== 'checked_in') return false;
  const last = ticketTimes(b).at(-1)!;
  return dhakaInstant(last.day, last.end) > Date.now();
};
/** A squad you joined: open until its game ends. */
const squadOpen = (m: Match) => m.status !== 'cancelled' && dhakaInstant(m.day, m.end) > Date.now();

const OPEN = () => ({ label: 'Open', bg: colors.limeSoft, fg: colors.limeText });
const CLOSED = () => ({ label: 'Closed', bg: colors.surfaceMuted, fg: colors.textMuted });
const CANCELLED = () => ({ label: 'Cancelled', bg: colors.dangerSoft, fg: colors.danger });

/**
 * One card layout for bookings and squads, built so nothing is ever cut off:
 *   photo · turf name (wraps to as many lines as it needs)
 *           date, then every time on its own line
 *   ───────────────────────────────────────────
 *   status · amount                     action
 */
function ListCard({
  photo,
  photoKey,
  title,
  lines,
  status,
  amount,
  action,
  onPress,
  label,
}: {
  photo: Booking['venue']['photo'];
  photoKey: string;
  title: string;
  lines: { icon: typeof CalendarDays; text: string }[];
  status: { label: string; bg: string; fg: string };
  amount: string;
  action: { icon: typeof QrCode; label: string; onPress?: () => void; a11y?: string };
  onPress: () => void;
  label: string;
}) {
  const Act = action.icon;
  const actionBody = (
    <>
      <Act size={15} color={colors.ink} strokeWidth={2} />
      <Text variant="labelStrong">{action.label}</Text>
    </>
  );
  return (
    <PressableScale scaleTo={0.985} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}>
      <Card style={styles.card}>
        <View style={styles.cardTop}>
          <Photo source={photo} style={styles.thumb} recyclingKey={photoKey} />
          <View style={styles.cardBody}>
            <Text variant="title">{title}</Text>
            {lines.map((l, i) => {
              const Icon = l.icon;
              return (
                <View key={i} style={styles.line}>
                  <Icon size={15} color={colors.textMuted} strokeWidth={1.8} style={styles.lineIcon} />
                  <Text variant="label" color={colors.textMuted} style={styles.shrink}>
                    {l.text}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
        <View style={styles.cardFoot}>
          <View style={[styles.pill, { backgroundColor: status.bg }]}>
            <Text variant="caption" color={status.fg}>
              {status.label}
            </Text>
          </View>
          <Text variant="labelStrong" style={styles.amount}>
            {amount}
          </Text>
          {action.onPress ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={action.a11y ?? action.label}
              onPress={action.onPress}
              hitSlop={8}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
              {actionBody}
            </Pressable>
          ) : (
            <View style={styles.action}>{actionBody}</View>
          )}
        </View>
      </Card>
    </PressableScale>
  );
}

/** Date, then each time on its own line; a ticket over several days gets a line per day. */
function whenLines(times: { day: string; start: number; end: number }[]) {
  const days = [...new Set(times.map((t) => t.day))];
  if (days.length === 1)
    return [
      { icon: CalendarDays, text: formatDay(days[0] as Booking['day'], { year: false }) },
      { icon: Clock3, text: times.map((t) => formatRange(t.start, t.end)).join('\n') },
    ];
  return days.map((d) => ({
    icon: CalendarDays,
    text: `${formatDay(d as Booking['day'], { year: false })} · ${times
      .filter((t) => t.day === d)
      .map((t) => formatRange(t.start, t.end))
      .join(', ')}`,
  }));
}

const BookingRow = memo(function BookingRow({ b }: { b: Booking; today: string }) {
  const live = isOpen(b);
  // Cancelled (by you or the turf) stays in the list, marked, instead of vanishing.
  const cancelled = b.status === 'cancelled';
  const times = ticketTimes(b);
  return (
    <ListCard
      photo={b.venue.photo}
      photoKey={b.id}
      title={b.venue.name}
      lines={whenLines(times)}
      status={cancelled ? CANCELLED() : live ? OPEN() : CLOSED()}
      amount={formatTaka(b.totalPaid ?? b.amountPaid)}
      onPress={() => router.push({ pathname: '/booking/[id]', params: { id: b.id } })}
      label={`${b.venue.name}, ${timesText(times)}, ${cancelled ? 'cancelled' : live ? 'open' : 'closed'}`}
      // "Book again" goes to the turf itself, not this booking.
      action={
        live
          ? { icon: QrCode, label: 'View ticket' }
          : {
              icon: RotateCcw,
              label: 'Book again',
              a11y: `Book ${b.venue.name} again`,
              onPress: () => router.push({ pathname: '/venue/[id]', params: { id: b.venue.id } }),
            }
      }
    />
  );
});

/** A squad you joined (someone else's booking). Opens the match. */
function SquadRow({ m }: { m: Match; today: string }) {
  const live = squadOpen(m);
  const spots = m.mySpots ?? 1;
  const kind = m.status === 'cancelled' ? 'Cancelled' : live ? (m.type === 'opponent' ? 'Team vs Team' : 'You’re in') : 'Played';
  return (
    <ListCard
      photo={m.venue.photo}
      photoKey={`sq:${m.id}`}
      title={m.venue.name}
      lines={[
        ...whenLines([{ day: m.day, start: m.start, end: m.end }]),
        { icon: UsersRound, text: `${m.title} · ${m.type === 'opponent' ? 'your team' : spots === 1 ? '1 spot' : `${spots} spots`}` },
      ]}
      status={
        m.status === 'cancelled'
          ? CANCELLED()
          : { label: kind, bg: live ? colors.limeSoft : colors.surfaceMuted, fg: live ? colors.limeText : colors.textMuted }
      }
      amount={formatTaka(m.type === 'opponent' ? m.share : m.share * spots)}
      onPress={() => router.push({ pathname: '/game/[id]', params: { id: m.id } })}
      label={`Game ${m.title} at ${m.venue.name}, ${formatDay(m.day)}`}
      action={{ icon: ArrowRight, label: 'Open' }}
    />
  );
}

/** Guests see a sign-in prompt; members see their bookings. */
export default function BookingsTab() {
  const { user } = useSession();
  if (!user)
    return (
      <GuestTab
        title="Bookings"
        icon={CalendarDays}
        heading="Your bookings live here"
        body="Sign in to see your tickets, upcoming games and the games you’ve joined."
        why="Sign in to see your bookings"
      />
    );
  return <Bookings />;
}

function Bookings() {
  const listRef = useRef<FlashListRef<Booking | Match>>(null);
  useScrollToTop(listRef as never); // tap the active tab again → back to top
  const scrolled = useScrolled();
  const bottom = useTabBarSpace();
  const [filter, setFilter] = useState<Filter>('open'); // upcoming first
  // Your own bookings and the squads you paid into live in separate tabs.
  const [tab, setTab] = useState<'bookings' | 'squads'>('bookings');
  // 10 at a time, filtered on the server; the first page also says which game is next.
  const { data, isPending, isError, error, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } = useBookingPages(filter);
  const joined = useJoinedMatches();
  const pull = usePullToRefresh(() => Promise.all([refetch(), joined.refetch()]));
  const today = dhakaToday();
  // Squads you paid into, split like bookings: still ahead (All/Open) or done (All/Closed).
  const squads = useMemo(() => {
    const all = joined.data ?? [];
    const ahead = all.filter(squadOpen).sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start);
    const done = all.filter((m) => !squadOpen(m));
    return filter === 'open' ? ahead : filter === 'closed' ? done : [...ahead, ...done];
  }, [joined.data, filter]);
  const qc = useQueryClient();
  // Warm the other two filters so switching is instant.
  useEffect(() => {
    (['all', 'open', 'closed'] as const).forEach((f) => {
      if (f !== filter)
        void qc.prefetchInfiniteQuery({
          queryKey: qk.bookingPages(f),
          initialPageParam: 0,
          queryFn: ({ signal }) => api.getBookingPage(f, 0, signal),
          staleTime: 30_000,
        });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { next, list } = useMemo(() => {
    const nextB = data?.pages[0]?.next ?? undefined;
    const items = data?.pages.flatMap((p) => p.items) ?? [];
    return { next: nextB, list: items.filter((b) => b.id !== nextB?.id || filter === 'closed') };
  }, [data, filter]);

  const showNext = tab === 'bookings' && !!next && (filter === 'all' || filter === 'open');
  const header = (
    <View style={[styles.header, { paddingTop: space[4] }]}>
      {showNext && next ? (
        <PressableScale scaleTo={0.985} onPress={() => router.push({ pathname: '/booking/[id]', params: { id: next.id } })}>
          <Card tone="dark" padded={false} style={styles.next}>
            <Photo source={next.venue.photo} style={styles.nextPhoto} />
            <View style={styles.nextBody}>
              <Overline color={colors.lime}>Next game</Overline>
              <Text variant="h2" color={colors.textOnDark}>
                {next.venue.name}
              </Text>
              <View style={styles.meta}>
                <View style={styles.metaItem}>
                  <CalendarDays size={16} color={colors.textOnDarkMuted} />
                  <Text variant="label" color={colors.textOnDark}>
                    {formatDay(onCalendar(next).day, { year: false })}
                  </Text>
                </View>
                <View style={styles.metaItem}>
                  <Clock3 size={16} color={colors.textOnDarkMuted} />
                  <Text variant="label" color={colors.textOnDark}>
                    {formatRange(onCalendar(next).start, onCalendar(next).end)}
                  </Text>
                </View>
              </View>
              <Button
                label="View ticket"
                icon={QrCode}
                small
                onPress={() => router.push({ pathname: '/booking/[id]', params: { id: next.id } })}
                style={styles.nextBtn}
              />
            </View>
          </Card>
        </PressableScale>
      ) : null}
      {tab === 'bookings' && list.length && showNext ? <Overline>{filter === 'open' ? 'Coming up' : 'All bookings'}</Overline> : null}
    </View>
  );

  const rows: (Booking | Match)[] = tab === 'bookings' ? list : squads;
  const loading = tab === 'bookings' ? isPending : joined.isPending;
  const failed = tab === 'bookings' ? isError : joined.isError;

  return (
    <View style={styles.root}>
      <StickyHeader progress={scrolled.progress}>
        <View style={styles.sticky}>
          <Text variant="pageTitle">My bookings</Text>
          <Segmented
            large
            accessibilityLabel="Show"
            value={tab}
            onChange={(t) => {
              setTab(t);
              listRef.current?.scrollToOffset({ offset: 0, animated: false });
            }}
            options={[
              { value: 'bookings', label: 'Bookings' },
              { value: 'squads', label: joined.data?.length ? `Games joined · ${joined.data.length}` : 'Games joined' },
            ]}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
            {FILTERS.map((f) => (
              <Chip key={f.key} label={f.label} active={filter === f.key} tone="dark" small onPress={() => setFilter(f.key)} />
            ))}
          </ScrollView>
        </View>
      </StickyHeader>
      <FlashList
        onScroll={scrolled.onScroll}
        scrollEventThrottle={16}
        maintainVisibleContentPosition={NO_ANCHOR}
        ref={listRef}
        data={rows}
        keyExtractor={(r) => `${tab}:${r.id}`}
        getItemType={() => tab}
        renderItem={({ item }) => (
          <View style={styles.item}>
            {tab === 'bookings' ? <BookingRow b={item as Booking} today={today} /> : <SquadRow m={item as Match} today={today} />}
          </View>
        )}
        ListHeaderComponent={header}
        ListFooterComponent={
          tab === 'bookings' ? (
            list.length ? (
              <ListLoader loading={isFetchingNextPage} />
            ) : null
          ) : squads.length ? (
            // Requests, hosted games and challenges are all in My games.
            <View style={styles.item}>
              <Button small variant="outline" label="See all in My games" onPress={() => openGames('mine')} />
            </View>
          ) : null
        }
        onEndReached={() => tab === 'bookings' && hasNextPage && !isFetchingNextPage && fetchNextPage()}
        onEndReachedThreshold={END_THRESHOLD}
        contentContainerStyle={{ paddingBottom: bottom }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.ink} />}
        ListEmptyComponent={
          loading ? (
            <View style={styles.item}>
              {tab === 'bookings' ? <Skeleton height={190} r={radius.lg} /> : null}
              <View style={{ height: space[3] }} />
              <Skeleton height={96} r={radius.lg} />
            </View>
          ) : failed ? (
            <ErrorState
              message={(tab === 'bookings' ? error?.message : joined.error?.message) ?? 'Something went wrong.'}
              onRetry={tab === 'bookings' ? refetch : joined.refetch}
            />
          ) : showNext ? null : tab === 'bookings' ? (
            <EmptyState
              icon={CalendarDays}
              title={filter === 'closed' ? 'No past bookings' : filter === 'open' ? 'No upcoming bookings' : 'Nothing here yet'}
              body="Your games will show up here once you book a slot."
              action="Find a turf"
              onAction={() => router.navigate('/explore')}
            />
          ) : (
            <EmptyState
              icon={UsersRound}
              title={filter === 'closed' ? 'No past games' : 'No games yet'}
              body="Games you join show up here once the host accepts you, with your entry pass."
              action="Find a game"
              onAction={() => openGames('players')}
            />
          )
        }
      />
    </View>
  );
}

const styles = createStyles(() => ({
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  shrink: { flexShrink: 1, minWidth: 0 },
  header: { paddingHorizontal: gutter, gap: space[4], paddingBottom: space[3] },
  filters: { gap: space[2] },
  sticky: { paddingHorizontal: gutter, paddingTop: space[4], paddingBottom: space[3], gap: space[3] },
  next: { overflow: 'hidden' },
  nextPhoto: { height: 120, margin: 6, borderRadius: radius.md },
  nextBody: { padding: space[4], paddingTop: space[2], gap: space[2] },
  meta: { flexDirection: 'row', gap: space[4] },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  nextBtn: { alignSelf: 'flex-start', marginTop: space[2] },
  item: { paddingHorizontal: gutter, paddingBottom: space[3] },
  card: { padding: space[3], gap: space[3] },
  cardTop: { flexDirection: 'row', gap: space[3], alignItems: 'flex-start' },
  thumb: { width: 72, height: 72, borderRadius: radius.md },
  cardBody: { flex: 1, minWidth: 0, gap: 6 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  lineIcon: { marginTop: 2 },
  cardFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingTop: space[3],
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  amount: { flex: 1, minWidth: 0 },
  pill: { borderRadius: radius.pill, paddingHorizontal: space[2], paddingVertical: 3 },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: space[3],
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  pressed: { opacity: 0.6 },
}));
