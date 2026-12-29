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

const CARD_W = 312;

/** "Today 8 PM", "Fri 5:30 PM": the real date, so a 1 AM session listed under Friday says Saturday. */
const shortTime = (t: PlayAgainItem['times'][number]) => {
  const day = calendarDay(t.day, t.start);
  return `${day === dhakaToday() ? 'Today' : weekday(day)} ${formatClock(t.start).replace(':00', '')}`;
};

/**
 * "Play there again": turfs you've played at, each with the next free times near your usual hour.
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
        {data.map((item) => (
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
              style={styles.time}>
              <Text variant="labelStrong" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={styles.timeText}>
                {`${shortTime(t)}, ${formatTaka(t.price)}`}
              </Text>
            </PressableScale>
          ))
        ) : (
          <PressableScale accessibilityRole="button" onPress={() => open()} style={styles.time}>
            <Text variant="labelStrong">See all times</Text>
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
  photo: { width: 52, height: 52, borderRadius: radius.md },
  times: { flexDirection: 'row', gap: space[2] },
  timeText: { fontSize: 13 },
  time: {
    flex: 1,
    height: 44,
    paddingHorizontal: space[1],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
}));
