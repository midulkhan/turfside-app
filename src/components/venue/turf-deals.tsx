import * as Clipboard from 'expo-clipboard';
import { Check, Copy, Package, Percent, TicketPercent, Wallet } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import type { TurfOffer, TurfPromo, VenueDeals } from '@/features/api/types';
import type { Poisha } from '@/lib/money';
import { haptic } from '@/lib/haptics';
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

/** When an offer applies, in one line: "Mon, Tue, Wed · 7:00–12:00 PM · until 29 Dec". */
function offerWhen(o: TurfOffer) {
  const parts = [daysLabel(o.weekdays), o.from != null && o.to != null ? formatRange(o.from, o.to) : 'All day'];
  if (o.startsOn) parts.push(`from ${formatDay(o.startsOn, { year: false })}`);
  if (o.endsOn) parts.push(`until ${formatDay(o.endsOn, { year: false })}`);
  return parts.join(' · ');
}

/** "20% off" / "৳100 off". */
const promoValue = (p: TurfPromo) => (p.kind === 'percent' ? `${p.value}% off` : `${formatTaka(p.value)} off`);

/** The small print a player needs before using a code. */
function promoTerms(p: TurfPromo) {
  const t: string[] = [];
  if (p.minSpend) t.push(`on bookings of ${formatTaka(p.minSpend)}+`);
  t.push(p.perPlayer === 1 ? 'once per player' : `${p.perPlayer} times per player`);
  if (p.endsOn) t.push(`until ${formatDay(p.endsOn, { year: false })}`);
  return t.join(' · ');
}

/**
 * "Offers & promo codes" on the turf page: the owner's automatic offers (already in the slot prices)
 * and the codes to type at checkout, each with a copy button. Hidden when there are none.
 */
export function TurfDeals({ offers, promos }: { offers: TurfOffer[]; promos: TurfPromo[] }) {
  if (!offers.length && !promos.length) return null;
  return (
    <View style={styles.section}>
      <View style={styles.head}>
        <Text variant="title">Offers & promo codes</Text>
        {promos.length ? (
          <Text variant="caption" color={colors.textMuted}>
            Use a code at checkout
          </Text>
        ) : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} style={styles.bleed}>
        {offers.map((o) => (
          <View
            key={`o:${o.name}:${o.percent}`}
            style={[styles.card, styles.offer]}
            accessible
            accessibilityLabel={`Offer: ${o.percent}% off, ${o.name}. ${offerWhen(o)}. Already in the prices.`}>
            <View style={styles.cardTop}>
              <View style={[styles.icon, styles.iconOffer]}>
                <Percent size={16} color={colors.charcoal} strokeWidth={2.4} />
              </View>
              <Text variant="h3" style={styles.big}>
                {o.percent}% off
              </Text>
            </View>
            <Text variant="labelStrong" numberOfLines={2}>
              {o.name}
            </Text>
            <Text variant="caption" color={colors.textMuted}>
              {offerWhen(o)}
            </Text>
            <Text variant="caption" color={colors.limeText}>
              Already in the slot prices
            </Text>
          </View>
        ))}
        {promos.map((p) => (
          <PromoCard key={`p:${p.code}`} p={p} />
        ))}
      </ScrollView>
    </View>
  );
}

/** A coupon: dashed edge, the code in large letters and a copy button. */
function PromoCard({ p }: { p: TurfPromo }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = () =>
    Clipboard.setStringAsync(p.code)
      .then(() => {
        haptic.success();
        setCopied(true);
      })
      .catch(() => {});
  return (
    <View style={[styles.card, styles.coupon]}>
      <View style={styles.cardTop}>
        <View style={styles.icon}>
          <TicketPercent size={16} color={colors.ink} strokeWidth={2} />
        </View>
        <Text variant="h3" style={styles.big}>
          {promoValue(p)}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copied ? `Code ${p.code} copied` : `Copy promo code ${p.code}`}
        onPress={copy}
        style={({ pressed }) => [styles.codeRow, pressed && styles.pressed]}>
        <Text variant="labelStrong" style={styles.code} selectable>
          {p.code}
        </Text>
        {copied ? <Check size={18} color={colors.limeText} strokeWidth={2.6} /> : <Copy size={18} color={colors.ink} strokeWidth={1.9} />}
      </Pressable>
      <Text variant="caption" color={colors.textMuted}>
        {copied ? 'Copied. Paste it at checkout.' : promoTerms(p)}
      </Text>
    </View>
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
                <View key={x.name} style={styles.chip}>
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
  section: { gap: space[3] },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space[2] },
  // The strip scrolls edge to edge, while its first card lines up with the page text.
  bleed: { marginHorizontal: -gutter },
  row: { paddingHorizontal: gutter, gap: space[3] },
  card: { width: 228, padding: space[4], gap: space[2], borderRadius: radius.lg, borderWidth: 1 },
  offer: { backgroundColor: colors.limeSoft, borderColor: colors.limeSoft },
  coupon: { backgroundColor: colors.surface, borderColor: colors.borderStrong, borderStyle: 'dashed' },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  big: { flexShrink: 1 },
  icon: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconOffer: { backgroundColor: colors.lime },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[2],
    minHeight: 44,
    paddingHorizontal: space[3],
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
  },
  code: { letterSpacing: 1.5, fontSize: 16, flexShrink: 1 },
  pressed: { opacity: 0.7 },
  info: { gap: space[4] },
  infoRow: { flexDirection: 'row', gap: space[3], alignItems: 'flex-start' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2], marginTop: space[2] },
  chip: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: space[3],
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
}));
