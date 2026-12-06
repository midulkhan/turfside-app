import { router, useLocalSearchParams } from 'expo-router';
import { CalendarDays, CircleCheck, Clock3, MapPin, Minus, Plus, ShieldCheck, Share2, Swords, Banknote } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Linking, RefreshControl, ScrollView, Share, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PinDrop } from '@/components/icons/pin-drop';
import { ContactRow } from '@/components/match/contact-row';
import { EntryPass } from '@/components/ticket/entry-pass';
import {
  JoinSheet,
  MatchAction,
  SquadBar,
  Tag,
  VersusCard,
  VsTag,
  isOpponent,
  matchTitle,
  levelLabel,
  shareMatchContent,
  statusPill,
  versusLabel,
  whenLabel,
} from '@/components/match/match-ui';
import { Alert } from '@/components/ui/dialog';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, Divider } from '@/components/ui/card';
import { ScreenHeader } from '@/components/ui/headers';
import { IconButton } from '@/components/ui/icon-button';
import { Photo } from '@/components/ui/photo';
import { Skeleton } from '@/components/ui/skeleton';
import { StickyHeader, useScrolled } from '@/components/ui/sticky-header';
import { ErrorState } from '@/components/ui/states';
import { Text } from '@/components/ui/text';
import { useMatch, useMoreSpots } from '@/features/api/queries';
import { useLiveMatch, useRefreshAt } from '@/features/api/realtime';
import type { Match } from '@/features/api/types';
import { haptic } from '@/lib/haptics';
import { formatTaka } from '@/lib/money';
import { calendarDay, dayOfMonth, formatRange, weekday } from '@/lib/time';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';
import { colors, font, gutter, radius, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

/** A game's full details: when, where, who's in, who's hosting, and the viewer's next step. */
export default function GameDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const scrolled = useScrolled();
  const q = useMatch(id);
  const pull = usePullToRefresh(q.refetch);
  const [joining, setJoining] = useState<Match | null>(null);
  const [want, setWant] = useState(1);
  const m = q.data;

  // This page is for players. The organiser (e.g. arriving from a shared link) manages instead.
  useEffect(() => {
    if (m?.my === 'owner') router.replace({ pathname: '/match/[id]', params: { id: m.id } });
  }, [m?.my, m?.id]);

  // Live: the organiser's answer, other players' requests and payments arrive as they happen.
  useLiveMatch(id);
  // A held spot (yours or someone else's) is released when its 5-minute window ends.
  useRefreshAt(m?.reservedUntil, q.refetch);

  // Never ask for more than is open (others may have just taken some).
  const canAsk = !!m && m.status === 'open' && m.spotsLeft > 0 && !['owner', 'pending', 'accepted', 'paid'].includes(m.my);
  const opp = !!m && isOpponent(m);
  const spots = canAsk ? Math.min(Math.max(1, want), m.spotsLeft) : (m?.mySpots ?? 1);

  const share = () => m && Share.share(shareMatchContent(m));

  return (
    <View style={styles.root}>
      <StickyHeader progress={scrolled.progress}>
        <ScreenHeader title="Match details" right={m ? <IconButton icon={Share2} label="Share" onPress={share} /> : undefined} />
      </StickyHeader>

      {q.isError && !m ? (
        <ErrorState message={q.error.message} onRetry={q.refetch} />
      ) : (
        <>
          <ScrollView
            onScroll={scrolled.onScroll}
            scrollEventThrottle={16}
            refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.ink} />}
            contentContainerStyle={[styles.content, { paddingBottom: space[6] }]}
            showsVerticalScrollIndicator={false}>
            {m && m.my !== 'owner' ? <Body m={m} canAsk={canAsk && !opp} spots={spots} onSpots={setWant} /> : <Loading />}
          </ScrollView>
          {m && m.my !== 'owner' ? <PriceBar m={m} spots={spots} bottom={insets.bottom} onJoin={setJoining} /> : null}
        </>
      )}

      <JoinSheet match={joining} spots={spots} onClose={() => setJoining(null)} />
    </View>
  );
}

function Body({ m, canAsk, spots, onSpots }: { m: Match; canAsk: boolean; spots: number; onSpots: (n: number) => void }) {
  const full = m.spotsLeft === 0;
  const pill = statusPill(m);
  const host = m.faces[0];
  const shown = m.faces.slice(0, 3);
  const extra = m.playersIn - shown.length;
  const place = [m.venue.area, m.venue.city].filter(Boolean).join(', ');

  const directions = () => {
    const { latitude: lat, longitude: lng } = m.venue;
    const query = lat != null && lng != null ? `${lat},${lng}` : encodeURIComponent(`${m.venue.name} ${place}`);
    void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${query}`);
  };

  return (
    <>
      {/* Hero */}
      <View>
        <Photo source={m.venue.photo} style={styles.hero} rounded={radius.xl} recyclingKey={m.id} />
        <View style={[styles.heroPill, ((full && m.my !== 'paid' && m.my !== 'accepted') || m.my === 'declined') && styles.heroPillMuted]}>
          <Text variant="labelStrong" color={colors.charcoal}>
            {pill}
          </Text>
        </View>
      </View>

      {/* Title */}
      <View style={styles.titleBlock}>
        <Text variant="h1">{matchTitle(m)}</Text>
        <View style={styles.tags}>
          {isOpponent(m) ? <VsTag /> : null}
          <Tag label={isOpponent(m) ? versusLabel(m.format) : m.format} />
          <Tag label={levelLabel(m.level)} />
        </View>
      </View>

      {/* When and where */}
      <Card padded={false}>
        <View style={styles.infoRow}>
          <CalendarDays size={20} color={colors.ink} strokeWidth={1.8} />
          <Text variant="bodyStrong" style={styles.flex}>
            {whenLabel(m).replace(', ', ' · ')}
          </Text>
        </View>
        <Divider style={styles.divider} />
        <View style={styles.infoRow}>
          <MapPin size={20} color={colors.ink} strokeWidth={1.8} />
          <View style={styles.flex}>
            <Text variant="bodyStrong" numberOfLines={1}>
              {m.venue.name}
            </Text>
            {place ? (
              <Text variant="label" color={colors.textMuted} numberOfLines={1}>
                {place}
              </Text>
            ) : null}
          </View>
          <IconButton icon={PinDrop} label="Directions" size={44} onPress={directions} />
        </View>
      </Card>

      {/* How many spots: you, or you and friends. The price follows. */}
      {canAsk ? (
        <Card style={styles.counter}>
          <View style={styles.flex}>
            <Text variant="title">Spots</Text>
            <Text variant="label" color={colors.textMuted}>
              {spots === 1 ? 'Just you' : `You + ${spots - 1} friend${spots === 2 ? '' : 's'}`} · {m.spotsLeft} open
            </Text>
          </View>
          <IconButton
            icon={Minus}
            label="Fewer spots"
            size={44}
            disabled={spots <= 1}
            onPress={() => {
              haptic.select();
              onSpots(spots - 1);
            }}
          />
          <Text variant="number" style={styles.count} accessibilityLiveRegion="polite">
            {spots}
          </Text>
          <IconButton
            icon={Plus}
            label="More spots"
            size={44}
            disabled={spots >= m.spotsLeft}
            onPress={() => {
              haptic.select();
              onSpots(spots + 1);
            }}
          />
        </Card>
      ) : null}

      {/* Already in the squad: ask the organiser for more spots (more friends coming). */}
      {m.my === 'paid' && !isOpponent(m) && m.status !== 'cancelled' ? <MoreSpots m={m} /> : null}

      {/* You paid for a spot: the organiser's own entry pass gets you in too. */}
      {m.my === 'paid' && m.pass?.passToken ? (
        <EntryPass
          framed
          code={m.pass.code}
          passToken={m.pass.passToken}
          title={m.venue.name}
          subtitle={`${weekday(calendarDay(m.day, m.start))} ${dayOfMonth(calendarDay(m.day, m.start))} · ${formatRange(m.start, m.end)}`}
        />
      ) : null}

      {/* Paid: you and the organiser can reach each other. Nobody else sees either number. */}
      {m.my === 'paid' && m.host ? (
        <Card style={styles.contact}>
          <ContactRow caption={isOpponent(m) ? 'The other captain' : 'Your organiser'} name={m.host.name} phone={m.host.phone} />
          <Text variant="caption" color={colors.textMuted}>
            {isOpponent(m) ? 'Only you and the host see each other’s numbers.' : 'Only you and the organiser see each other’s numbers.'}
          </Text>
        </Card>
      ) : null}

      {/* Opponent posts: the two teams. Players posts: the squad. */}
      {isOpponent(m) ? (
        <View style={styles.section}>
          <Text variant="h3">Teams</Text>
          <VersusCard
            left={{
              name: m.teamName ?? 'Host team',
              caption: `${m.faces[0]?.name ?? 'Host'} · ${levelLabel(m.level)}`,
              avatar: m.faces[0],
            }}
            right={
              m.opponent
                ? { name: m.opponent.teamName, caption: m.my === 'paid' ? 'Your team' : 'Confirmed', avatar: m.faces[1] ?? null }
                : { name: 'Your team?', caption: 'Waiting for a challenger', muted: true }
            }
          />
        </View>
      ) : null}
      <View style={[styles.section, isOpponent(m) && styles.hidden]}>
        <View style={styles.sectionRow}>
          <Text variant="h3">Squad</Text>
          <Text variant="label" color={colors.textMuted}>
            {m.playersIn} of {m.playersTotal} players
          </Text>
        </View>
        <View style={styles.faceRow}>
          {shown.map((f, i) => (
            <View key={`${f.name}:${i}`} style={{ marginLeft: i === 0 ? 0 : -12, zIndex: shown.length - i }}>
              <Avatar name={f.name} uri={f.avatar} size={52} ring={colors.bg} />
            </View>
          ))}
          {extra > 0 ? (
            <View style={[styles.more, { marginLeft: shown.length ? -12 : 0 }]}>
              <Text variant="labelStrong">+{extra}</Text>
            </View>
          ) : null}
        </View>
        <SquadBar total={m.playersTotal} inCount={m.playersIn} />
      </View>

      {/* How joining works */}
      <View style={styles.section}>
        <Text variant="h3">Good to know</Text>
        <View style={styles.points}>
          <Point icon={ShieldCheck} text="The turf is already booked and paid for by the host." />
          {isOpponent(m) ? (
            <>
              <Point icon={Swords} text="The host picks one team to play. Once they accept, your team is confirmed." />
              <Point icon={Banknote} text="No payment in the app: your team pays its share to the host at the turf." />
            </>
          ) : (
            <>
              <Point icon={Clock3} text="Once the organiser accepts you, you're in the squad." />
              <Point icon={Banknote} text="No payment in the app: you pay your share to the organiser at the turf." />
            </>
          )}
        </View>
      </View>

      {/* Host */}
      {host ? (
        <Card style={styles.hostCard}>
          <View style={styles.host}>
            <Avatar name={host.name} uri={host.avatar} size={48} />
            <View style={styles.flex}>
              <Text variant="caption" color={colors.textMuted}>
                Hosted by
              </Text>
              <Text variant="title" numberOfLines={1}>
                {m.my === 'owner' ? 'You' : host.name}
              </Text>
            </View>
          </View>
          <View style={styles.vline} />
          <View style={styles.confirmed}>
            <View style={styles.check}>
              <CircleCheck size={18} color={colors.charcoal} strokeWidth={2.2} />
            </View>
            <Text variant="labelStrong" color={colors.limeText} style={styles.confirmedText}>
              Booking confirmed
            </Text>
          </View>
        </Card>
      ) : null}
    </>
  );
}

/**
 * In the squad already: ask for more spots from the ones still open. The organiser gets a request
 * and accepts or declines it; accepted spots are added to yours (2 + 2 = 4).
 */
function MoreSpots({ m }: { m: Match }) {
  const more = useMoreSpots();
  const [n, setN] = useState(1);
  const have = m.mySpots ?? 1;
  const asked = m.myExtraSpots ?? 0;
  const max = m.spotsLeft;
  const count = Math.min(Math.max(1, n), Math.max(1, max));
  const fail = (e: unknown) => Alert.alert('Couldn’t send that', e instanceof Error ? e.message : 'Please try again.');

  if (asked > 0)
    return (
      <Card style={styles.moreCard}>
        <View style={styles.moreHead}>
          <View style={styles.flex}>
            <Text variant="title">
              Asked for {asked} more {asked === 1 ? 'spot' : 'spots'}
            </Text>
            <Text variant="label" color={colors.textMuted}>
              Waiting for the organiser. You have {have} {have === 1 ? 'spot' : 'spots'} now; you’ll be notified when they answer.
            </Text>
          </View>
        </View>
        <Button
          label="Cancel request"
          variant="outline"
          small
          loading={more.isPending}
          onPress={() => more.mutate({ id: m.id, spots: 0 }, { onError: fail })}
        />
      </Card>
    );
  if (m.status !== 'open' || max <= 0) return null;
  return (
    <Card style={styles.moreCard}>
      <View style={styles.counter}>
        <View style={styles.flex}>
          <Text variant="title">Bringing more friends?</Text>
          <Text variant="label" color={colors.textMuted}>
            You have {have} {have === 1 ? 'spot' : 'spots'} · {max} still open
          </Text>
        </View>
        <IconButton
          icon={Minus}
          label="Fewer spots"
          size={44}
          disabled={count <= 1}
          onPress={() => {
            haptic.select();
            setN(count - 1);
          }}
        />
        <Text variant="number" style={styles.count} accessibilityLiveRegion="polite">
          {count}
        </Text>
        <IconButton
          icon={Plus}
          label="More spots"
          size={44}
          disabled={count >= max}
          onPress={() => {
            haptic.select();
            setN(count + 1);
          }}
        />
      </View>
      <Button
        label={`Ask for ${count} more ${count === 1 ? 'spot' : 'spots'} · ${formatTaka(m.share * count)}`}
        small
        loading={more.isPending}
        onPress={() =>
          more.mutate(
            { id: m.id, spots: count },
            {
              onSuccess: () => {
                haptic.success();
                setN(1);
              },
              onError: fail,
            },
          )
        }
      />
      <Text variant="caption" color={colors.textMuted}>
        The organiser accepts or declines, like your first request. Accepted spots are added to yours and paid at the turf.
      </Text>
    </Card>
  );
}

function Point({ icon: Icon, text }: { icon: typeof Clock3; text: string }) {
  return (
    <View style={styles.point}>
      <Icon size={18} color={colors.limeText} strokeWidth={2} />
      <Text variant="body" color={colors.textMuted} style={styles.flex}>
        {text}
      </Text>
    </View>
  );
}

/**
 * Price (for the chosen spots) and the viewer's next step, pinned to the bottom. No payment in
 * the app: the price is what they'll pay the host at the turf once accepted.
 */
function PriceBar({ m, spots, bottom, onJoin }: { m: Match; spots: number; bottom: number; onJoin: (m: Match) => void }) {
  const opp = isOpponent(m);
  const amount = formatTaka(opp ? m.share : m.share * spots);
  const confirmed = m.my === 'paid' || m.my === 'accepted';
  const hint = confirmed
    ? `Pay ${amount} to the host at the turf.`
    : opp
      ? m.my === 'pending'
        ? "Challenge sent. You'll be notified when the host answers."
        : m.my === 'declined'
          ? 'The host picked another team. Plenty more teams want a game.'
          : m.my === 'none' || m.my === 'withdrawn' || m.my === 'expired'
            ? 'No payment in the app. Your team pays the host at the turf.'
            : null
      : m.my === 'pending'
        ? `Request sent for ${spots === 1 ? '1 spot' : `${spots} spots`}. You'll be notified when the organiser answers.`
        : m.my === 'declined'
          ? "The organiser couldn't fit you in. You can ask again."
          : m.my === 'none' || m.my === 'withdrawn' || m.my === 'expired'
            ? 'No payment in the app. You pay the organiser at the turf.'
            : null;
  return (
    <View style={[styles.bar, { paddingBottom: bottom + space[3] }]}>
      <View style={styles.barRow}>
        <View style={styles.price}>
          <Text variant="h3" style={styles.priceText}>
            {amount}
          </Text>
          <Text variant="caption" color={colors.textMuted}>
            {opp ? 'for your team' : spots === 1 ? 'per player' : `${spots} spots · ${formatTaka(m.share)} each`}
          </Text>
        </View>
        <View style={styles.barLine} />
        <View style={styles.flex}>
          <MatchAction m={m} onJoin={onJoin} compact />
        </View>
      </View>
      {hint ? (
        <Text variant="caption" color={colors.textMuted} align="center">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

function Loading() {
  return (
    <>
      <Skeleton height={220} r={radius.xl} />
      <Skeleton height={34} width="70%" />
      <Skeleton height={130} r={radius.lg} />
      <Skeleton height={90} r={radius.lg} />
    </>
  );
}

const styles = createStyles(() => ({
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1, minWidth: 0 },
  content: { paddingHorizontal: gutter, paddingTop: space[2], gap: space[5] },
  contact: { gap: space[3] },
  hero: { width: '100%', height: 220 },
  heroPill: {
    position: 'absolute',
    top: space[3],
    right: space[3],
    paddingHorizontal: space[3],
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.lime,
  },
  heroPillMuted: { backgroundColor: 'rgba(255,255,255,0.92)' },
  titleBlock: { gap: space[3], marginTop: -space[1] },
  tags: { flexDirection: 'row', alignItems: 'center', gap: space[2], flexWrap: 'wrap' },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingHorizontal: space[4], paddingVertical: space[4] },
  divider: { marginHorizontal: space[4] },
  section: { gap: space[3] },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  faceRow: { flexDirection: 'row', alignItems: 'center' },
  more: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 2,
    borderColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  points: { gap: space[3] },
  point: { flexDirection: 'row', gap: space[3], alignItems: 'flex-start' },
  hostCard: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  host: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space[3], minWidth: 0 },
  vline: { width: 1, alignSelf: 'stretch', backgroundColor: colors.border },
  confirmed: { flexDirection: 'row', alignItems: 'center', gap: space[2], flexShrink: 1 },
  check: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  confirmedText: { flexShrink: 1 },
  bar: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: colors.border,
    paddingHorizontal: gutter,
    paddingTop: space[3],
    gap: space[2],
  },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  price: { gap: 0 },
  priceText: { fontFamily: font.bold },
  barLine: { width: 1, height: 36, backgroundColor: colors.border },
  counter: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  moreCard: { gap: space[3] },
  moreHead: { flexDirection: 'row', gap: space[3] },
  hidden: { display: 'none' },
  count: { minWidth: 32, textAlign: 'center', fontVariant: ['tabular-nums'] },
  timer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    backgroundColor: colors.limeSoft,
    borderRadius: radius.md,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  timerUrgent: { backgroundColor: colors.dangerSoft },
}));
