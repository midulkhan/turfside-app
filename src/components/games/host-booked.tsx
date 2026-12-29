import { router } from 'expo-router';
import { Check } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import {
  Block,
  CostRow,
  DateTile,
  FieldLabel,
  FormError,
  HowItWorks,
  LEVELS,
  Panel,
  PhoneConsent,
  PillChoice,
  StepperRow,
  TeamNameField,
  usePhoneShare,
} from '@/components/games/bits';
import { Shirts, type Shirt } from '@/components/games/shirts';
import { OPPONENT_SPLITS, playerShare, squadSize, teamShare } from '@/components/match/match-ui';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PressableScale } from '@/components/ui/pressable-scale';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { Text } from '@/components/ui/text';
import { useCreateMatch, useMyMatches } from '@/features/api/queries';
import { ApiError, type Match, type MatchLevel, type MatchType, type MyMatches } from '@/features/api/types';
import { useIdempotency } from '@/features/games/hooks';
import { openGames } from '@/features/games/open-games';
import { sideText } from '@/lib/games';
import { haptic } from '@/lib/haptics';
import { formatTaka } from '@/lib/money';
import { calendarDay, formatDay, formatRange } from '@/lib/time';
import { createStyles } from '@/theme/styles';
import { colors, radius, space } from '@/theme/tokens';

type Booking = MyMatches['bookings'][number];

/**
 * Host a game · From a slot I booked: post one of your paid bookings for players (open spots) or for an
 * opponent team. The API offers the bookings that can be posted (one game time, over an hour away, not
 * posted yet). Shares shown here are previews; the API sets the real ones.
 */
export function HostBooked({ onOpened }: { onOpened: (m: Match) => void }) {
  const q = useMyMatches();
  const [picked, setPicked] = useState<string | null>(null);
  if (q.isError && !q.data) return <ErrorState message={q.error.message} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton height={320} r={radius.lg} />;
  const bookings = q.data.bookings;
  if (!bookings.length)
    return (
      <Card style={styles.empty}>
        <Text variant="h3" align="center">
          No booked slot to post
        </Text>
        <Text variant="body" color={colors.textMuted} align="center">
          Book a turf first, or ask for an opponent without a booking. A slot can be posted up to an hour before kick-off.
        </Text>
        <View style={styles.row}>
          <Button small variant="outline" label="Without a booking" onPress={() => openGames('host', 'open')} />
          <Button small label="Book a turf" onPress={() => router.navigate('/explore')} />
        </View>
      </Card>
    );
  const b = bookings.find((x) => x.id === picked) ?? bookings[0];
  return (
    <>
      <Block title="1. Pick the slot you booked" sub="Paid bookings with one game time, more than an hour away.">
        <View style={styles.list} accessibilityRole="radiogroup">
          {bookings.map((x) => (
            <BookingRow key={x.id} b={x} on={x.id === b.id} onPress={() => setPicked(x.id)} />
          ))}
        </View>
      </Block>
      <Post key={b.id} b={b} onOpened={onOpened} />
    </>
  );
}

function BookingRow({ b, on, onPress }: { b: Booking; on: boolean; onPress: () => void }) {
  const day = calendarDay(b.day, b.start);
  return (
    <PressableScale
      scaleTo={0.985}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      accessibilityLabel={`${b.venue.name}, ${formatDay(day)}, ${formatRange(b.start, b.end)}, ${formatTaka(b.amountPaid)} paid`}
      onPress={() => {
        haptic.select();
        onPress();
      }}
      style={[styles.booking, on && styles.bookingOn]}>
      <DateTile day={day} />
      <View style={styles.flex}>
        <Text variant="bodyStrong">{b.venue.name}</Text>
        <Text variant="label" color={colors.textMuted}>
          {formatRange(b.start, b.end)}, {b.format}
        </Text>
        <Text variant="labelStrong">{formatTaka(b.amountPaid)} paid</Text>
      </View>
      <View style={[styles.tick, on && styles.tickOn]}>{on ? <Check size={15} color={colors.charcoal} strokeWidth={3} /> : null}</View>
    </PressableScale>
  );
}

function Post({ b, onOpened }: { b: Booking; onOpened: (m: Match) => void }) {
  const players = squadSize(b.format);
  const side = Math.floor(players / 2);
  const [type, setType] = useState<MatchType>('players');
  const [spots, setSpots] = useState(Math.min(3, players - 1));
  const [level, setLevel] = useState<MatchLevel>('casual');
  const [teamName, setTeamName] = useState('');
  const [percent, setPercent] = useState<50 | 40 | 30>(50);
  const [err, setErr] = useState<string | null>(null);
  const phone = usePhoneShare();
  const key = useIdempotency();
  const create = useCreateMatch();
  const opp = type === 'opponent';
  const clear = () => setErr(null);

  const send = () => {
    const problem =
      opp && teamName.trim().length < 2
        ? 'Give your team a name.'
        : !phone.agreed
          ? opp
            ? 'Tick the box so the team you accept can call you.'
            : 'Tick the box so the players you accept can call you.'
          : !phone.ok
            ? 'Enter a valid Bangladesh mobile number.'
            : null;
    setErr(problem);
    if (problem) return haptic.error();
    create.mutate(
      {
        key: key.get(),
        bookingId: b.id,
        type,
        level,
        contactPhone: phone.value,
        ...(opp ? { teamName: teamName.trim(), opponentPercent: percent } : { openSpots: spots }),
      },
      {
        onSuccess: (m) => {
          key.done();
          haptic.success();
          onOpened(m);
        },
        onError: (e) => {
          if (!(e instanceof ApiError) || e.code !== 'network') key.done();
          haptic.error();
          setErr(e.message);
        },
      },
    );
  };

  const inN = opp ? side : players - spots;
  const shirts: Shirt[] = Array.from({ length: players }, (_, i) =>
    i < inN
      ? { mark: String(i + 1), label: i === 0 ? 'You' : opp ? 'Your team' : 'Friend', in: true, you: i === 0 }
      : { mark: opp ? '?' : '+', label: opp ? 'Opponent' : 'Open', in: false },
  );
  return (
    <>
      <Panel title="2. What do you need?" sub="Players and opponents are listed in different places.">
        <PillChoice
          lime
          label="What you need"
          options={[
            { value: 'players', label: 'Players for my team' },
            { value: 'opponent', label: 'An opponent team' },
          ]}
          value={type}
          onChange={(t) => {
            setType(t as MatchType);
            clear();
          }}
        />
        {opp ? (
          <>
            <TeamNameField
              label="Your team name"
              value={teamName}
              onChange={(v) => {
                setTeamName(v);
                clear();
              }}
              placeholder="E.g. Badda FC"
            />
            <FieldLabel>The other team pays</FieldLabel>
            <PillChoice
              label="The other team pays"
              options={OPPONENT_SPLITS.map((o) => ({ value: o.percent, label: o.label }))}
              value={percent}
              onChange={(p) => setPercent(p as 50 | 40 | 30)}
            />
          </>
        ) : (
          <StepperRow title="Players you need" sub={spots === 1 ? '1 open spot' : `${spots} open spots`} value={spots} max={players - 1} onChange={setSpots} />
        )}
        <FieldLabel>{opp ? 'Your team’s level' : 'Level'}</FieldLabel>
        <PillChoice label="Level" options={LEVELS} value={level} onChange={(l) => setLevel(l as MatchLevel)} />
        <PhoneConsent phone={phone} onChange={clear} text={(n) => (opp ? `Share ${n} with the captain of the team I accept` : `Share ${n} with the players I accept`)} />
        <CostRow
          title={opp ? 'The other team pays' : 'Each player pays'}
          sub="Paid to you at the turf"
          value={formatTaka(opp ? teamShare(b.amountPaid, percent) : playerShare(b.amountPaid, players))}
        />
        <FormError text={err} />
        <Button label="Open request" onPress={send} loading={create.isPending} />
      </Panel>

      <Block title="Team sheet preview" sub={opp ? sideText(b.format) : `${inN} of ${players} in, ${spots === 1 ? '1 spot' : `${spots} spots`} open`}>
        <Shirts shirts={shirts} label={opp ? 'Your team against an opponent team' : `${inN} of ${players} players are in`} />
      </Block>

      <HowItWorks
        title="How hosting works"
        steps={[
          { title: 'Open a request', body: opp ? 'Teams see it in the Opponents list.' : 'Players see it in the Players list.' },
          { title: 'You choose', body: 'Accept who you want. Nobody joins without you.' },
          { title: 'Play', body: 'They pay their share to you at the turf.' },
        ]}
      />
    </>
  );
}

const styles = createStyles(() => ({
  flex: { flex: 1, minWidth: 0, gap: 2 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space[2], marginTop: space[2] },
  empty: { alignItems: 'center', gap: space[2], paddingVertical: space[6] },
  list: { gap: space[2] },
  booking: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[2],
    paddingRight: space[3],
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  bookingOn: { borderColor: colors.ink, borderWidth: 1.5 },
  tick: { width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  tickOn: { backgroundColor: colors.lime, borderColor: colors.lime },
}));
