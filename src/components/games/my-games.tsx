import { router } from 'expo-router';
import { ChevronRight, Trophy } from 'lucide-react-native';
import { useMemo, useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PressableScale } from '@/components/ui/pressable-scale';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { Text } from '@/components/ui/text';
import { useAnsweredChallenges, useJoinedMatches, useMyChallenges, useMyMatches, useRequests } from '@/features/api/queries';
import type { Challenge, Match, PlayerRequest } from '@/features/api/types';
import { useNow, type useNeedsAnswer } from '@/features/games/hooks';
import { openGames } from '@/features/games/open-games';
import { endMs, kickoffMs, matchSize, plural, rangeText, shortDay, sideText, sportNote, untilText } from '@/lib/games';
import { calendarDay, dayOfMonth, dhakaInstant, formatDay, formatRangeSpaced, weekday, type DayKey } from '@/lib/time';
import { createStyles } from '@/theme/styles';
import { colors, radius, space } from '@/theme/tokens';

type Row = {
  key: string;
  at: number;
  /** Over at (ms): past this it moves to Played and closed. */
  endAt: number;
  /** Closed whatever the time (cancelled, not accepted…). */
  closed: boolean;
  day: DayKey;
  venue: string;
  time: string;
  size: string;
  tag: string;
  dot: 'on' | 'warn' | 'off';
  role: 'Host' | 'Player' | 'Your team';
  cta: 'Manage' | 'Book' | 'See game' | 'See request';
  open: () => void;
};
const PAST = 8;

const openGame = (id: string) => () => router.push({ pathname: '/game/[id]', params: { id } });
const openManage = (id: string) => () => router.push({ pathname: '/match/[id]', params: { id } });
const openRequest = (id: string) => () => router.push({ pathname: '/challenge/[id]', params: { id } });

/** A booked game you host or are confirmed in. */
function gameRow(m: Match, host: boolean, now: number): Row {
  const opp = m.type === 'opponent';
  const cancelled = m.status === 'cancelled';
  const over = endMs(m) <= now;
  const looking = opp ? !m.opponent : m.spotsLeft > 0;
  const spots = m.mySpots ?? 1;
  return {
    key: m.id,
    at: kickoffMs(m),
    endAt: endMs(m),
    closed: cancelled,
    day: calendarDay(m.day, m.start),
    venue: m.venue.name,
    time: formatRangeSpaced(m.start, m.end),
    size: matchSize(m),
    tag: cancelled
      ? 'Cancelled'
      : over
        ? 'Played'
        : host
          ? opp
            ? m.opponent
              ? `vs ${m.opponent.teamName}`
              : 'Looking for an opponent'
            : m.spotsLeft > 0
              ? `${plural(m.spotsLeft, 'player')} needed`
              : 'Squad full'
          : opp
            ? `vs ${m.teamName ?? 'the host’s team'}`
            : spots > 1
              ? `You’re in · ${spots} spots`
              : 'You’re in',
    dot: cancelled ? 'off' : host && looking && !over ? 'warn' : 'on',
    role: host ? 'Host' : opp ? 'Your team' : 'Player',
    cta: host ? 'Manage' : 'See game',
    open: host ? openManage(m.id) : openGame(m.id),
  };
}

const REQUEST_TAG: Partial<Record<PlayerRequest['status'], string>> = {
  pending: 'Waiting for the host',
  paid: 'Played',
  declined: 'Not accepted',
  withdrawn: 'You left',
  expired: 'Not confirmed',
};
/** From your history: past games you hosted, and requests still waiting or not taken. */
function historyRow(r: PlayerRequest): Row | null {
  const posted = r.kind === 'posted';
  const tag = posted ? (r.status === 'cancelled' ? 'Cancelled' : 'Hosted') : REQUEST_TAG[r.status];
  if (!tag) return null;
  return {
    key: r.id,
    at: kickoffMs(r),
    endAt: endMs(r),
    closed: posted ? r.status === 'cancelled' : r.status !== 'pending' && r.status !== 'paid',
    day: calendarDay(r.day, r.start),
    venue: r.venueName,
    time: formatRangeSpaced(r.start, r.end),
    size: '',
    tag,
    dot: posted ? (r.status === 'cancelled' ? 'off' : 'on') : r.status === 'paid' ? 'on' : 'off',
    role: posted ? 'Host' : 'Player',
    cta: r.status === 'pending' ? 'See request' : 'See game',
    open: posted ? openManage(r.id) : openGame(r.id),
  };
}

/** A request without a booking: yours, or one you challenged. Booked ones are games (above) for the two teams. */
function challengeRow(c: Challenge): Row | null {
  const owner = c.my === 'owner';
  if (c.status === 'booked' && (owner || c.my === 'accepted')) return null;
  const pending = c.pendingCount ?? 0;
  const dead = c.status === 'cancelled' || c.status === 'expired';
  const tag =
    c.status === 'cancelled'
      ? 'Cancelled'
      : c.status === 'expired'
        ? owner
          ? 'Expired, not booked'
          : 'Expired'
        : owner
          ? c.status === 'matched'
            ? `vs ${c.opponent?.teamName ?? 'a team'}, book your time`
            : pending > 0
              ? `${plural(pending, 'challenge')} waiting`
              : 'Waiting for challenges'
          : c.my === 'accepted'
            ? `vs ${c.teamName}, host books next`
            : c.my === 'pending' && c.status === 'open'
              ? 'Waiting for the host'
              : c.my === 'withdrawn'
                ? 'Taken back'
                : 'Not accepted';
  return {
    key: c.id,
    at: dhakaInstant(c.day, c.from),
    endAt: dhakaInstant(c.day, c.lastStart),
    closed: dead || tag === 'Taken back' || tag === 'Not accepted',
    day: c.day,
    venue: c.venue.name,
    time: rangeText(c.from, c.to),
    size: [sportNote(c.sport), sideText(c.format), dead ? '' : 'not\u00A0booked\u00A0yet'].filter(Boolean).join(' · '),
    tag,
    dot: dead ? 'off' : owner && (c.status === 'matched' || pending > 0) ? 'warn' : c.my === 'accepted' ? 'on' : 'off',
    role: owner ? 'Host' : 'Your team',
    cta: owner && !dead ? (c.status === 'matched' ? 'Book' : 'Manage') : 'See request',
    open: openRequest(c.id),
  };
}

/**
 * My games: what needs your answer, what's coming up, and what's played or closed. One row per game:
 * games first, then your history, then requests without a booking.
 */
export function MyGames({ owed }: { owed: ReturnType<typeof useNeedsAnswer> }) {
  const now = useNow();
  const hosting = useMyMatches();
  const joined = useJoinedMatches();
  const history = useRequests();
  const mine = useMyChallenges();
  const answered = useAnsweredChallenges();
  const [shown, setShown] = useState(PAST);
  const all = [hosting, joined, history, mine, answered];
  const failed = all.find((q) => q.isError && !q.data);

  const rows = useMemo(() => {
    if (!hosting.data || !joined.data || !history.data || !mine.data || !answered.data) return null;
    const out = new Map<string, Row>();
    const add = (r: Row | null) => r && !out.has(r.key) && out.set(r.key, r);
    hosting.data.matches.forEach((m) => add(gameRow(m, true, now)));
    joined.data.forEach((m) => add(gameRow(m, m.my === 'owner', now)));
    history.data.forEach((r) => add(historyRow(r)));
    [...mine.data, ...answered.data].forEach((c) => add(challengeRow(c)));
    return [...out.values()];
  }, [hosting.data, joined.data, history.data, mine.data, answered.data, now]);

  if (failed) return <ErrorState message={`Couldn’t load your games. ${failed.error?.message ?? ''}`} onRetry={() => all.forEach((q) => void q.refetch())} />;
  if (!rows)
    return (
      <>
        <Skeleton height={150} r={radius.lg} />
        <Skeleton height={190} r={radius.xl} />
        <Skeleton height={300} r={radius.lg} />
      </>
    );
  const done = (r: Row) => r.closed || r.endAt <= now;
  const upcoming = rows.filter((r) => !done(r)).sort((a, b) => a.at - b.at);
  const past = rows.filter(done).sort((a, b) => b.at - a.at);
  // The soonest one has its own card, so the list starts after it.
  const [next, ...later] = upcoming;

  return (
    <>
      {owed.count ? (
        <Section title="Needs your answer" count={owed.count}>
          {owed.games.map(({ m, waiting }, i) => (
            <OwedRow
              key={m.id}
              first={i === 0}
              venue={m.venue.name}
              text={`${shortDay(calendarDay(m.day, m.start))}, ${formatRangeSpaced(m.start, m.end)}`}
              waiting={plural(waiting, m.type === 'opponent' ? 'challenge' : 'request')}
              onPress={openManage(m.id)}
            />
          ))}
          {owed.challenges.map((c, i) => (
            <OwedRow
              key={c.id}
              first={!owed.games.length && i === 0}
              venue={c.venue.name}
              text={`${shortDay(c.day)}, ${rangeText(c.from, c.to)}`}
              waiting={plural(c.pendingCount ?? 0, 'challenge')}
              onPress={openRequest(c.id)}
            />
          ))}
        </Section>
      ) : null}

      {next ? <NextUp r={next} now={now} /> : <NothingYet />}

      {later.length ? (
        <Section title="Coming up">
          {later.map((r, i) => (
            <GameRow key={r.key} r={r} first={i === 0} />
          ))}
        </Section>
      ) : null}

      {past.length ? (
        <Section title="Played and closed">
          {past.slice(0, shown).map((r, i) => (
            <GameRow key={r.key} r={r} first={i === 0} past />
          ))}
          {past.length > shown ? (
            <PressableScale accessibilityRole="button" onPress={() => setShown((n) => n + PAST)} style={[styles.more, styles.line]}>
              <Text variant="labelStrong">Show more</Text>
            </PressableScale>
          ) : null}
        </Section>
      ) : null}
    </>
  );
}

/** A heading on the page and one card of rows under it. */
function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.head}>
        <Text variant="title" accessibilityRole="header">
          {title}
        </Text>
        {count ? (
          <View style={styles.badge}>
            <Text variant="caption" color={colors.charcoal} style={styles.badgeText}>
              {count}
            </Text>
          </View>
        ) : null}
      </View>
      <Card padded={false} style={styles.list}>
        {children}
      </Card>
    </View>
  );
}

/** The soonest game, on the dark card: where, when, how it stands, and the one thing to do. */
function NextUp({ r, now }: { r: Row; now: number }) {
  return (
    <PressableScale scaleTo={0.985} onPress={r.open} accessibilityRole="button" accessibilityLabel={`Next up: ${r.venue}, ${shortDay(r.day)}, ${r.time}. ${statusOf(r)}`} style={styles.next}>
      <View style={styles.nextTop}>
        <Text variant="overline" color={colors.lime}>
          NEXT UP
        </Text>
        <View style={styles.until}>
          <Text variant="caption" color={colors.textOnDark}>
            {r.at > now ? untilText(r.at - now) : 'Now'}
          </Text>
        </View>
      </View>
      <View style={styles.nextText}>
        <Text variant="h2" color={colors.textOnDark}>
          {r.venue}
        </Text>
        <Text variant="label" color={colors.textOnDarkMuted}>
          {[shortDay(r.day), r.time, r.size].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <View style={styles.nextFoot}>
        <View style={styles.status}>
          <View style={[styles.dot, { backgroundColor: DOT()[r.dot] }]} />
          <Text variant="labelStrong" color={colors.textOnDark} style={styles.shrink}>
            {statusOf(r)}
          </Text>
        </View>
        <Button small label={r.cta} onPress={r.open} />
      </View>
    </PressableScale>
  );
}

function NothingYet() {
  return (
    <Card style={styles.empty}>
      <View style={styles.emptyIcon}>
        <Trophy size={22} color={colors.charcoal} strokeWidth={2} />
      </View>
      <View style={styles.emptyText}>
        <Text variant="h3" align="center">
          No games coming up
        </Text>
        <Text variant="label" color={colors.textMuted} align="center">
          Join a team that needs players, or host your own game.
        </Text>
      </View>
      <View style={styles.pair}>
        <Button small variant="outline" label="Find a game" onPress={() => openGames('players')} />
        <Button small label="Host a game" onPress={() => openGames('host')} />
      </View>
    </Card>
  );
}

function OwedRow({ venue, text, waiting, first, onPress }: { venue: string; text: string; waiting: string; first: boolean; onPress: () => void }) {
  return (
    <View style={[styles.row, !first && styles.line]}>
      <View style={styles.text}>
        <Text variant="bodyStrong">{venue}</Text>
        <Text variant="label" color={colors.textMuted}>
          {text}
        </Text>
        <Status dot="warn" text={waiting} />
      </View>
      <Button small label="Answer" onPress={onPress} accessibilityHint={venue} />
    </View>
  );
}

const DOT = () => ({ on: colors.dotOn, warn: colors.dotWarn, off: colors.dotOff });
/** "Hosting · 2 players needed", "You’re in · 2 spots", "vs Badda FC". */
const statusOf = (r: Row) => (r.role === 'Host' && !r.closed && r.tag !== 'Played' && r.tag !== 'Hosted' ? `Hosting · ${r.tag}` : r.tag);

function Status({ dot, text, quiet }: { dot: Row['dot']; text: string; quiet?: boolean }) {
  return (
    <View style={styles.status}>
      <View style={[styles.dot, { backgroundColor: DOT()[dot] }]} />
      <Text variant="caption" color={quiet ? colors.textMuted : colors.text} style={styles.shrink}>
        {text}
      </Text>
    </View>
  );
}

/** One line per game: the date, the turf with its time and status, and an arrow. The whole row opens it. */
function GameRow({ r, first, past }: { r: Row; first: boolean; past?: boolean }) {
  const day = formatDay(r.day, { year: false }).split(' ')[2];
  return (
    <PressableScale
      scaleTo={0.985}
      onPress={r.open}
      accessibilityRole="button"
      accessibilityLabel={`${r.venue}, ${shortDay(r.day)}, ${r.time}. ${statusOf(r)}`}
      style={[styles.row, !first && styles.line]}>
      <View style={styles.date}>
        <Text variant="title" color={past ? colors.textMuted : colors.text} style={styles.dateNo}>
          {dayOfMonth(r.day)}
        </Text>
        <Text variant="caption" color={colors.textMuted} style={styles.dateMonth}>
          {day}
        </Text>
      </View>
      <View style={styles.text}>
        <Text variant="bodyStrong">{r.venue}</Text>
        <Text variant="label" color={colors.textMuted}>
          {[`${weekday(r.day)}, ${r.time}`, r.size].filter(Boolean).join(' · ')}
        </Text>
        <Status dot={r.dot} text={statusOf(r)} quiet={past} />
      </View>
      {r.cta === 'Book' && !past ? <Button small variant="dark" label="Book" onPress={r.open} accessibilityHint={r.venue} /> : <ChevronRight size={18} color={colors.textSubtle} strokeWidth={2} />}
    </PressableScale>
  );
}

const styles = createStyles(() => ({
  shrink: { flexShrink: 1 },
  section: { gap: space[3] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  badge: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontFamily: 'Geist_700Bold' },
  list: { paddingHorizontal: space[4] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingVertical: space[4] },
  line: { borderTopWidth: 1, borderTopColor: colors.border },
  text: { flex: 1, minWidth: 0, gap: 3 },
  date: { width: 48, minHeight: 52, borderRadius: radius.md, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  dateNo: { lineHeight: 21 },
  dateMonth: { lineHeight: 15 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  more: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  next: { borderRadius: radius.xl, backgroundColor: colors.inverse, padding: space[5], gap: space[4] },
  nextTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space[3] },
  until: { minHeight: 26, justifyContent: 'center', paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: colors.borderOnDark },
  nextText: { gap: space[1] },
  nextFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space[3], paddingTop: space[4], borderTopWidth: 1, borderTopColor: colors.borderOnDark },
  empty: { alignItems: 'center', gap: space[4], paddingVertical: space[6] },
  emptyIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  emptyText: { gap: space[1] },
  pair: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space[2] },
}));
