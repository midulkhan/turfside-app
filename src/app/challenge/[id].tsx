import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Clock3, Check } from 'lucide-react-native';
import { useState } from 'react';
import { RefreshControl, View } from 'react-native';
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
  StepperRow,
  TeamNameField,
  usePhoneShare,
} from '@/components/games/bits';
import { GameHero, HostCard } from '@/components/games/hero';
import { FormScroll } from '@/components/games/host';
import { formatPhone } from '@/components/match/contact-row';
import { Alert } from '@/components/ui/dialog';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ScreenHeader } from '@/components/ui/headers';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { StickyHeader, useScrolled } from '@/components/ui/sticky-header';
import { Text } from '@/components/ui/text';
import { toast } from '@/components/ui/toast';
import * as api from '@/features/api/client';
import { markSlots, qk, useChallenge, useChallengeActions, useChallengeAnswers, useLinkChallenge, useMyMatches } from '@/features/api/queries';
import { ApiError, type Challenge, type ChallengeAnswer, type MatchLevel, type Slot } from '@/features/api/types';
import { useFocusPoll, useIdempotency, useNow } from '@/features/games/hooks';
import { openGames } from '@/features/games/open-games';
import { useAuthGate } from '@/features/session/auth-gate';
import { useSession } from '@/features/session/session';
import { cap, dateText, fitsRequest, firstName, gameText, levelText, plural, rangeText, savePendingLink, shortDay, untilText } from '@/lib/games';
import { haptic } from '@/lib/haptics';
import { formatTaka } from '@/lib/money';
import { dhakaInstant, formatRangeSpaced } from '@/lib/time';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';
import { createStyles } from '@/theme/styles';
import { colors, radius, space } from '@/theme/tokens';

/** What a team typed, kept by the screen: signing in half-way (guests) reloads the request, not this. */
function useChallengeForm() {
  const [teamName, setTeamName] = useState('');
  const [size, setSize] = useState<number | null>(null); // null = a full side
  const [level, setLevel] = useState<MatchLevel | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const phone = usePhoneShare();
  return { teamName, setTeamName, size, setSize, level, setLevel, err, setErr, phone };
}
type Form = ReturnType<typeof useChallengeForm>;

/**
 * An opponent request without a booking. Teams challenge it; the host accepts one, books a session that
 * starts in the range, and it becomes a booked game. There is no realtime event for these: it refreshes
 * every 20 s while in front.
 */
export default function ChallengeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const scrolled = useScrolled();
  const qc = useQueryClient();
  const { user } = useSession();
  const now = useNow();
  const form = useChallengeForm();
  const bar = useAskBar(scrolled.onScroll);
  const q = useChallenge(id);
  // The request and the teams that challenged it, together.
  const refresh = () => qc.invalidateQueries({ queryKey: qk.challenge(id) });
  useFocusPoll(20_000, () => void refresh());
  const pull = usePullToRefresh(refresh);
  const c = q.data;
  const canChallenge = !!c && c.my !== 'owner' && (c.my === 'none' || c.my === 'withdrawn') && c.open && c.closesAt > now;
  const gone = q.error instanceof ApiError && q.error.code === 'not_found';

  return (
    <View style={styles.root}>
      <StickyHeader progress={scrolled.progress}>
        <ScreenHeader title="Challenge request" />
      </StickyHeader>
      {gone ? (
        <EmptyState
          icon={Clock3}
          title="This request is no longer available"
          body="The host cancelled it."
          action="See other teams"
          onAction={() => openGames('opponents')}
        />
      ) : q.isError && !c ? (
        <ErrorState message={q.error.message} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <FormScroll
            innerRef={bar.scroller}
            bottom={insets.bottom + (canChallenge ? 110 : space[8])}
            onScroll={bar.onScroll}
            refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.ink} />}>
            {c ? (
              <Body c={c} guest={!user} now={now} canChallenge={canChallenge} form={form} onFormLayout={bar.onFormLayout} />
            ) : (
              <>
                <Skeleton height={330} r={radius.xl} />
                <Skeleton height={360} r={radius.xl} />
              </>
            )}
          </FormScroll>
          {canChallenge && !bar.reached ? (
            <AskBar label="Your team pays" value={c.opponentPercent > 0 ? 'Half, at the turf' : 'Nothing'} cta="Challenge" onPress={bar.toForm} />
          ) : null}
        </>
      )}
    </View>
  );
}

function Body({ c, guest, now, canChallenge, form, onFormLayout }: { c: Challenge; guest: boolean; now: number; canChallenge: boolean; form: Form; onFormLayout: (y: number) => void }) {
  const owner = c.my === 'owner';
  const host = guest ? 'the host' : firstName(c.host.name) || 'the host';
  const Host = cap(host);
  const dead = c.status === 'cancelled' || c.status === 'expired';
  const last = dhakaInstant(c.day, c.lastStart);
  const pill =
    c.status === 'cancelled'
      ? 'Cancelled'
      : c.status === 'expired'
        ? 'Expired'
        : c.status === 'booked'
          ? 'Booked'
          : c.status === 'matched'
            ? owner
              ? 'Opponent found'
              : c.my === 'accepted'
                ? 'You’re playing'
                : 'Has an opponent'
            : owner
              ? 'You’re hosting'
              : c.my === 'pending'
                ? 'Challenge sent'
                : 'Wants a match';
  const live = c.status === 'open' || c.status === 'matched';
  return (
    <>
      <GameHero
        photo={c.venue.photo ?? require('@/assets/photos/sports-night.webp')}
        pill={pill}
        live={!dead}
        countdown={live && last > now ? `Last kick-off ${untilText(last - now)}` : null}
        title={c.opponent ? `${c.teamName} vs ${c.opponent.teamName}` : `${c.teamName} wants a match`}
        note={c.status === 'booked' ? 'At' : 'Not booked yet · at'}
        venue={c.venue}
        facts={[
          ['Date', dateText(c.day, c.from)],
          ['Time', rangeText(c.from, c.to)],
          ['Game', `${gameText(c.sport, c.format)}, ${levelText(c.level).toLowerCase()}`],
          ['Turf cost', c.opponentPercent > 0 ? 'Split in half' : 'The host pays'],
        ]}
      />

      {owner ? <HostSide c={c} /> : <TeamSide c={c} host={host} canChallenge={canChallenge} form={form} onFormLayout={onFormLayout} />}

      {live ? <Sessions c={c} /> : null}

      <HostCard
        name={guest ? 'Host' : c.host.name}
        avatar={c.host.avatar}
        title={owner ? 'You’re hosting' : guest ? 'The host' : `${host} is hosting`}
        text={`${c.teamName}, ${gameText(c.sport, c.format)}, ${levelText(c.level).toLowerCase()}`}
      />
      <HowItWorks
        steps={[
          { title: 'Challenge', body: 'Teams send a challenge with their name and size.' },
          { title: owner ? 'You accept one' : `${Host} accepts one`, body: 'The two captains get each other’s number.' },
          {
            title: owner ? 'You book a time' : 'They book a time',
            body: `A session in the range. ${c.opponentPercent > 0 ? 'The other team pays half at the turf.' : owner ? 'You pay the turf.' : 'The host pays the turf.'}`,
          },
        ]}
      />
    </>
  );
}

const openGame = (matchId: string) => router.push({ pathname: '/game/[id]', params: { id: matchId } });
const failed = (title: string) => (e: Error) => {
  haptic.error();
  Alert.alert(title, e.message);
};

function BookedCard({ text, matchId }: { text: string; matchId: string | null }) {
  return (
    <Card tone="lime" style={styles.lime}>
      <Text variant="h2" color={colors.charcoal}>
        Game on
      </Text>
      <Text variant="body" color={colors.charcoal}>
        {text}
      </Text>
      {matchId ? <Button variant="dark" label="Open the game" onPress={() => openGame(matchId)} /> : null}
    </Card>
  );
}

// ── Sessions in the range (live, never cached) ─────────────────────────────

function Sessions({ c }: { c: Challenge }) {
  const qc = useQueryClient();
  const key = useIdempotency();
  const canBook = c.my === 'owner' && c.status === 'matched';
  const slots = useQuery({
    queryKey: ['request-slots', c.venue.id, c.day],
    queryFn: ({ signal }) => api.getSlots(c.venue.id, c.day, signal),
    staleTime: 0,
    gcTime: 0,
  });
  useFocusPoll(20_000, () => void slots.refetch());
  const list = slots.data?.slots.filter((s) => s.start >= c.from && s.start < c.to) ?? null;

  const hold = useMutation({
    mutationFn: (s: Slot) => api.createHold(s.id, key.get()),
    onSuccess: async (h, s) => {
      key.done();
      markSlots(qc, c.venue.id, [s.id], 'mine', h.holdId);
      qc.setQueryData(qk.hold(h.holdId), h);
      void qc.invalidateQueries({ queryKey: qk.myHolds });
      void qc.invalidateQueries({ queryKey: ['slots'] });
      // Once it's paid, the ticket page links this booking to the request (features/games/auto-link).
      await savePendingLink(c);
      router.push({ pathname: '/checkout', params: { holdId: h.holdId } });
    },
    onError: (e) => {
      key.done();
      void slots.refetch();
      failed(e instanceof ApiError && e.code === 'slot_taken' ? 'Slot just got taken' : 'Couldn’t hold that time')(e);
    },
  });

  return (
    <Block
      title={canBook ? 'Book your time' : 'Sessions in this time'}
      sub={
        canBook
          ? `Pick any free session that starts in your time. Once it’s paid, the game is set with ${c.opponent?.teamName ?? 'your opponent'}.`
          : `${c.venue.name} on ${shortDay(c.day)}, starting between ${rangeText(c.from, c.to)}. ${c.my === 'owner' ? 'You book one after accepting a team.' : 'The host books one after accepting a team.'}`
      }>
      {!list ? (
        slots.isError ? (
          <View style={styles.retry}>
            <Text variant="label" color={colors.textMuted} style={styles.flex}>
              Couldn’t load the sessions.
            </Text>
            <Button small variant="outline" label="Try again" onPress={() => void slots.refetch()} />
          </View>
        ) : (
          <Skeleton height={120} r={radius.md} />
        )
      ) : list.length === 0 ? (
        <Text variant="label" color={colors.textMuted}>
          The turf has no sessions left that start in this time on this day.
        </Text>
      ) : (
        <View>
          {list.map((s, i) => {
            const free = s.status === 'available';
            const mine = s.status === 'mine';
            return (
              <View key={s.id} style={[styles.session, i > 0 && styles.line]}>
                <View style={styles.flex}>
                  <Text variant="bodyStrong">{formatRangeSpaced(s.start, s.end)}</Text>
                  <Text variant="label" color={colors.textMuted}>
                    {formatTaka(s.price)}
                  </Text>
                </View>
                {/* "Yours" is a slot you're holding: booking it again carries on with that hold. */}
                {canBook && (free || mine) ? (
                  <Button
                    small
                    label={mine ? 'Continue' : 'Book'}
                    loading={hold.isPending && hold.variables?.id === s.id}
                    disabled={hold.isPending}
                    onPress={() => {
                      haptic.select();
                      hold.mutate(s);
                    }}
                    accessibilityHint={formatRangeSpaced(s.start, s.end)}
                  />
                ) : (
                  <Text variant="labelStrong" color={free ? colors.limeText : colors.textMuted}>
                    {free ? 'Free now' : mine ? 'Yours' : 'Taken'}
                  </Text>
                )}
              </View>
            );
          })}
        </View>
      )}
      {canBook ? <UseBooking c={c} /> : null}
    </Block>
  );
}

/** Booked a session in the range already? Link that one. */
function UseBooking({ c }: { c: Challenge }) {
  const link = useLinkChallenge();
  const fits = useMyMatches().data?.bookings.filter((b) => fitsRequest({ ...c, venueId: c.venue.id }, { venueId: b.venue.id, day: b.day, start: b.start })) ?? [];
  if (!fits.length) return null;
  return (
    <View style={[styles.gap3, styles.line]}>
      <Text variant="bodyStrong">Already booked a time here?</Text>
      {fits.map((b) => (
        <View key={b.id} style={styles.gap2}>
          <Text variant="label" color={colors.textMuted}>
            {formatRangeSpaced(b.start, b.end)} · {b.venue.name}
          </Text>
          <Button
            small
            variant="dark"
            label="Use this booking"
            loading={link.isPending && link.variables?.bookingId === b.id}
            disabled={link.isPending}
            onPress={() =>
              link.mutate({ id: c.id, bookingId: b.id }, {
                onSuccess: (r) => {
                  haptic.success();
                  toast('Game on. Your booking is linked.');
                  openGame(r.matchId);
                },
                onError: failed('Couldn’t link that booking'),
              })
            }
          />
        </View>
      ))}
    </View>
  );
}

// ── The host ───────────────────────────────────────────────────────────────

function HostSide({ c }: { c: Challenge }) {
  const live = c.status === 'open' || c.status === 'matched';
  const answers = useChallengeAnswers(c.id, live);
  const { decide } = useChallengeActions(c.id);
  const now = useNow();
  if (c.status === 'booked')
    return <BookedCard text={`You booked the turf and ${c.opponent?.teamName ?? 'your opponent'} ${c.opponent ? 'is' : 'are'} confirmed. Everything else is on the game page.`} matchId={c.matchId} />;
  if (!live) return <Closed c={c} />;
  if (c.status === 'matched' && c.opponent) {
    const o = c.opponent;
    return (
      <Panel
        title={`You’re playing ${o.teamName}`}
        sub={`Captain ${o.captain}${o.size ? `, ${plural(o.size, 'player')}` : ''}. Book a session in your range below to set the game; until then the time isn’t held.`}>
        {o.phone ? (
          <>
            <Text variant="labelStrong" color={colors.textOnDark} selectable>
              {o.captain}
              {'\n'}
              {formatPhone(o.phone)}
            </Text>
            <ContactButtons name={firstName(o.captain)} phone={o.phone} />
          </>
        ) : null}
        <CancelRequest c={c} />
      </Panel>
    );
  }
  const list = answers.data?.answers;
  const canAccept = c.open && c.closesAt > now;
  const answer = (a: ChallengeAnswer, accept: boolean) =>
    decide.mutate(
      { userId: a.userId, accept },
      {
        onSuccess: () => {
          haptic.success();
          toast(accept ? 'Accepted. Now book your time.' : 'Declined. They’ve been told.');
        },
        onError: failed(accept ? 'Couldn’t accept' : 'Couldn’t decline'),
      },
    );
  return (
    <Panel title="Challenges" sub={canAccept ? 'Accept one team. The others are told no, and your request leaves the public list.' : 'New challenges have closed for this request.'}>
      {!list ? (
        answers.isError ? (
          <View style={styles.retry}>
            <Text variant="label" color={colors.textOnDarkMuted} style={styles.flex}>
              Couldn’t load the challenges.
            </Text>
            <Button small variant="light" label="Try again" onPress={() => void answers.refetch()} />
          </View>
        ) : (
          <Skeleton height={90} r={radius.md} />
        )
      ) : list.length === 0 ? (
        <Text variant="body" color={colors.textOnDark}>
          No challenges yet. Teams see your request in the Opponents list until 30 minutes before the last kick-off.
        </Text>
      ) : (
        list.map((a, i) => {
          const busy = (accept: boolean) => decide.isPending && decide.variables?.userId === a.userId && decide.variables.accept === accept;
          return (
            <View key={a.userId} style={[styles.gap3, i > 0 && styles.darkLine]}>
              <View style={styles.team}>
                <Avatar name={a.teamName} uri={a.avatar} size={48} />
                <View style={styles.flex}>
                  <Text variant="bodyStrong" color={colors.textOnDark}>
                    {a.teamName}
                  </Text>
                  <Text variant="label" color={colors.textOnDarkMuted}>
                    Captain {a.captain} · {plural(a.teamSize, 'player')} · {levelText(a.level)}
                  </Text>
                </View>
              </View>
              <View style={styles.pair}>
                <Button small variant="light" label="Decline" style={styles.grow} loading={busy(false)} disabled={decide.isPending} onPress={() => answer(a, false)} accessibilityHint={a.teamName} />
                {canAccept ? (
                  <Button small label="Accept" style={styles.grow} loading={busy(true)} disabled={decide.isPending} onPress={() => answer(a, true)} accessibilityHint={a.teamName} />
                ) : null}
              </View>
            </View>
          );
        })
      )}
      <CancelRequest c={c} />
    </Panel>
  );
}

function CancelRequest({ c }: { c: Challenge }) {
  const { cancel } = useChallengeActions(c.id);
  return (
    <ConfirmLink
      label="Cancel request"
      question="Cancel this request?"
      body={c.status === 'matched' ? 'Your opponent is told the game is off.' : 'Teams that challenged are told.'}
      keep="Keep it"
      yes="Yes, cancel"
      busy={cancel.isPending}
      onYes={() => cancel.mutate(undefined, { onSuccess: () => toast('Request cancelled.'), onError: failed('Couldn’t cancel the request') })}
    />
  );
}

function Closed({ c }: { c: Challenge }) {
  const owner = c.my === 'owner';
  return (
    <Panel
      title={c.status === 'cancelled' ? 'This request was cancelled' : 'This request has expired'}
      sub={c.status === 'cancelled' ? 'It’s no longer open to teams.' : 'Its last kick-off has passed without a booking.'}>
      <Button label={owner ? 'Open a new request' : 'Find another team'} onPress={() => (owner ? openGames('host', 'open') : openGames('opponents'))} />
    </Panel>
  );
}

// ── A team ─────────────────────────────────────────────────────────────────

function TeamSide({ c, host, canChallenge, form, onFormLayout }: { c: Challenge; host: string; canChallenge: boolean; form: Form; onFormLayout: (y: number) => void }) {
  const Host = cap(host);
  const other = <Button label="Find another team" onPress={() => openGames('opponents')} />;
  if (c.my === 'accepted' && c.status === 'booked') return <BookedCard text={`${Host} booked the turf. Your entry pass and everything else is on the game page.`} matchId={c.matchId} />;
  if (c.my === 'accepted' && c.status === 'matched')
    return (
      <Panel
        icon={Check}
        title={`You’re playing ${c.teamName}`}
        sub={`${Host} accepted your challenge and books a session in ${rangeText(c.from, c.to)} next. We tell you when it’s set. ${c.opponentPercent > 0 ? 'Your team pays half the slot at the turf.' : 'The host pays the turf.'}`}>
        {c.host.phone ? (
          <>
            <Text variant="labelStrong" color={colors.textOnDark} selectable>
              {c.host.name}
              {'\n'}
              {formatPhone(c.host.phone)}
            </Text>
            <ContactButtons name={host} phone={c.host.phone} />
          </>
        ) : null}
        <TakeBack c={c} />
      </Panel>
    );
  if (c.my === 'pending' && c.status === 'open')
    return (
      <Panel icon={Clock3} title="Challenge sent" sub={`We tell you as soon as ${host} answers.`}>
        <TakeBack c={c} />
      </Panel>
    );
  if (c.status === 'cancelled')
    return (
      <Panel title="This request was cancelled" sub={`${Host} cancelled it.`}>
        {other}
      </Panel>
    );
  if (c.status === 'expired') return <Closed c={c} />;
  if (c.my === 'declined' || c.my === 'pending')
    return (
      <Panel title="Not this time" sub={`${Host} picked another team. Plenty more teams want a match.`}>
        {other}
      </Panel>
    );
  if (!canChallenge)
    return (
      <Panel
        title={c.status === 'open' ? 'Challenges have closed' : 'This team has an opponent'}
        sub={c.status === 'open' ? 'It’s too close to the last kick-off.' : `${Host} already accepted a team.`}>
        {other}
      </Panel>
    );
  return (
    <View onLayout={(e) => onFormLayout(e.nativeEvent.layout.y)}>
      <ChallengeForm c={c} host={host} form={form} />
    </View>
  );
}

function ChallengeForm({ c, host, form }: { c: Challenge; host: string; form: Form }) {
  const { requireAuth } = useAuthGate();
  const { challenge } = useChallengeActions(c.id);
  const key = useIdempotency();
  const { phone, setErr } = form;
  const size = Math.min(form.size ?? c.teamSizeMax, c.teamSizeMax);
  const level = form.level ?? c.level;
  const half = c.opponentPercent > 0;
  const clear = () => setErr(null);
  const send = () => {
    clear();
    // Guests sign in first; everything they entered stays here, and they send it once they're back.
    if (!requireAuth('Sign in to challenge this team', () => {})) return;
    const problem =
      form.teamName.trim().length < 2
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
    challenge.mutate(
      { key: key.get(), teamName: form.teamName.trim(), teamSize: size, level, contactPhone: phone.value },
      {
        onSuccess: () => {
          key.done();
          haptic.success();
          toast(`Challenge sent. ${cap(host)} will reply soon.`);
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
    <Panel title={`Challenge ${c.teamName}`} sub={`${cap(host)} picks one team and then books a time in the range. We tell you as soon as they answer.`}>
      <TeamNameField
        label="Your team name"
        value={form.teamName}
        onChange={(v) => {
          form.setTeamName(v);
          clear();
        }}
        placeholder="E.g. Uttara Kings"
      />
      <StepperRow title="Players you bring" sub={`Up to ${c.teamSizeMax}`} value={size} max={c.teamSizeMax} onChange={form.setSize} />
      <FieldLabel>Your team’s level</FieldLabel>
      <PillChoice label="Your team’s level" options={LEVELS} value={level} onChange={(l) => form.setLevel(l as MatchLevel)} />
      <PhoneConsent phone={phone} onChange={clear} text={(n) => `Share ${n} with ${host} if they accept my team`} />
      <CostRow title="Your team pays" sub={half ? `Half the slot ${host} books, at the turf` : 'Nothing: the host pays the turf'} value={half ? 'Half' : 'Free'} />
      <FormError text={form.err} />
      <Button label="Send challenge" onPress={send} loading={challenge.isPending} />
    </Panel>
  );
}

function TakeBack({ c }: { c: Challenge }) {
  const { withdraw } = useChallengeActions(c.id);
  const accepted = c.my === 'accepted';
  return (
    <ConfirmLink
      label={accepted ? 'We can’t play any more' : 'Take back challenge'}
      question={accepted ? 'Pull out of this game?' : 'Take your challenge back?'}
      body={accepted ? 'The host is told and can pick another team.' : undefined}
      keep="Keep it"
      yes={accepted ? 'Yes, pull out' : 'Yes, take it back'}
      busy={withdraw.isPending}
      onYes={() =>
        withdraw.mutate(undefined, {
          onSuccess: () => toast(accepted ? 'Done. The host has been told.' : 'Challenge taken back.'),
          onError: failed('Couldn’t update your challenge'),
        })
      }
    />
  );
}

const styles = createStyles(() => ({
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1, minWidth: 0, gap: 1 },
  gap2: { gap: space[2] },
  gap3: { gap: space[3] },
  lime: { gap: space[3], borderRadius: radius.xl, padding: space[5] },
  retry: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  session: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingVertical: space[3], minHeight: 68 },
  line: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space[3] },
  darkLine: { borderTopWidth: 1, borderTopColor: colors.borderOnDark, paddingTop: space[4] },
  team: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  grow: { flexGrow: 1, flexBasis: '46%' },
}));
