import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { router, useScrollToTop } from 'expo-router';
import { Bell, ChevronDown, MapPin, Route, Search } from 'lucide-react-native';
import { useCallback, useMemo, useState, useRef } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';

import { BannerSlider } from '@/components/explore/banner-slider';
import { PlayAgain } from '@/components/explore/play-again';
import { Chip } from '@/components/ui/chip';
import { useTabBarSpace } from '@/components/navigation/tab-bar';
import { SectionTitle } from '@/components/ui/headers';
import { StickyHeader, useScrolled } from '@/components/ui/sticky-header';
import { IconButton } from '@/components/ui/icon-button';
import { END_THRESHOLD, ListLoader } from '@/components/ui/list-loader';
import { PressableScale } from '@/components/ui/pressable-scale';
import { DistanceWheel } from '@/components/ui/distance-wheel';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Text } from '@/components/ui/text';
import { VenueCard } from '@/components/venue/venue-card';
import { VenueCardSkeleton } from '@/components/venue/venue-card-skeleton';
import { useExploreFeed, useHasUnread } from '@/features/api/queries';
import { useLiveExplore } from '@/features/api/realtime';
import type { Sport, VenueSummary } from '@/features/api/types';
import { useAuthGate } from '@/features/session/auth-gate';
import { useSession } from '@/features/session/session';
import { Columns, inRows, useTurfsAcross } from '@/lib/layout';
import { dhakaToday } from '@/lib/time';
import { suggestedCopy } from '@/lib/suggested';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';
import { colors, gutter, radius, size, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

// FlashList v2 keeps an anchor item in view by default, which makes the page jump when data changes.
const NO_ANCHOR = { disabled: true };
const HEADER_BTN = 44;
const SEARCH_H = 52;

const SPORTS: { key: Sport | 'any'; label: string }[] = [
  { key: 'any', label: 'All sports' },
  { key: 'football', label: '⚽ Football' },
  { key: 'cricket', label: '🏏 Cricket' },
  { key: 'badminton', label: '🏸 Badminton' },
];

type Row = { type: 'header'; key: string; title: string; hint?: string; body?: string; change?: boolean } | { type: 'venue'; key: string; venues: VenueSummary[] };

export default function Explore() {
  const listRef = useRef<FlashListRef<Row>>(null);
  useScrollToTop(listRef as never); // tap the active tab again → back to top
  const bottom = useTabBarSpace();
  const { place, placeSet, radiusKm, setRadiusKm, user } = useSession(); // distance is remembered (tabs, restarts)
  const unread = useHasUnread(!!user);
  const { requireAuth } = useAuthGate();
  const day = dhakaToday(); // Explore shows today's availability; the turf page picks other days
  const [sheet, setSheet] = useState<null | 'distance'>(null);
  const across = useTurfsAcross();
  const [sport, setSport] = useState<Sport | 'any'>('any');
  const scrolled = useScrolled();
  useLiveExplore(day);

  const params = useMemo(
    () => ({ lat: place.lat, lng: place.lng, day, format: 'any' as const, sport, radiusKm, located: placeSet }),
    [place.lat, place.lng, day, sport, radiusKm, placeSet],
  );
  const { data: fetched, isPending, isPlaceholderData, isError, error, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } = useExploreFeed(params);
  // New distance / place: show skeletons at once instead of the old list, then the new results.
  const loading = isPending || isPlaceholderData;
  const data = loading ? undefined : fetched;
  const pull = usePullToRefresh(refetch);

  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    // The server filters by sport; this also keeps an older server (which ignores `sport`) honest.
    const fits = (v: VenueSummary) => sport === 'any' || (v.sports ?? ['football']).includes(sport);
    const near = data.near.filter(fits);
    const further = data.further.filter(fits);
    const out: Row[] = [];
    if (near.length) {
      out.push({ type: 'header', key: 'h-near', title: placeSet ? 'Recommended nearby' : 'Popular turfs', hint: placeSet ? `Within ${radiusKm} km` : undefined });
      inRows(near, across).forEach((r) => out.push({ type: 'venue', key: r[0].id, venues: r }));
    }
    if (further.length) {
      // Further turfs simply continue the list; a heading only when nothing is near.
      if (!near.length) out.push({ type: 'header', key: 'h-far', title: 'Closest to you', hint: `Within ${radiusKm} km` });
      inRows(further, across).forEach((r) => out.push({ type: 'venue', key: r[0].id, venues: r }));
    }
    // Few or no matches: the closest suitable turfs follow, so there is always something to book.
    data.suggested?.forEach((g, i) => {
      const empty = !near.length && !further.length;
      const copy = suggestedCopy(g.kind, { sport, km: placeSet ? radiusKm : undefined, area: placeSet ? place.name : null, empty: empty && i === 0 });
      out.push({ type: 'header', key: `h-${g.kind}`, title: copy.title, body: copy.body, change: empty && i === 0 && placeSet });
      inRows(g.items, across).forEach((r) => out.push({ type: 'venue', key: `s-${r[0].id}`, venues: r }));
    });
    return out;
  }, [data, radiusKm, sport, across, placeSet, place.name]);

  const renderItem = useCallback(({ item }: { item: Row }) => {
    if (item.type === 'header')
      return (
        <View style={styles.section}>
          <SectionTitle
            title={item.title}
            right={
              item.hint ? (
                <Text variant="caption" color={colors.textMuted}>
                  {item.hint}
                </Text>
              ) : item.change ? (
                <Pressable accessibilityRole="button" onPress={() => setSheet('distance')} hitSlop={14}>
                  <Text variant="labelStrong" color={colors.limeText}>
                    Change distance
                  </Text>
                </Pressable>
              ) : undefined
            }
          />
          {item.body ? (
            <Text variant="label" color={colors.textMuted}>
              {item.body}
            </Text>
          ) : null}
        </View>
      );
    return (
      <View style={styles.card}>
        <Columns items={item.venues} across={across} gap={space[4]} render={(v) => <VenueCard venue={v} />} />
      </View>
    );
  }, [across]);

  const header = (
    <View>
      <View style={styles.banners}>
        <BannerSlider />
      </View>

      <View style={styles.searchRow}>
        <PressableScale
          accessibilityRole="search"
          accessibilityLabel="Search turfs or areas"
          onPress={() => router.push('/search')}
          style={styles.search}
          scaleTo={0.99}>
          <Search size={size.icon} color={colors.ink} strokeWidth={2} />
          <Text variant="body" color={colors.textSubtle}>
            Search turfs or areas
          </Text>
        </PressableScale>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={placeSet ? `Distance, within ${radiusKm} km. Change` : 'Set your location to search by distance'}
          onPress={() => (placeSet ? setSheet('distance') : router.push('/locations'))}
          style={styles.distance}>
          <Route size={placeSet ? 18 : 22} color="#FFFFFF" strokeWidth={2.2} />
          {placeSet ? (
            <Text variant="caption" color="#FFFFFF" style={styles.distanceText} maxFontSizeMultiplier={1.1}>
              {`${radiusKm} km`}
            </Text>
          ) : null}
        </PressableScale>
      </View>

      <PlayAgain signedIn={!!user} />

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.sports}
        accessibilityLabel="Filter by sport">
        {SPORTS.map((s) => (
          <Chip key={s.key} label={s.label} small active={sport === s.key} onPress={() => setSport(s.key)} />
        ))}
      </ScrollView>
    </View>
  );


  return (
    <View style={styles.root}>
      <StickyHeader progress={scrolled.progress} style={styles.sticky}>
        <View style={styles.topBar}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={placeSet ? `Playing near ${place.name}. Change location` : 'Set your location'}
            onPress={() => router.push('/locations')}
            scaleTo={0.98}
            style={styles.place}>
            <View style={styles.placeIcon}>
              <MapPin size={20} color={colors.ink} strokeWidth={2} />
            </View>
            <View style={styles.placeText}>
              <Text variant="caption" color={colors.textMuted}>
                {placeSet ? 'Playing near' : 'See turfs near you'}
              </Text>
              <View style={styles.placeRow}>
                <Text variant="bodyStrong" style={styles.placeName}>
                  {!placeSet ? 'Set your location' : place.label ? `${place.label} · ${place.name}` : [place.name, place.city].filter(Boolean).join(', ')}
                </Text>
                <View style={styles.noShrink}>
                  <ChevronDown size={16} color={colors.textMuted} strokeWidth={2.4} />
                </View>
              </View>
            </View>
          </PressableScale>
          <View style={styles.actions}>
            <IconButton
              icon={Bell}
              label="Notifications"
              badge={unread}
              size={HEADER_BTN}
              onPress={() => requireAuth('Sign in to see your notifications', () => router.push('/notifications'))}
            />
          </View>
        </View>
      </StickyHeader>
      <FlashList
        onScroll={scrolled.onScroll}
        scrollEventThrottle={16}
        maintainVisibleContentPosition={NO_ANCHOR}
        getItemType={(r) => r.type}
        ref={listRef}
        data={rows}
        keyExtractor={(r) => r.key}
        renderItem={renderItem}
        ListHeaderComponent={header}
        ListFooterComponent={rows.length ? <ListLoader loading={isFetchingNextPage} /> : null}
        onEndReached={() => hasNextPage && !isFetchingNextPage && fetchNextPage()}
        onEndReachedThreshold={END_THRESHOLD}
        contentContainerStyle={{ paddingBottom: bottom }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.ink} />}
        ListEmptyComponent={
          loading ? (
            <View style={styles.skeletons}>
              <VenueCardSkeleton />
              <VenueCardSkeleton />
            </View>
          ) : isError ? (
            <ErrorState message={error.message} onRetry={refetch} />
          ) : (
            <EmptyState
              icon={MapPin}
              title={sport === 'any' ? `Nothing within ${radiusKm} km` : `No ${sport} turfs within ${radiusKm} km`}
              body={sport === 'any' ? 'Widen the distance or try another location.' : 'Widen the distance, try another location or pick another sport.'}
              action="Change distance"
              onAction={() => setSheet('distance')}
            />
          )
        }
      />

      <DistanceWheel visible={sheet === 'distance'} value={radiusKm} onApply={setRadiusKm} onClose={() => setSheet(null)} />
    </View>
  );
}

const styles = createStyles(() => ({
  root: { flex: 1 },
  sticky: { paddingBottom: space[2] },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: space[2], paddingHorizontal: gutter, paddingTop: space[2] },
  place: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: HEADER_BTN },
  placeIcon: {
    width: HEADER_BTN,
    height: HEADER_BTN,
    borderRadius: HEADER_BTN / 2,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noShrink: { flexShrink: 0 },
  placeText: { flex: 1, minWidth: 0 },
  placeName: { flexShrink: 1 },
  actions: { flexDirection: 'row', gap: space[2] },
  placeRow: { flexDirection: 'row', alignItems: 'center', gap: 3, maxWidth: '100%' },
  banners: { paddingTop: space[3], paddingBottom: space[4] },
  searchRow: { flexDirection: 'row', gap: space[2], paddingHorizontal: gutter },
  distance: {
    width: SEARCH_H,
    height: SEARCH_H,
    borderRadius: SEARCH_H / 2,
    backgroundColor: colors.night,
    borderWidth: 1,
    borderColor: colors.borderOnDark, // keeps its edge on the dark page
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  distanceText: { fontSize: 10, lineHeight: 12, fontFamily: 'Geist_600SemiBold' },
  sports: { flexDirection: 'row', gap: space[2], paddingHorizontal: gutter, paddingTop: space[4] },
  search: {
    flex: 1,
    height: SEARCH_H,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingHorizontal: space[5],
  },
  flex: { flex: 1, gap: 2 },
  section: { paddingHorizontal: gutter, paddingTop: space[6], paddingBottom: space[3], gap: 2 },
  card: { paddingHorizontal: gutter, paddingBottom: space[4] },
  skeletons: { paddingHorizontal: gutter, paddingTop: space[7], gap: space[4] },
}));
