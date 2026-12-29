import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Block, DateTile, DotTag, Panel, Summary } from '@/components/games/bits';
import { Button } from '@/components/ui/button';
import { Photo } from '@/components/ui/photo';
import { PressableScale } from '@/components/ui/pressable-scale';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { Text } from '@/components/ui/text';
import { useAnsweredChallenges, useJoinedMatches, useMyChallenges, useMyMatches, useRequests } from '@/features/api/queries';
import type { Challenge, Match, PlayerRequest } from '@/features/api/types';
import { useNow, type useNeedsAnswer } from '@/features/games/hooks';
import { openGames } from '@/features/games/open-games';
import { endMs, kickoffMs, matchSize, plural, rangeText, shortDay, sideText, sportNote } from '@/lib/games';
import { calendarDay, dhakaInstant, formatRangeSpaced, type DayKey } from '@/lib/time';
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
  photo: string | null;
  time: string;
  size: string;
  tag: string;
  dot: 'on' | 'warn' | 'off';
  role: 'Host' | 'Player' | 'Your team';
  roleText: string;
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
    photo: m.venue.photo,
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
            : 'You’re in',
    dot: cancelled ? 'off' : host && looking && !over ? 'warn' : 'on',
    role: host ? 'Host' : opp ? 'Your team' : 'Player',
    roleText: host ? 'Your booking' : opp ? 'Challenge accepted' : plural(spots, 'spot'),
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
    photo: null,
    time: formatRangeSpaced(r.start, r.end),
    size: '',
    tag,
    dot: posted ? (r.status === 'cancelled' ? 'off' : 'on') : r.status === 'paid' ? 'on' : 'off',
    role: posted ? 'Host' : 'Player',
    roleText: posted ? 'Your booking' : 'Asked to join',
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
    photo: c.venue.photo,
    time: rangeText(c.from, c.to),
    size: [sportNote(c.sport), sideText(c.format)].filter(Boolean).join(' · '),
    tag,
    dot: dead ? 'off' : owner && (c.status === 'matched' || pending > 0) ? 'warn' : c.my === 'accepted' ? 'on' : 'off',
    role: owner ? 'Host' : 'Your team',
    roleText: 'Not booked yet',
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
  const next = upcoming[0];

  return (
    <>
      <Block
        title="Needs your answer"
        right={
          owed.count ? (
            <View style={styles.badge}>
              <Text variant="labelStrong" color={colors.charcoal}>
                {owed.count}
              </Text>
            </View>
          ) : null
        }>
        {owed.count === 0 ? (
          <Text variant="label" color={colors.textMuted}>
            Nothing right now. Requests to join your games and challenges to your requests show up here.
          </Text>
        ) : (
          <>
            {owed.games.map(({ m, waiting }) => (
              <OwedRow
                key={m.id}
                venue={m.venue.name}
                text={`${shortDay(calendarDay(m.day, m.start))}, ${formatRangeSpaced(m.start, m.end)} · ${plural(waiting, m.type === 'opponent' ? 'challenge' : 'request')}`}
                onPress={openManage(m.id)}
              />
            ))}
            {owed.challenges.map((c) => (
              <OwedRow
                key={c.id}
                venue={c.venue.name}
                text={`${shortDay(c.day)}, ${rangeText(c.from, c.to)} · ${plural(c.pendingCount ?? 0, 'challenge')}`}
                onPress={openRequest(c.id)}
              />
            ))}
          </>
        )}
      </Block>

      {next ? (
        <Panel title="Next up" sub={`${shortDay(next.day)}, ${next.time} at ${next.venue}.`}>
          <Summary
            rows={[
              ['You’re', next.role === 'Host' ? 'Hosting' : next.role === 'Your team' ? 'Playing with your team' : 'Playing'],
              ['Status', next.tag],
            ]}
          />
          <Button label={next.cta === 'Manage' || next.cta === 'Book' ? next.cta : 'See game'} onPress={next.open} />
        </Panel>
      ) : (
        <Panel title="Next up" sub="No games coming up.">
          <Button label="Find a game" onPress={() => openGames('players')} />
        </Panel>
      )}

      <Block title="Coming up">
        {upcoming.length ? (
          <View style={styles.rows}>
            {upcoming.map((r, i) => (
              <GameRow key={r.key} r={r} first={i === 0} />
            ))}
          </View>
        ) : (
          <>
            <Text variant="label" color={colors.textMuted}>
              You’re not in any upcoming game.
            </Text>
            <View style={styles.pair}>
              <Button small variant="outline" label="Join as a player" onPress={() => openGames('players')} />
              <Button small label="Host a game" onPress={() => openGames('host')} />
            </View>
          </>
        )}
      </Block>

      {past.length ? (
        <Block title="Played and closed">
          <View style={styles.rows}>
            {past.slice(0, shown).map((r, i) => (
              <GameRow key={r.key} r={r} first={i === 0} />
            ))}
          </View>
          {past.length > shown ? <Button small variant="outline" label="Show more" onPress={() => setShown((n) => n + PAST)} /> : null}
        </Block>
      ) : null}
    </>
  );
}

function OwedRow({ venue, text, onPress }: { venue: string; text: string; onPress: () => void }) {
  return (
    <View style={styles.owed}>
      <View style={styles.flex}>
        <Text variant="bodyStrong">{venue}</Text>
        <Text variant="label" color={colors.textMuted}>
          {text}
        </Text>
      </View>
      <Button small label="Answer" onPress={onPress} accessibilityHint={venue} />
    </View>
  );
}

const DOT = () => ({ on: colors.dotOn, warn: colors.dotWarn, off: colors.dotOff });
/** Date and photo, then the words, then the button on its own line: nothing is squeezed or cut. */
function GameRow({ r, first }: { r: Row; first: boolean }) {
  return (
    <PressableScale scaleTo={0.99} onPress={r.open} accessibilityRole="button" accessibilityLabel={`${r.venue}, ${shortDay(r.day)}, ${r.time}. ${r.tag}. ${r.role}`} style={[styles.row, !first && styles.rowLine]}>
      <View style={styles.rowTop}>
        <DateTile day={r.day} />
        {r.photo ? <Photo source={r.photo} style={styles.photo} recyclingKey={r.key} /> : null}
        <View style={styles.flex}>
          <Text variant="labelStrong">{r.role}</Text>
          <Text variant="label" color={colors.textMuted}>
            {r.roleText}
          </Text>
        </View>
      </View>
      <View style={styles.rowText}>
        <Text variant="title">{r.venue}</Text>
        <Text variant="label" color={colors.textMuted}>
          {[r.time, r.size].filter(Boolean).join(', ')}
        </Text>
        <DotTag color={DOT()[r.dot]} text={r.tag} />
      </View>
      <Button small label={r.cta} variant={r.cta === 'Manage' || r.cta === 'Book' ? 'dark' : 'outline'} onPress={r.open} />
    </PressableScale>
  );
}

const styles = createStyles(() => ({
  flex: { flex: 1, minWidth: 0, gap: 2 },
  badge: { minWidth: 30, height: 30, borderRadius: 15, paddingHorizontal: space[2], backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  owed: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  rows: { gap: 0 },
  row: { gap: space[3] },
  rowLine: { marginTop: space[4], paddingTop: space[4], borderTopWidth: 1, borderTopColor: colors.border },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  rowText: { gap: 4 },
  photo: { width: 96, height: 72, borderRadius: radius.md },
}));
