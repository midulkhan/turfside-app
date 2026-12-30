import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ArrowUpRight, Heart, Star } from 'lucide-react-native';
import { memo, useEffect } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { SportIcon } from '@/components/icons/sport-icon';
import { Card, Divider } from '@/components/ui/card';
import { Photo } from '@/components/ui/photo';
import { PressableScale } from '@/components/ui/pressable-scale';
import { Text } from '@/components/ui/text';
import { prefetchVenue, useToggleSaved } from '@/features/api/queries';
import { useIsSaved } from '@/features/api/saved-store';
import type { VenueSummary } from '@/features/api/types';
import { useAuthGate } from '@/features/session/auth-gate';
import { haptic } from '@/lib/haptics';
import { formatDistance } from '@/lib/geo';
import { formatTaka, priceUnit, startingPriceOf } from '@/lib/money';
import { SPORT_LABEL, sportsOf } from '@/lib/sports';
import { colors, font, radius, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

/** Founder-approved venue card. Memoised: list re-renders skip unchanged cards. */
export const VenueCard = memo(function VenueCard({ venue }: { venue: VenueSummary }) {
  const qc = useQueryClient();
  const toggle = useToggleSaved();
  const { requireAuth } = useAuthGate();
  const saved = useIsSaved(venue.id, venue.isSaved);
  const from = startingPriceOf(venue);
  const open = () => router.push({ pathname: '/venue/[id]', params: { id: venue.id } });

  return (
    <View>
      <PressableScale
        scaleTo={0.985}
        onPressIn={() => prefetchVenue(qc, venue)}
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={`${venue.name}, ${venue.area}, ${sportsOf(venue)
          .map((s) => SPORT_LABEL[s])
          .join(', ')}, from ${formatTaka(from.amount)} per ${priceUnit(from, 'long')}`}>
        <Card padded={false} elevated style={styles.card}>
          <View>
            <Photo source={venue.photo} style={styles.photo} recyclingKey={venue.id} />
            {venue.reviewCount > 0 ? (
              <View style={styles.rating}>
                <Star size={16} color="#F5B301" fill="#F5B301" />
                <Text variant="labelStrong">{venue.rating.toFixed(1)}</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.body}>
            <View style={styles.titleRow}>
              <View style={styles.flex}>
                <Text variant="bodyStrong" style={styles.name}>
                  {venue.name}
                </Text>
                <Text variant="body" color={colors.textMuted} style={styles.meta}>
                  {venue.area}
                  {venue.distanceKm != null ? ` · ${formatDistance(venue.distanceKm)} away` : ''}
                </Text>
              </View>
              <View style={styles.price}>
                <Text variant="bodyStrong">
                  {formatTaka(from.amount)}
                  <Text variant="caption" color={colors.textMuted}>
                    {' '}/{priceUnit(from)}
                  </Text>
                </Text>
              </View>
            </View>
            {/* What you can play there. Pitch sizes are on the turf page. */}
            <View style={styles.sports}>
              {sportsOf(venue).map((sport) => (
                <View key={sport} style={styles.sport}>
                  <SportIcon sport={sport} size={14} color={colors.text} />
                  <Text variant="label" style={styles.sportText}>
                    {SPORT_LABEL[sport]}
                  </Text>
                </View>
              ))}
            </View>
            <Divider />
            <View style={styles.footer}>
              <View style={styles.tag}>
                {venue.availableToday ? <LiveDot /> : <View style={[styles.avail, styles.availOff]} />}
                <Text variant="label" color={venue.availableToday ? colors.text : colors.textMuted}>
                  {venue.availableToday ? 'Available today' : 'Fully booked today'}
                </Text>
              </View>
              <View style={styles.cta}>
                <Text variant="label" color={colors.textOnDark} style={styles.ctaText}>
                  Book now
                </Text>
                <ArrowUpRight size={14} color={colors.textOnDark} strokeWidth={2} />
              </View>
            </View>
          </View>
        </Card>
      </PressableScale>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={saved ? 'Remove from saved' : 'Save turf'}
        accessibilityState={{ selected: saved }}
        hitSlop={8}
        scaleTo={0.85}
        onPress={() => {
          haptic.select();
          requireAuth('Sign in to save this turf', () => toggle.mutate({ venueId: venue.id, value: !saved }));
        }}
        style={styles.heart}>
        <Heart size={20} color={saved ? colors.danger : colors.ink} fill={saved ? colors.danger : 'transparent'} strokeWidth={2} />
      </PressableScale>
    </View>
  );
});

/** "Available today" dot: a soft heartbeat, run on the UI thread. */
function LiveDot() {
  const t = useSharedValue(0);
  useEffect(() => {
    t.set(withRepeat(withTiming(1, { duration: 1300, easing: Easing.out(Easing.quad) }), -1, false));
  }, [t]);
  const ring = useAnimatedStyle(() => ({ opacity: 0.55 * (1 - t.get()), transform: [{ scale: 1 + t.get() * 1.4 }] }));
  const core = useAnimatedStyle(() => ({ opacity: t.get() < 0.5 ? 1 : 0.55 + 0.45 * Math.abs(Math.cos(t.get() * Math.PI)) }));
  return (
    <View style={styles.liveWrap} accessibilityElementsHidden importantForAccessibility="no">
      <Animated.View style={[styles.liveRing, ring]} />
      <Animated.View style={[styles.avail, core]} />
    </View>
  );
}

const styles = createStyles(() => ({
  liveWrap: { width: 12, height: 12, alignItems: 'center', justifyContent: 'center' },
  liveRing: { position: 'absolute', width: 12, height: 12, borderRadius: 6, backgroundColor: '#A8D52B' },
  card: { padding: 6 },
  photo: { width: '100%', aspectRatio: 16 / 7.4 },
  rating: {
    position: 'absolute',
    top: space[3],
    left: space[3],
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    height: 32,
    borderRadius: radius.pill,
  },
  heart: {
    position: 'absolute',
    top: space[3] + 6,
    right: space[3] + 6,
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { paddingHorizontal: space[3], paddingTop: space[3], paddingBottom: space[2], gap: space[3] },
  titleRow: { flexDirection: 'row', gap: space[3] },
  flex: { flex: 1, gap: 2 },
  price: { alignItems: 'flex-end', flexShrink: 0 },
  name: { fontFamily: font.medium, fontSize: 15.5, lineHeight: 20 },
  meta: { fontSize: 13, lineHeight: 17 },
  ctaText: { fontSize: 13, lineHeight: 16 },
  sports: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  // Barely darker than the card, so the row stays quiet.
  sport: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 28, paddingLeft: 9, paddingRight: 11, borderRadius: radius.pill, backgroundColor: colors.bg },
  sportText: { fontSize: 12.5, lineHeight: 16 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  avail: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#A8D52B', borderWidth: 2, borderColor: colors.limeTint },
  availOff: { backgroundColor: colors.borderStrong, borderColor: colors.surfaceMuted },
  cta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.inverse,
    height: 34,
    paddingHorizontal: space[3] + 2,
    borderRadius: radius.pill,
  },
}));
