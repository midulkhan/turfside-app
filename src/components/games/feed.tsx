import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { Image } from 'expo-image';
import { useScrollToTop } from 'expo-router';
import { CalendarDays, ChevronDown, MapPin, X, type LucideIcon } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { RefreshControl, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { GameCard } from '@/components/games/game-card';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { OptionSheet } from '@/components/ui/option-sheet';
import { PressableScale } from '@/components/ui/pressable-scale';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { Text } from '@/components/ui/text';
import { useGamesFeed, useNow, type FeedItem } from '@/features/games/hooks';
import { openGames } from '@/features/games/open-games';
import { useSession } from '@/features/session/session';
import { DAY_FILTERS, plural, type DayFilter } from '@/lib/games';
import { haptic } from '@/lib/haptics';
import { Columns, inRows, useTurfsAcross } from '@/lib/layout';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';
import { createStyles } from '@/theme/styles';
import { colors, gutter, radius, space } from '@/theme/tokens';

/** Every day first, then the closest. */
const DAY_OPTIONS = [...DAY_FILTERS].sort((a, b) => Number(b.key === 'any') - Number(a.key === 'any')).map((d) => ({ value: d.key, label: d.label }));
const NO_ANCHOR = { disabled: true };
type Row = { type: 'cards'; key: string; items: FeedItem[] } | { type: 'promo'; key: string };

/**
 * Join as a player (`players`): booked games with open spots. Find an opponent (`opponent`): booked
 * games that want a team and requests without a booking, together. Soonest first. Open to guests.
 */
export function GamesFeed({
  kind,
  day,
  onDay,
  nearby,
  onNearby,
  bottom,
  onScroll,
}: {
  kind: 'players' | 'opponent';
  day: DayFilter;
  onDay: (d: DayFilter) => void;
  nearby: boolean;
  onNearby: (on: boolean) => void;
  bottom: number;
  onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
}) {
  const players = kind === 'players';
  const { place, placeSet } = useSession();
  const now = useNow();
  const near = nearby && placeSet ? { lat: place.lat, lng: place.lng } : null;
  const { items, error, refetch } = useGamesFeed(kind, day, near, now);
  const pull = usePullToRefresh(refetch);
  const across = useTurfsAcross();
  const list = useRef<FlashListRef<Row>>(null);
  useScrollToTop(list as never); // tap the active tab again → back to top

  const rows = useMemo<Row[]>(() => {
    if (!items) return [];
    const cards = (l: FeedItem[]): Row[] => inRows(l, across).map((r) => ({ type: 'cards', key: r[0].id, items: r }));
    const first = across === 1 ? 3 : 4;
    return [...cards(items.slice(0, first)), { type: 'promo', key: 'promo' }, ...cards(items.slice(first))];
  }, [items, across]);

  const n = items?.length ?? 0;
  const when = day === 'today' ? ' today' : day === 'tomorrow' ? ' tomorrow' : day === 'weekend' ? ' this weekend' : '';
  const host = () => openGames('host', players ? 'booked' : 'open');

  return (
    <FlashList
      ref={list}
      data={rows}
      keyExtractor={(r) => r.key}
      getItemType={(r) => r.type}
      maintainVisibleContentPosition={NO_ANCHOR}
      onScroll={onScroll}
      scrollEventThrottle={16}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: bottom }}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.ink} />}
      ListHeaderComponent={
        <View style={styles.head}>
          <View style={styles.title}>
            <Text variant="h2" accessibilityRole="header">
              {players ? 'Teams that need players' : 'Teams that want a challenge'}
            </Text>
            <Text variant="label" color={colors.textMuted}>
              {players
                ? 'Ask to join and pay your share at the turf.' : 'Pick a team and send a challenge.'}
            </Text>
          </View>
          {/* One quiet row: which day, how near, and how many that leaves. */}
          <View style={styles.filters}>
            <DayFilterButton value={day} onChange={onDay} />
            {placeSet ? (
              <FilterButton
                icon={MapPin}
                label="Nearby"
                on={nearby}
                toggle
                onPress={() => {
                  haptic.select();
                  onNearby(!nearby);
                }}
              />
            ) : null}
            {n > 0 ? (
              <Text variant="label" color={colors.textMuted} style={styles.count} accessibilityLiveRegion="polite">
                {players ? plural(n, 'game') : plural(n, 'team')}
              </Text>
            ) : null}
          </View>
          {error ? (
            <ErrorState message={`Couldn’t load games. ${error.message}`} onRetry={() => void refetch()} />
          ) : !items ? (
            <View style={styles.skeletons} accessibilityLabel="Loading games">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} height={330} r={radius.lg} />
              ))}
            </View>
          ) : n === 0 ? (
            <Card style={styles.empty}>
              <Text variant="h3" align="center">
                {players ? `No games need players${when}` : `No teams want a challenge${when}`}
              </Text>
              <Text variant="body" color={colors.textMuted} align="center">
                {near
                  ? 'Nothing within 10 km of you. Turn off Nearby, or host your own game.'
                  : day === 'any'
                    ? 'Check back soon, or host your own game.'
                    : 'Try another day, or host your own game.'}
              </Text>
              <View style={styles.emptyRow}>
                {near ? (
                  <Button small variant="outline" label="Show all areas" onPress={() => onNearby(false)} />
                ) : day !== 'any' ? (
                  <Button small variant="outline" label="Any day" onPress={() => onDay('any')} />
                ) : null}
                <Button small label="Host a game" onPress={host} />
              </View>
            </Card>
          ) : null}
        </View>
      }
      renderItem={({ item }) => (
        <View style={styles.item}>
          {item.type === 'promo' ? <Promo players={players} onPress={host} /> : <Columns items={item.items} across={across} gap={space[4]} render={(x) => <GameCard x={x} />} />}
        </View>
      )}
    />
  );
}

/** White pill; a dark outline when it narrows the list. The tabs above stay the only solid control. */
function FilterButton({ icon: Icon, label, hint, on, toggle, onPress }: { icon: LucideIcon; label: string; hint?: string; on: boolean; toggle?: boolean; onPress: () => void }) {
  return (
    <PressableScale
      accessibilityRole={toggle ? 'switch' : 'button'}
      accessibilityState={toggle ? { checked: on } : undefined}
      accessibilityLabel={hint ?? label}
      hitSlop={4}
      onPress={onPress}
      style={[styles.filter, on && styles.filterOn]}>
      <Icon size={16} color={on ? colors.text : colors.textMuted} strokeWidth={2.1} />
      <Text variant="labelStrong" maxFontSizeMultiplier={1.2}>
        {label}
      </Text>
      {toggle ? on ? <X size={15} color={colors.textMuted} strokeWidth={2.2} /> : null : <ChevronDown size={16} color={colors.textMuted} strokeWidth={2.2} />}
    </PressableScale>
  );
}

function DayFilterButton({ value, onChange }: { value: DayFilter; onChange: (d: DayFilter) => void }) {
  const [open, setOpen] = useState(false);
  const label = DAY_FILTERS.find((d) => d.key === value)?.label ?? '';
  return (
    <>
      <FilterButton icon={CalendarDays} label={label} hint={`Day: ${label}. Change`} on={value !== 'any'} onPress={() => setOpen(true)} />
      <OptionSheet visible={open} title="When do you want to play?" options={DAY_OPTIONS} value={value} onSelect={onChange} onClose={() => setOpen(false)} />
    </>
  );
}

function Promo({ players, onPress }: { players: boolean; onPress: () => void }) {
  return (
    <View style={styles.promo}>
      <Image source={require('@/assets/photos/sports-night.webp')} style={styles.promoImg} contentFit="cover" contentPosition="right center" transition={0} />
      <View style={styles.promoShade} />
      <Text variant="h2" color={colors.textOnDark}>
        {players ? 'Booked a slot but short of players?' : 'Want a match this week?'}
      </Text>
      <Text variant="body" color={colors.textOnDark} style={styles.promoBody}>
        {players
          ? 'Post it as a game. Players near you ask to join, and you choose who plays.'
          : 'Open a challenge request with a turf, a day and a time range. You don’t need a booking first.'}
      </Text>
      <Button small label={players ? 'Host a game' : 'Open a request'} onPress={onPress} style={styles.promoBtn} />
    </View>
  );
}

const styles = createStyles(() => ({
  flex: { flex: 1, minWidth: 0 },
  head: { paddingHorizontal: gutter, paddingTop: space[5], gap: space[4], paddingBottom: space[4] },
  title: { gap: space[1] },
  filters: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] },
  filter: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space[3],
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  filterOn: { borderColor: colors.text },
  count: { marginLeft: 'auto' },
  skeletons: { gap: space[4] },
  empty: { alignItems: 'center', gap: space[2], paddingVertical: space[6] },
  emptyRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space[2], marginTop: space[2] },
  item: { paddingHorizontal: gutter, paddingBottom: space[4] },
  promo: { borderRadius: radius.xl, overflow: 'hidden', backgroundColor: colors.inverse, padding: space[5], gap: space[2] },
  promoImg: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  promoShade: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(14,18,19,0.72)' },
  promoBody: { maxWidth: 420, opacity: 0.9 },
  promoBtn: { alignSelf: 'flex-start', marginTop: space[2] },
}));
