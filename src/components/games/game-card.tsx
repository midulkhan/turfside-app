import { router } from 'expo-router';
import { ArrowRight } from 'lucide-react-native';
import { memo } from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Card, Divider } from '@/components/ui/card';
import { Photo } from '@/components/ui/photo';
import { PressableScale } from '@/components/ui/pressable-scale';
import { Text } from '@/components/ui/text';
import type { Challenge, Match } from '@/features/api/types';
import type { FeedItem } from '@/features/games/hooks';
import { useSession } from '@/features/session/session';
import { gameText, levelText, matchSize, whenText } from '@/lib/games';
import { formatTaka } from '@/lib/money';
import { createStyles } from '@/theme/styles';
import { colors, font, radius, space } from '@/theme/tokens';

type Face = {
  id: string;
  photo: string | null;
  ribbon: string;
  dot: string;
  when: string;
  turf: string;
  size: string;
  area: string;
  about: string;
  price: string;
  /** Under the price; alone when there is no price ("Paid at the turf"). */
  priceNote: string;
  cta: string;
  /** join = lime, challenge = dark, quiet = already asked or in. */
  tone: 'join' | 'challenge' | 'quiet';
  open: () => void;
};

function matchFace(m: Match, guest: boolean): Face {
  const opp = m.type === 'opponent';
  const last = !opp && m.spotsLeft === 1;
  const asked = m.my === 'pending';
  const isIn = m.my === 'paid' || m.my === 'accepted';
  const host = m.faces[0]?.name;
  return {
    id: m.id,
    photo: m.venue.photo,
    ribbon: opp ? 'Wants a team' : last ? 'Last spot' : `${m.spotsLeft} spots left`,
    dot: last ? colors.dotWarn : colors.dotOn,
    when: whenText(m.day, m.start),
    turf: m.venue.name,
    size: matchSize(m),
    area: m.venue.area,
    about: [levelText(m.level), opp ? (m.teamName ?? 'Host’s team') : guest || !host ? '' : `hosted by ${host}`].filter(Boolean).join(' · '),
    // The price is the API's. None (or ৳0 for players) never shows as ৳0.
    price: m.share > 0 ? formatTaka(m.share) : opp ? 'Free' : '',
    priceNote: m.share > 0 ? (opp ? 'per team, at the turf' : 'each, at the turf') : opp ? 'the host pays the turf' : 'Paid at the turf',
    cta: isIn ? 'You’re in' : asked ? (opp ? 'Sent' : 'Asked') : opp ? 'Challenge' : 'Join',
    tone: isIn || asked ? 'quiet' : opp ? 'challenge' : 'join',
    open: () => router.push({ pathname: '/game/[id]', params: { id: m.id } }),
  };
}

/** Not booked yet, so there is no price to show: who pays the turf instead. */
function challengeFace(c: Challenge): Face {
  const sent = c.my === 'pending';
  const half = c.opponentPercent > 0;
  return {
    id: c.id,
    photo: c.venue.photo,
    ribbon: 'Flexible time',
    dot: colors.dotOn,
    when: whenText(c.day, c.from, c.to),
    turf: c.venue.name,
    size: gameText(c.sport, c.format),
    area: c.venue.area,
    about: `${levelText(c.level)} · ${c.teamName} · not booked yet`,
    price: half ? 'Half' : 'Free',
    priceNote: half ? 'of the slot price, at the turf' : 'the host pays the turf',
    cta: sent ? 'Sent' : 'Challenge',
    tone: sent ? 'quiet' : 'challenge',
    open: () => router.push({ pathname: '/challenge/[id]', params: { id: c.id } }),
  };
}

/** One game or request in the lists. The whole card opens it. Nothing on it is ever cut off. */
export const GameCard = memo(function GameCard({ x }: { x: FeedItem }) {
  const { user } = useSession();
  const f = x.kind === 'match' ? matchFace(x.m, !user) : challengeFace(x.c);
  const bg = f.tone === 'join' ? colors.lime : f.tone === 'challenge' ? colors.inverse : colors.surfaceMuted;
  const fg = f.tone === 'join' ? colors.charcoal : f.tone === 'challenge' ? colors.textOnDark : colors.text;
  return (
    <PressableScale
      scaleTo={0.985}
      onPress={f.open}
      accessibilityRole="button"
      accessibilityLabel={`${f.ribbon}. ${f.when}. ${f.turf}, ${f.area}. ${f.size}. ${f.about}. ${f.price} ${f.priceNote}. ${f.cta}`}>
      <Card padded={false} elevated style={styles.card}>
        <View>
          <Photo source={f.photo} style={styles.photo} recyclingKey={f.id} />
          <View style={styles.when}>
            <View style={[styles.dot, { backgroundColor: f.dot }]} />
            <Text variant="labelStrong" style={styles.shrink}>
              {f.when}
            </Text>
          </View>
          <Ribbon text={f.ribbon} />
        </View>
        <View style={styles.body}>
          <View style={styles.facts}>
            <Text variant="title" style={styles.turf}>
              {f.turf}
            </Text>
            <Text variant="label" color={colors.textMuted}>
              <Text variant="labelStrong">{f.size}</Text>
              {f.area ? `  ${f.area}` : ''}
            </Text>
            <Text variant="label" color={colors.textMuted}>
              {f.about}
            </Text>
          </View>
          <Divider />
          <View style={styles.foot}>
            <View style={styles.price}>
              {f.price ? <Text variant="h3">{f.price}</Text> : null}
              <Text variant="caption" color={colors.textMuted}>
                {f.priceNote}
              </Text>
            </View>
            <View style={[styles.cta, { backgroundColor: bg }]}>
              <Text variant="labelStrong" color={fg}>
                {f.cta}
              </Text>
              {f.tone === 'quiet' ? null : <ArrowRight size={16} color={fg} strokeWidth={2.2} />}
            </View>
          </View>
        </View>
      </Card>
    </PressableScale>
  );
});

const RIBBON_H = 32;
/** Lime tab on the photo's bottom-left edge with a slanted end (drawn, so it is the same on every phone). */
function Ribbon({ text }: { text: string }) {
  return (
    <View style={styles.ribbon}>
      <View style={styles.ribbonBody}>
        <Text variant="labelStrong" color={colors.charcoal} style={styles.ribbonText} maxFontSizeMultiplier={1.1}>
          {text}
        </Text>
      </View>
      <Svg width={13} height={RIBBON_H} viewBox={`0 0 13 ${RIBBON_H}`} style={styles.ribbonEnd}>
        <Path d={`M0 0H13L2 ${RIBBON_H}H0Z`} fill={colors.lime} />
      </Svg>
    </View>
  );
}

const styles = createStyles(() => ({
  shrink: { flexShrink: 1 },
  card: { padding: 6 },
  photo: { width: '100%', aspectRatio: 2 },
  when: {
    position: 'absolute',
    top: space[3],
    left: space[3],
    maxWidth: '92%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    minHeight: 32,
    paddingHorizontal: space[3],
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  dot: { width: 9, height: 9, borderRadius: 5 },
  ribbon: { position: 'absolute', left: 0, bottom: 0, flexDirection: 'row', borderBottomLeftRadius: radius.md, overflow: 'hidden' },
  ribbonBody: { height: RIBBON_H, justifyContent: 'center', paddingLeft: space[4], paddingRight: space[2], backgroundColor: colors.lime },
  ribbonEnd: { marginLeft: -1 },
  ribbonText: { fontFamily: font.bold, fontSize: 15 },
  body: { paddingHorizontal: space[3], paddingTop: space[3], paddingBottom: space[2], gap: space[3] },
  facts: { gap: 3 },
  turf: { fontSize: 18, lineHeight: 23, fontFamily: font.bold, letterSpacing: -0.2, marginBottom: 1 },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space[3] },
  price: { flex: 1, minWidth: 0 },
  cta: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: space[5], borderRadius: radius.pill },
}));
