import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Clock3, Share2 } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Share, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AskBar, useAskBar } from '@/components/games/ask-bar';
import {
  Block,
  ConfirmLink,
  ContactButtons,
  CostRow,
  FieldLabel,
  FormError,
  HowItWorks,
  LEVELS,
  Panel,
  PhoneConsent,
  PillChoice,
  POSITIONS,
  StepperRow,
  TeamNameField,
  usePhoneShare,
} from '@/components/games/bits';
import { GameCard } from '@/components/games/game-card';
import { GameHero, HostCard, WhereCard } from '@/components/games/hero';
import { FormScroll } from '@/components/games/host';
import { Shirts } from '@/components/games/shirts';
import { formatPhone } from '@/components/match/contact-row';
import { shareMatchContent } from '@/components/match/match-ui';
import { EntryPass } from '@/components/ticket/entry-pass';
import { Alert } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ScreenHeader } from '@/components/ui/headers';
import { IconButton } from '@/components/ui/icon-button';
import { Skeleton } from '@/components/ui/skeleton';
import { StickyHeader, useScrolled } from '@/components/ui/sticky-header';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Text } from '@/components/ui/text';
import { toast } from '@/components/ui/toast';
import * as api from '@/features/api/client';
import { useJoinMatch, useLeaveMatch, useMatch, useMoreSpots } from '@/features/api/queries';
import { useLiveMatch, useRefreshAt } from '@/features/api/realtime';
import { ApiError, type Match, type MatchLevel, type MatchPosition } from '@/features/api/types';
import { useFocusPoll, useIdempotency, useNow } from '@/features/games/hooks';
import { openGames } from '@/features/games/open-games';
import { useAuthGate } from '@/features/session/auth-gate';
import { useSession } from '@/features/session/session';
import { cap, CLOSE_BEFORE_MS, dateText, endMs, firstName, kickoffMs, kickoffText, levelText, matchSize, plural } from '@/lib/games';
import { haptic } from '@/lib/haptics';
import { formatTaka } from '@/lib/money';
import { calendarDay, dayOfMonth, formatClock, formatRange, formatRangeSpaced, weekday } from '@/lib/time';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';
import { createStyles } from '@/theme/styles';
import { colors, gutter, radius, space } from '@/theme/tokens';

const isIn = (m: Match) => m.my === 'paid' || m.my === 'accepted';

/** What the person typed, kept by the screen itself: signing in half-way (guests) reloads the game, not this. */
function useJoinForm() {
  const [spots, setSpots] = useState(1);
  const [position, setPosition] = useState<MatchPosition>('any');
  const [level, setLevel] = useState<MatchLevel | null>(null);
  const [teamName, setTeamName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const phone = usePhoneShare();
  return { spots, setSpots, position, setPosition, level, setLevel, teamName, setTeamName, err, setErr, phone };
}
type Form = ReturnType<typeof useJoinForm>;

/**
 * A booked game as a player or a guest sees it: the facts, who's in, and the next step (ask to join or
 * challenge, wait, you're in…). The host is sent on to managing it.
 */
export default function GameDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const scrolled = useScrolled();
  const { user } = useSession();
  const now = useNow();
  const form = useJoinForm();
  const bar = useAskBar(scrolled.onScroll);
  const q = useMatch(id);
  const pull = usePullToRefresh(q.refetch);
  const m = q.data;

  // This page is for players. The host (e.g. arriving from a shared link) manages instead.
  useEffect(() => {
    if (m?.my === 'owner') router.replace({ pathname: '/match/[id]', params: { id: m.id } });
  }, [m?.my, m?.id]);

  // Live: the host's answer and other players' requests arrive as they happen, and on a timer too.
  useLiveMatch(id);
  useFocusPoll(20_000, q.refetch);
  // A held spot (yours or someone else's) is released when its window ends.
  useRefreshAt(m?.reservedUntil, q.refetch);

  const show = m && m.my !== 'owner' ? m : null;
  const opp = show?.type === 'opponent';
  const canAsk = !!show && show.status === 'open' && show.spotsLeft > 0 && !isIn(show) && show.my !== 'pending' && kickoffMs(show) - now > CLOSE_BEFORE_MS;
  const gone = q.error instanceof ApiError && q.error.code === 'not_found';

  return (
    <View style={styles.root}>
      <StickyHeader progress={scrolled.progress}>
        <ScreenHeader
          title={opp ? 'Match' : 'Game'}
          right={show ? <IconButton icon={Share2} label="Share game" onPress={() => void Share.share(shareMatchContent(show)).catch(() => {})} /> : undefined}
        />
      </StickyHeader>
      {gone ? (
        <EmptyState
          icon={Clock3}
          title="This game is no longer on"
          body="The host cancelled it or took it down."
          action="See all games"
          onAction={() => openGames('players')}
        />
      ) : q.isError && !m ? (
        <ErrorState message={q.error.message} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <FormScroll
            innerRef={bar.scroller}
            bottom={insets.bottom + (canAsk ? 110 : space[8])}
            onScroll={bar.onScroll}
            refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.ink} />}>
            {show ? <Body m={show} guest={!user} now={now} canAsk={canAsk} form={form} onFormLayout={bar.onFormLayout} /> : <Loading />}
          </FormScroll>
          {canAsk && !bar.reached ? (
            <AskBar
              label={opp ? 'Your team pays' : 'You pay'}
              value={show.share > 0 ? `${formatTaka(show.share)} at the turf` : opp ? 'The host pays the turf' : 'At the turf'}
              cta={opp ? 'Challenge' : 'Ask to join'}
              onPress={bar.toForm}
            />
          ) : null}
        </>
      )}
    </View>
  );
}

function Body({ m, guest, now, canAsk, form, onFormLayout }: { m: Match; guest: boolean; now: number; canAsk: boolean; form: Form; onFormLayout: (y: number) => void }) {
  const opp = m.type === 'opponent';
  const mine = isIn(m);
  const { user } = useSession();
  // Which shirt is yours (the list carries names only; the first is always the host).
  const myShirt = mine && user ? m.faces.findIndex((f, i) => i > 0 && f.name === user.name) : -1;
  // Guests get no names from the API: "the host", never a name.
  const hostName = guest ? '' : (m.faces[0]?.name ?? '');
  const host = firstName(hostName) || 'the host';
  const Host = cap(host);
  const started = now >= kickoffMs(m);
  const ended = now >= endMs(m);
  const open = m.spotsLeft;
  const inN = Math.max(0, m.playersTotal - open);
  const pill = ended ? 'Played' : mine ? 'You’re in' : m.status === 'full' || open === 0 ? 'Full' : m.status === 'paused' ? 'Paused' : opp ? 'Team against team' : 'Open game';
  const title = opp
    ? `${m.teamName ?? 'Host’s team'} vs ${m.opponent?.teamName ?? (mine ? 'your team' : 'your team?')}`
    : open > 0
      ? `${plural(open, 'spot')} open`
      : 'Full squad';
  const pays = opp && m.share === 0 ? 'Nothing, the host pays' : m.share > 0 ? formatTaka(m.share) : 'Agree with the host';
  const when = dateText(m.day, m.start);

  return (
    <>
      <GameHero
        photo={m.venue.photo}
        pill={pill}
        live={!ended && (mine || (m.status === 'open' && open > 0))}
        countdown={kickoffText(m, now)}
        title={title}
        note={opp ? 'A match at' : `${m.title} at`}
        venue={m.venue}
        facts={[
          ['Date', when],
          ['Time', formatRangeSpaced(m.start, m.end)],
          ['Game', `${matchSize(m)}, ${levelText(m.level).toLowerCase()}`],
          [opp ? (mine ? 'Your team pays' : 'Their team pays') : 'Each player pays', pays],
        ]}
      />

      {/* The next step, by where they stand. */}
      {ended ? (
        <Panel title={mine ? 'Played' : 'This game has been played'} sub={`Played ${when}, ${formatClock(m.start)}.`}>
          <Button label="Find your next game" onPress={() => openGames(opp ? 'opponents' : 'players')} />
        </Panel>
      ) : mine ? (
        <GameOn m={m} host={host} started={started} />
      ) : m.my === 'pending' && !started ? (
        <Asked m={m} host={host} />
      ) : canAsk ? (
        <View onLayout={(e) => onFormLayout(e.nativeEvent.layout.y)}>
          <JoinForm m={m} host={host} form={form} />
        </View>
      ) : (
        <Panel
          title={
            m.status === 'full' || open === 0
              ? opp
                ? 'This team has an opponent'
                : 'This game is full'
              : m.status === 'paused'
                ? 'Paused by the host'
                : 'Not taking requests'
          }
          sub={started ? 'It has already kicked off.' : m.status === 'open' && open > 0 ? 'It’s too close to kick-off to join.' : 'Find another game near you.'}>
          <Button label="See all games" onPress={() => openGames(opp ? 'opponents' : 'players')} />
        </Panel>
      )}

      {m.my === 'declined' && canAsk ? (
        <Text variant="label" color={colors.textMuted} align="center">
          {opp ? 'They picked another team last time. You can challenge again while it’s open.' : `${Host} couldn’t fit you in last time. You can ask again while spots are open.`}
        </Text>
      ) : null}

      {!opp ? (
        <Block title="Team sheet" sub={`${inN} of ${m.playersTotal} in, ${open ? `${plural(open, 'spot')} open` : 'the squad is full'}`}>
          <Shirts
            label={`${inN} of ${m.playersTotal} players are in`}
            shirts={Array.from({ length: m.playersTotal }, (_, i) => {
              const f = guest ? undefined : m.faces[i];
              return i < inN
                ? i === myShirt
                  ? { mark: String(i + 1), label: 'You', in: true, you: true }
                  : { mark: String(i + 1), label: f ? firstName(f.name) : i === 0 ? 'Host' : 'Player', in: true }
                : { mark: '+', label: 'Open', in: false };
            })}
          />
        </Block>
      ) : null}

      <HostCard
        name={hostName || 'Host'}
        avatar={guest ? null : (m.faces[0]?.avatar ?? null)}
        title={hostName ? `${host} is hosting` : 'The host'}
        text={opp ? `${m.teamName ?? 'Their team'} booked the turf${m.opponent ? '' : ' and wants a team to play'}` : open > 0 ? 'Booked the turf and is looking for players' : 'Booked the turf'}
      />

      <HowItWorks
        steps={[
          opp
            ? { title: 'Challenge them', body: 'Name your team. It costs nothing now.' }
            : { title: 'Ask to join', body: 'Pick your spots. It costs nothing now.' },
          { title: `${Host} accepts`, body: `You get their number${opp ? '' : ' and your entry pass'}.` },
          {
            title: 'Play and pay',
            body: opp && m.share === 0 ? `${Host} pays the turf.` : m.share > 0 ? `Pay ${formatTaka(m.share)} ${opp ? 'as a team' : 'a spot'} to ${host} at the turf.` : `Pay ${host} at the turf.`,
          },
        ]}
      />
      <WhereCard venue={m.venue} />
      <MoreGames m={m} now={now} />
    </>
  );
}

// ── Ask to join / challenge ────────────────────────────────────────────────

function JoinForm({ m, host, form }: { m: Match; host: string; form: Form }) {
  const { requireAuth } = useAuthGate();
  const join = useJoinMatch();
  const key = useIdempotency();
  const opp = m.type === 'opponent';
  const side = Math.max(1, Math.floor(m.playersTotal / 2));
  // Never ask for more than is open (others may have just taken some).
  const spots = Math.min(form.spots, Math.max(1, m.spotsLeft));
  const level = form.level ?? (opp ? m.level : 'casual');
  const cost = opp ? m.share : m.share * spots;
  const { phone, setErr } = form;
  const clear = () => setErr(null);

  const send = () => {
    clear();
    // Guests sign in first; everything they entered stays here, and they send it once they're back.
    if (!requireAuth(opp ? 'Sign in to challenge this team' : 'Sign in to ask to join', () => {})) return;
    const problem =
      opp && form.teamName.trim().length < 2
        ? 'Give your team a name.'
        : !phone.agreed
          ? `Tick the box so ${host} can call you.`
          : !phone.ok
            ? 'Enter a valid Bangladesh mobile number.'
            : null;
    if (problem) {
      haptic.error();
      return setErr(problem);
    }
    join.mutate(
      {
        id: m.id,
        key: key.get(),
        level,
        contactPhone: phone.value,
        ...(opp ? { position: 'any', spots: 1, teamName: form.teamName.trim(), teamSize: side } : { position: form.position, spots }),
      },
      {
        onSuccess: () => {
          key.done();
          haptic.success();
          toast(opp ? `Challenge sent. ${cap(host)} will reply soon.` : 'Request sent. The host will reply soon.');
        },
        onError: (e) => {
          if (!(e instanceof ApiError) || e.code !== 'network') key.done();
          haptic.error();
          setErr(e.message);
        },
      },
    );
  };

  return (
    <Panel title={opp ? `Challenge ${m.teamName ?? 'this team'}` : 'Ask to join'} sub={`${cap(host)} picks who plays. We tell you as soon as they answer.`}>
      {opp ? (
        <View style={styles.gap2}>
          <TeamNameField
            label="Your team name"
            value={form.teamName}
            onChange={(v) => {
              form.setTeamName(v);
              clear();
            }}
            placeholder="E.g. Uttara Kings"
          />
          <Text variant="label" color={colors.textOnDarkMuted}>
            You bring {plural(side, 'player')}, {matchSize(m)}.
          </Text>
        </View>
      ) : (
        <>
          <StepperRow
            title="Spots"
            sub={spots === 1 ? 'Just you' : `You and ${plural(spots - 1, 'friend')}`}
            value={spots}
            max={Math.max(1, m.spotsLeft)}
            onChange={form.setSpots}
          />
          <FieldLabel>Where do you play?</FieldLabel>
          <PillChoice label="Where do you play?" options={POSITIONS} value={form.position} onChange={(p) => form.setPosition(p as MatchPosition)} />
        </>
      )}
      <FieldLabel>{opp ? 'Your team’s level' : 'Your level'}</FieldLabel>
      <PillChoice label="Level" options={LEVELS} value={level} onChange={(l) => form.setLevel(l as MatchLevel)} />
      <PhoneConsent phone={phone} onChange={clear} text={(n) => `Share ${n} with ${host} if they accept ${opp ? 'my team' : 'me'}`} />
      <CostRow
        title={opp ? 'Your team pays' : 'You pay'}
        sub={opp && cost === 0 ? 'The host pays the turf' : `Cash or bKash, to ${host} at the turf`}
        value={cost > 0 ? formatTaka(cost) : opp ? 'Free' : '–'}
      />
      <FormError text={form.err} />
      <Button label={opp ? 'Send challenge' : spots > 1 ? `Ask for ${spots} spots` : 'Ask to join'} onPress={send} loading={join.isPending} />
    </Panel>
  );
}

function useLeave(m: Match, done: string) {
  const leave = useLeaveMatch();
  return {
    busy: leave.isPending,
    go: () => leave.mutate(m.id, { onSuccess: () => toast(done), onError: (e) => Alert.alert('Couldn’t update this game', e.message) }),
  };
}

function Asked({ m, host }: { m: Match; host: string }) {
  const opp = m.type === 'opponent';
  const leave = useLeave(m, opp ? 'Challenge taken back.' : 'Request cancelled.');
  return (
    <Panel
      icon={Clock3}
      title={opp ? 'Challenge sent' : 'Request sent'}
      sub={`${opp ? 'You challenged them' : `You asked for ${plural(m.mySpots ?? 1, 'spot')}`}. We tell you as soon as ${host} answers.`}>
      <ConfirmLink
        label={opp ? 'Withdraw challenge' : 'Cancel request'}
        question={opp ? 'Take your challenge back?' : 'Take back your request?'}
        body="You can ask again later while it’s open."
        keep="Keep it"
        yes="Yes, cancel"
        busy={leave.busy}
        onYes={leave.go}
      />
    </Panel>
  );
}

/** You're in: when, what you pay and to whom, how to reach the host, your pass, and a way out until kick-off. */
function GameOn({ m, host, started }: { m: Match; host: string; started: boolean }) {
  const opp = m.type === 'opponent';
  const cost = opp ? m.share : m.share * (m.mySpots ?? 1);
  const leave = useLeave(m, 'Done. The host has been told.');
  const day = calendarDay(m.day, m.start);
  return (
    <>
      <Card tone="lime" style={styles.in}>
        <Text variant="h2" color={colors.charcoal}>
          You’re in
        </Text>
        <Text variant="body" color={colors.charcoal}>
          {started ? 'Playing now.' : `See you at ${formatClock(m.start)}.`} {cost > 0 ? `Pay ${formatTaka(cost)} to ${host} at the turf.` : opp ? `${cap(host)} pays the turf.` : `Pay ${host} at the turf.`}
        </Text>
        {m.host?.phone && !started ? (
          <>
            <Text variant="labelStrong" color={colors.charcoal} selectable>
              {m.host.name}
              {'\n'}
              {formatPhone(m.host.phone)}
            </Text>
            <ContactButtons on="lime" name={firstName(m.host.name) || 'host'} phone={m.host.phone} />
          </>
        ) : null}
        {!started ? (
          <ConfirmLink
            on="lime"
            label={opp ? 'Pull out of this match' : 'I can’t make it'}
            question={opp ? 'Pull your team out?' : 'Give up your spot?'}
            body={opp ? 'The host is told and can pick another team.' : 'The host is told and someone else can take it.'}
            keep={opp ? 'Stay in' : 'Keep my spot'}
            yes={opp ? 'Yes, pull out' : 'Yes, leave'}
            busy={leave.busy}
            onYes={leave.go}
          />
        ) : null}
      </Card>
      {/* The host's own entry pass gets you in too. */}
      {m.pass?.passToken ? (
        <EntryPass
          framed
          code={m.pass.code}
          passToken={m.pass.passToken}
          title={m.venue.name}
          subtitle={`${weekday(day)} ${dayOfMonth(day)} · ${formatRange(m.start, m.end)}`}
        />
      ) : null}
      {m.my === 'paid' && !opp && !started ? <MoreSpots m={m} host={host} /> : null}
    </>
  );
}

/** In already: ask for more of the open spots. The host answers; accepted spots are added to yours (2 + 2 = 4). */
function MoreSpots({ m, host }: { m: Match; host: string }) {
  const more = useMoreSpots();
  const [n, setN] = useState(1);
  const have = m.mySpots ?? 1;
  const asked = m.myExtraSpots ?? 0;
  const count = Math.min(n, Math.max(1, m.spotsLeft));
  const fail = (e: Error) => Alert.alert('Couldn’t send that', e.message);
  if (asked > 0)
    return (
      <Block title={`Asked for ${asked} more ${asked === 1 ? 'spot' : 'spots'}`} sub={`You have ${plural(have, 'spot')} now. We tell you as soon as ${host} answers.`}>
        <Button small variant="outline" label="Cancel request" loading={more.isPending} onPress={() => more.mutate({ id: m.id, spots: 0 }, { onError: fail })} />
      </Block>
    );
  if (m.status !== 'open' || m.spotsLeft <= 0) return null;
  return (
    <Block>
      <StepperRow light title="Bringing more friends?" sub={`You have ${plural(have, 'spot')} · ${m.spotsLeft} still open`} value={count} max={m.spotsLeft} onChange={setN} />
      <Button
        small
        label={`Ask for ${count} more${m.share > 0 ? ` · ${formatTaka(m.share * count)}` : ''}`}
        loading={more.isPending}
        onPress={() =>
          more.mutate(
            { id: m.id, spots: count },
            {
              onSuccess: () => {
                haptic.success();
                setN(1);
                toast('Request sent. The host will reply soon.');
              },
              onError: fail,
            },
          )
        }
      />
    </Block>
  );
}

function MoreGames({ m, now }: { m: Match; now: number }) {
  const type = m.type ?? 'players';
  const { user } = useSession();
  const q = useQuery({
    queryKey: ['matches', 'more', type, user?.id ?? 'guest'],
    queryFn: ({ signal }) => api.getMatches({ type }, 0, signal).then((p) => p.items),
    staleTime: 60_000,
    gcTime: 5 * 60_000,
  });
  const list = useMemo(
    () => q.data?.filter((x) => x.id !== m.id && x.my !== 'owner' && x.status === 'open' && kickoffMs(x) - now > CLOSE_BEFORE_MS).slice(0, 6) ?? [],
    [q.data, m.id, now],
  );
  if (!list.length) return null;
  return (
    <View style={styles.more}>
      <Text variant="h3">
        {type === 'opponent' ? 'More teams to play' : 'More games to join'}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.moreRow}>
        {list.map((x) => (
          <View key={x.id} style={styles.moreCard}>
            <GameCard x={{ kind: 'match', id: x.id, at: kickoffMs(x), m: x }} />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function Loading() {
  return (
    <>
      <Skeleton height={330} r={radius.xl} />
      <Skeleton height={380} r={radius.xl} />
      <Skeleton height={90} r={radius.lg} />
    </>
  );
}

const styles = createStyles(() => ({
  root: { flex: 1, backgroundColor: colors.bg },
  gap2: { gap: space[2] },
  in: { gap: space[3], borderRadius: radius.xl, padding: space[5] },
  more: { gap: space[3], marginTop: space[2] },
  // The row runs to the screen's edges; its first card lines up with the page.
  moreRow: { gap: space[3], paddingRight: gutter },
  moreCard: { width: 290 },
}));
