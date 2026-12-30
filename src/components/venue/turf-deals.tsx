import { Package, Percent, Wallet } from 'lucide-react-native';
import { ScrollView, View } from 'react-native';

import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import type { TurfOffer, VenueDeals } from '@/features/api/types';
import type { Poisha } from '@/lib/money';
import { formatTaka } from '@/lib/money';
import { formatDay, formatRange } from '@/lib/time';
import { colors, gutter, radius, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Every day", "Weekends", "Weekdays" or "Mon, Tue, Wed". */
function daysLabel(w: number[] | null) {
  if (!w || w.length === 0 || w.length === 7) return 'Every day';
  const s = [...w].sort((a, b) => a - b);
  // Bangladesh weekend: Friday and Saturday.
  if (s.length === 2 && s[0] === 5 && s[1] === 6) return 'Fri & Sat';
  if (s.join() === '0,1,2,3,4') return 'Sun – Thu';
  return s.map((d) => DAYS[d]).join(', ');
}

/** "29 Dec" (no weekday: chips are tight). */
const shortDay = (d: string) => formatDay(d as TurfOffer['endsOn'] & string, { year: false }).replace(/^[A-Za-z]+, /, '');

/** One short line under an offer: "Every day · 7–12 PM · till 29 Dec". */
function offerLine(o: TurfOffer) {
  const parts = [daysLabel(o.weekdays)];
  if (o.from != null && o.to != null) parts.push(formatRange(o.from, o.to));
  if (o.endsOn) parts.push(`till ${shortDay(o.endsOn)}`);
  return parts.join(' · ');
}

/** The turf's automatic offers (lime: already in the slot prices), in one compact row. Hidden when there are none. */
export function TurfOffers({ offers }: { offers: TurfOffer[] }) {
  if (!offers.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} style={styles.bleed}>
      {offers.map((o) => (
        <View
          key={`o:${o.name}:${o.percent}`}
          style={[styles.chip, styles.offer]}
          accessible
          accessibilityLabel={`Offer: ${o.percent}% off, ${offerLine(o)}. Already in the slot prices.`}>
          <View style={[styles.icon, styles.iconOffer]}>
            <Percent size={13} color={colors.charcoal} strokeWidth={2.6} />
          </View>
          <View style={styles.chipText}>
            <Text variant="labelStrong">
              {o.percent}% off
            </Text>
            <Text variant="caption" color={colors.textMuted}>
              {offerLine(o)}
            </Text>
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

/**
 * "Paying & extras" under the time picker: part payment (pay some now, the rest at the turf) and the
 * extras the turf sells (added at checkout). Hidden when the turf has neither.
 */
export function PayAndExtras({ partPayment, extras }: { partPayment?: { perSlot: Poisha } | null; extras: VenueDeals['extras'] }) {
  if (!partPayment && !extras.length) return null;
  return (
    <Card style={styles.info}>
      <Text variant="title">Paying & extras</Text>
      {partPayment ? (
        <View style={styles.infoRow}>
          <View style={styles.icon}>
            <Wallet size={16} color={colors.ink} strokeWidth={1.9} />
          </View>
          <View style={styles.flex}>
            <Text variant="labelStrong">Part payment available</Text>
            <Text variant="label" color={colors.textMuted}>
              Pay {formatTaka(partPayment.perSlot)} per slot now to book, the rest at the turf.
            </Text>
          </View>
        </View>
      ) : null}
      {extras.length ? (
        <View style={styles.infoRow}>
          <View style={styles.icon}>
            <Package size={16} color={colors.ink} strokeWidth={1.9} />
          </View>
          <View style={styles.flex}>
            <Text variant="labelStrong">Extras you can add at checkout</Text>
            <View style={styles.chips}>
              {extras.map((x) => (
                <View key={x.name} style={styles.extraChip}>
                  <Text variant="caption">{x.name}</Text>
                  <Text variant="caption" color={colors.textMuted}>
                    {formatTaka(x.price)}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        </View>
      ) : null}
    </Card>
  );
}

const styles = createStyles(() => ({
  flex: { flex: 1, minWidth: 0 },
  // The row scrolls edge to edge, while its first chip lines up with the page text.
  bleed: { marginHorizontal: -gutter },
  row: { paddingHorizontal: gutter, gap: space[2] },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    maxWidth: 260,
    minHeight: 52,
    paddingLeft: space[2],
    paddingRight: space[3],
    paddingVertical: 6,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  chipText: { flexShrink: 1, gap: 1 },
  offer: { backgroundColor: colors.limeSoft, borderColor: colors.limeSoft },
  icon: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconOffer: { backgroundColor: colors.lime },
  info: { gap: space[4] },
  infoRow: { flexDirection: 'row', gap: space[3], alignItems: 'flex-start' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2], marginTop: space[2] },
  extraChip: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: space[3],
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
}));
