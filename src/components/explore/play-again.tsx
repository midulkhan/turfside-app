import { router } from 'expo-router';
import { memo } from 'react';
import { ScrollView, View } from 'react-native';

import { SectionTitle } from '@/components/ui/headers';
import { Photo } from '@/components/ui/photo';
import { PressableScale } from '@/components/ui/pressable-scale';
import { Text } from '@/components/ui/text';
import { usePlayAgain } from '@/features/api/queries';
import type { PlayAgainItem } from '@/features/api/types';
import { haptic } from '@/lib/haptics';
import { formatTaka } from '@/lib/money';
import { calendarDay, dhakaToday, formatClock, formatDay, weekday } from '@/lib/time';
import { colors, gutter, radius, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

const CARD_W = 304;
const MOST = 4;

/** "Today 8 PM", "Fri 5:30 PM": the real date, so a 1 AM session listed under Friday says Saturday. */
const shortTime = (t: PlayAgainItem['times'][number]) => {
  const day = calendarDay(t.day, t.start);
  return `${day === dhakaToday() ? 'Today' : weekday(day)} ${formatClock(t.start).replace(':00', '')}`;
};

/**
 * "Play there again": the last 4 turfs you've played at, each with the next free times near your usual hour.
 * A time opens the turf with that slot already picked. Hidden until you've played somewhere.
 */
export const PlayAgain = memo(function PlayAgain({ signedIn }: { signedIn: boolean }) {
  const { data } = usePlayAgain(signedIn);
  if (!signedIn || !data?.length) return null;
  return (
    <View style={styles.root}>
      <View style={styles.title}>
        <SectionTitle title="Play there again" />
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.list}
        snapToInterval={CARD_W + space[3]}
        snapToAlignment="start"
        decelerationRate="fast">
        {data.slice(0, MOST).map((item) => (
          <AgainCard key={item.venue.id} item={item} />
        ))}
      </ScrollView>
    </View>
  );
});

function AgainCard({ item: { venue, lastPlayed, times } }: { item: PlayAgainItem }) {
  const open = (time?: PlayAgainItem['times'][number]) => {
    haptic.select();
    router.push({ pathname: '/venue/[id]', params: { id: venue.id, ...(time ? { day: time.day, slot: time.id } : {}) } });
  };
  const last = `Last played ${formatDay(calendarDay(lastPlayed.day, lastPlayed.start), { year: false }).replace(/^\w+, /, '')}`;
  return (
    <View style={styles.card}>
      <PressableScale accessibilityRole="button" accessibilityLabel={`${venue.name}. ${last}. Open turf`} onPress={() => open()} scaleTo={0.985} style={styles.head}>
        <Photo source={venue.photo} style={styles.photo} recyclingKey={venue.id} />
        <View style={styles.flex}>
          <Text variant="bodyStrong">
            {venue.name}
          </Text>
          <Text variant="label" color={colors.textMuted}>
            {last}
          </Text>
        </View>
      </PressableScale>
      <View style={styles.times}>
        {times.length ? (
          times.map((t) => (
            <PressableScale
              key={t.id}
              accessibilityRole="button"
              accessibilityLabel={`Book ${venue.name}, ${shortTime(t)}, ${formatTaka(t.price)}`}
              onPress={() => open(t)}
              hitSlop={{ top: 6, bottom: 6 }}
              style={styles.time}>
              <Text variant="labelStrong" style={styles.timeText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.1}>
                {`${shortTime(t)}, ${formatTaka(t.price)}`}
              </Text>
            </PressableScale>
          ))
        ) : (
          <PressableScale accessibilityRole="button" onPress={() => open()} style={styles.time}>
            <Text variant="labelStrong" style={styles.timeText}>See all times</Text>
          </PressableScale>
        )}
      </View>
    </View>
  );
}

const styles = createStyles(() => ({
  root: { paddingTop: space[5], gap: space[3] },
  title: { paddingHorizontal: gutter },
  list: { paddingHorizontal: gutter, gap: space[3] },
  flex: { flex: 1, gap: 2 },
  card: {
    width: CARD_W,
    padding: space[3],
    gap: space[3],
    // Cards share the tallest height; the times stay on the bottom edge.
    justifyContent: 'space-between',
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  photo: { width: 44, height: 44, borderRadius: radius.md },
  // Always two equal buttons in one row; a very long time and price gets slightly smaller letters.
  times: { flexDirection: 'row', gap: space[2] },
  timeText: { fontSize: 12, lineHeight: 16 },
  time: {
    flex: 1,
    height: 32,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
}));
