import { Check, Swords, UsersRound } from 'lucide-react-native';
import { memo, useEffect } from 'react';
import { Dimensions, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { PressableScale } from '@/components/ui/pressable-scale';
import { Text } from '@/components/ui/text';
import type { Slot } from '@/features/api/types';
import { haptic } from '@/lib/haptics';
import { formatTaka } from '@/lib/money';
import { formatRange, formatRangeSpaced } from '@/lib/time';
import { colors, radius, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

import { TicketDivider, TicketSurface } from './notch';

/** Small phones: slot times one step smaller, so "11:00 AM – 12:00 PM" still shows in full. */
const NARROW = Dimensions.get('window').width < 380;

const TONES = () => ({
  available: { fill: colors.surface, stroke: colors.borderStrong, sw: 1, fg: colors.ink, sub: colors.textMuted, dash: colors.border },
  // The app's active colour (same lime as the chosen date), dark text, in both themes.
  selected: {
    fill: colors.lime,
    stroke: colors.lime,
    sw: 1.5,
    fg: colors.charcoal,
    sub: colors.charcoal,
    dash: 'rgba(22,27,29,0.28)',
  },
  booked: {
    fill: colors.surfaceMuted,
    stroke: colors.border,
    sw: 1,
    fg: colors.textSubtle,
    sub: colors.textSubtle,
    dash: colors.borderStrong,
  },
  // Another player is paying for it right now: warm, clearly "not yours", no hatch.
  held: {
    fill: colors.warningSoft,
    stroke: colors.warningLine,
    sw: 1,
    fg: colors.warningText,
    sub: colors.warningText,
    dash: colors.warningLine,
  },
  // Booked, and the organiser is recruiting: dark ticket, lime edge, tap to join.
  squad: {
    fill: colors.inverse,
    stroke: colors.lime,
    sw: 1.25,
    fg: colors.textOnDark,
    sub: colors.textOnDarkMuted,
    dash: colors.borderOnDark,
  },
  blocked: {
    fill: colors.surfaceMuted,
    stroke: colors.border,
    sw: 1,
    fg: colors.textSubtle,
    sub: colors.textSubtle,
    dash: colors.borderStrong,
  },
});

/**
 * Ticket-style time slot: time · tear line (with side notches) · duration or status.
 * Selected = lime with dark text; booked/unavailable = hatched grey.
 */
export const SlotTicket = memo(function SlotTicket({
  slot,
  selected,
  onPress,
  loading,
  reveal,
  pulse,
  index = 0,
}: {
  slot: Slot;
  selected?: boolean;
  onPress?: (s: Slot) => void;
  /** New day still loading: keep the ticket (same size, no remount), show soft placeholder bars. */
  loading?: boolean;
  /** 0→1 when a day's times arrive; each ticket fades its text in a little after the previous one. */
  reveal?: SharedValue<number>;
  /** Shared 0↔1 pulse for the placeholder bars (one clock for the whole grid). */
  pulse?: SharedValue<number>;
  index?: number;
}) {
  const start = Math.min(index, 10) * 0.045;
  // One animated style for both states (an animated style can't be "removed" again on web).
  const textIn = useAnimatedStyle(() => {
    if (loading) return { opacity: 0, transform: [{ translateY: 5 }] };
    if (!reveal) return { opacity: 1, transform: [{ translateY: 0 }] };
    const t = interpolate(reveal.get(), [start, start + 0.5], [0, 1], Extrapolation.CLAMP);
    return { opacity: t, transform: [{ translateY: (1 - t) * 5 }] };
  });
  const barPulse = useAnimatedStyle(() => ({ opacity: pulse ? 0.55 + pulse.get() * 0.45 : 1 }));
  const squad = !loading && slot.status === 'booked' && slot.squad && slot.squad.spotsLeft > 0 ? slot.squad : null;
  // Booked times stay tappable: the turf page offers "tell me if it frees up".
  const disabled = loading || slot.status === 'blocked';
  // A slot held for you (e.g. while you're at checkout) is just yours: selected, or free-looking.
  const kind = loading
    ? 'available'
    : squad
      ? 'squad'
      : slot.status === 'mine'
        ? selected
          ? 'selected'
          : 'available'
        : selected
          ? 'selected'
          : slot.status;
  const tone = TONES()[kind];
  const spaced = formatRangeSpaced(slot.start, slot.end);
  const range = NARROW && spaced.length > 17 ? formatRange(slot.start, slot.end) : spaced;
  // Size by length so long ranges ("11:00 PM – 12:00 AM") fit identically on iOS, Android and web.
  const timeSize = (spaced.length <= 14 ? 13.5 : spaced.length <= 15 ? 13 : spaced.length <= 17 ? 12.5 : 11.5) - (NARROW ? (spaced.length > 17 ? 1.5 : 1) : 0);
  const minutes = slot.end - slot.start;
  // An open (or picked) time shows its price; one on offer shows the offer price over the usual one.
  const deal = !loading && (kind === 'available' || kind === 'selected') && slot.offer ? slot.offer : null;
  const status = (
    {
      selected: formatTaka(slot.price),
      booked: 'Booked',
      squad: 'Booked',
      blocked: 'Unavailable',
      held: 'Being booked',
      available: formatTaka(slot.price),
    } as const
  )[kind];

  return (
    <PressableScale
      disabled={disabled}
      scaleTo={0.96}
      onPress={() => {
        haptic.select();
        onPress?.(slot);
      }}
      accessibilityRole="button"
      accessibilityLabel={
        squad
          ? squad.opponent
            ? `${range}, booked, looking for an opponent team. Tap to view.`
            : `${range}, booked, squad recruiting: ${spotsLabel(squad.spotsLeft)}. Tap to view.`
          : slot.status === 'booked' || slot.status === 'held'
            ? `${range}, ${status}. Tap to hear if it frees up.`
            : `${range}, ${minutes} minutes, ${selected ? 'selected, ' : ''}${status}${deal ? `, ${deal.percent}% off: ${formatTaka(slot.price)} instead of ${formatTaka(deal.was)}` : ''}`
      }
      accessibilityState={{ disabled, selected: !!selected }}>
      <TicketSurface
        fill={tone.fill}
        stroke={tone.stroke}
        strokeWidth={tone.sw}
        radius={radius.sm}
        notch={8}
        hatch={!loading && !squad && (slot.status === 'booked' || slot.status === 'blocked')}
        style={styles.base}>
        {loading ? <Animated.View style={[styles.bar, styles.barTime, barPulse]} /> : null}
        <Animated.View style={textIn}>
          <Text
            variant="labelStrong"
            color={tone.fg}
            style={[styles.time, { fontSize: timeSize }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            align="center">
            {range}
          </Text>
        </Animated.View>
        <TicketDivider inset={space[3] + 2} gap={7} dashColor={tone.dash} />
        {loading ? <Animated.View style={[styles.bar, styles.barSub, barPulse]} /> : null}
        {squad ? (
          <Animated.View style={textIn}>
            <SquadFlip spots={squad.spotsLeft} sub={tone.sub} opponent={squad.opponent} />
          </Animated.View>
        ) : (
          <Animated.View style={[styles.row, textIn]}>
            {kind === 'selected' ? (
              <View style={[styles.check, styles.checkOnLime]}>
                <Check size={11} color={colors.lime} strokeWidth={3.5} />
              </View>
            ) : null}
            {deal ? (
              // On offer: the offer price, bold, then the usual price smaller and struck through.
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.dealLine}>
                <Text variant="labelStrong" color={kind === 'available' ? colors.limeText : tone.fg} style={styles.dealNow}>
                  {formatTaka(slot.price)}
                </Text>
                <Text variant="caption" color={tone.sub} style={styles.dealWas}>
                  {` ${formatTaka(deal.was)}`}
                </Text>
              </Text>
            ) : kind === 'available' || kind === 'selected' ? (
              <Text variant="labelStrong" color={kind === 'available' ? colors.limeText : tone.fg} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                {status}
              </Text>
            ) : (
              <Text variant="label" color={tone.sub} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                {status}
              </Text>
            )}
          </Animated.View>
        )}
      </TicketSurface>
    </PressableScale>
  );
});

const StyleSheetAbsolute = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;
const spotsLabel = (n: number) => (n === 1 ? '1 open spot' : `${n} open spots`);

/**
 * "Booked" ⇄ "Open spots · 2": the status line turns over like a departures board every few
 * seconds. With reduced motion it just shows the open spots.
 */
function SquadFlip({ spots, sub, opponent }: { spots: number; sub: string; opponent?: boolean }) {
  const reduce = useReducedMotion();
  const p = useSharedValue(0);
  useEffect(() => {
    if (reduce) return;
    const turn = { duration: 520 };
    p.set(
      withRepeat(
        withSequence(withDelay(1600, withTiming(1, turn)), withDelay(2600, withTiming(2, turn)), withTiming(0, { duration: 0 })),
        -1,
      ),
    );
    return () => cancelAnimation(p);
  }, [p, reduce]);
  // Face A (Booked) tips away as face B (open spots) tips in, and back again.
  const a = useAnimatedStyle(() => {
    const v = p.get();
    return {
      opacity: interpolate(v, [0, 0.49, 0.5, 1.5, 1.51, 2], [1, 1, 0, 0, 1, 1], Extrapolation.CLAMP),
      transform: [
        { perspective: 300 },
        { rotateX: `${interpolate(v, [0, 0.5, 0.5001, 1.5, 2], [0, 90, -90, -90, 0], Extrapolation.CLAMP)}deg` },
      ],
    };
  });
  const b = useAnimatedStyle(() => {
    const v = p.get();
    return {
      opacity: interpolate(v, [0, 0.5, 0.51, 1.49, 1.5, 2], [0, 0, 1, 1, 0, 0], Extrapolation.CLAMP),
      transform: [
        { perspective: 300 },
        { rotateX: `${interpolate(v, [0, 0.5, 1, 1.5, 2], [-90, -90, 0, 90, 90], Extrapolation.CLAMP)}deg` },
      ],
    };
  });
  const open = (
    <View style={styles.row}>
      <View style={styles.live} />
      {opponent ? (
        <Swords size={13} color={colors.lime} strokeWidth={2.2} />
      ) : (
        <UsersRound size={13} color={colors.lime} strokeWidth={2.2} />
      )}
      <Text variant="labelStrong" color={colors.lime} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
        {opponent ? 'Opponent wanted' : spots === 1 ? '1 spot open' : `${spots} spots open`}
      </Text>
    </View>
  );
  if (reduce) return open;
  return (
    <View style={styles.flip}>
      <Animated.View style={[styles.face, a]}>
        <View style={styles.row}>
          <Check size={12} color={sub} strokeWidth={3} />
          <Text variant="label" color={sub} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            Booked
          </Text>
        </View>
      </Animated.View>
      <Animated.View style={[styles.face, b]}>{open}</Animated.View>
    </View>
  );
}

const styles = createStyles(() => ({
  flip: { height: 20, justifyContent: 'center' },
  face: { ...StyleSheetAbsolute, justifyContent: 'center', backfaceVisibility: 'hidden' },
  live: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.lime },
  // Placeholder bars sit exactly where the text lines are; the text stays (invisible) to hold the size.
  bar: { position: 'absolute', alignSelf: 'center', borderRadius: 4, backgroundColor: colors.surfaceMuted },
  barTime: { top: space[3] + 3, width: '62%', height: 12 },
  barSub: { bottom: space[3] + 3, width: '34%', height: 11 },
  base: { paddingTop: space[3], paddingBottom: space[3], paddingHorizontal: 4 },
  time: { fontSize: 13.5, letterSpacing: -0.2, fontFamily: 'Geist_700Bold' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  dealLine: { flexShrink: 1, textAlign: 'center' },
  dealNow: { fontSize: 14 },
  dealWas: { fontSize: 11.5, textDecorationLine: 'line-through' },
  check: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  checkOnLime: { backgroundColor: colors.charcoal },
}));
