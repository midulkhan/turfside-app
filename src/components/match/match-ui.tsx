import { router } from 'expo-router';
import { Check, ChevronLeft, ChevronRight, Minus, Plus, Swords, UsersRound } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { LEVELS, PhoneConsent, usePhoneShare } from '@/components/games/bits';
import { Alert } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { Sheet } from '@/components/ui/sheet';
import { Text } from '@/components/ui/text';
import { useCreateMatch } from '@/features/api/queries';
import type { Match, MatchLevel, MatchType } from '@/features/api/types';
import { matchSize, plural } from '@/lib/games';
import { haptic } from '@/lib/haptics';
import { formatTaka } from '@/lib/money';
import { calendarDay, formatDay, formatRange } from '@/lib/time';
import { colors, radius, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

/** Opponent posts read "Badda FC vs Uttara Kings" once a team is confirmed (the default title ends "vs ?"). */
const matchTitle = (m: Pick<Match, 'title' | 'type' | 'opponent'>) =>
  m.type === 'opponent' && m.opponent && /\bvs \?$/.test(m.title) ? m.title.replace(/\?$/, m.opponent.teamName) : m.title;

/**
 * The message to share a game: what it is, where, when, the price and its turfsides.com link (which
 * opens it in the app, with a preview card in WhatsApp and others). `host`: sharing their own game.
 */
export function shareMatchContent(m: Match, host = false) {
  const opp = m.type === 'opponent';
  const team = m.teamName ?? (host ? 'My team' : 'A team');
  const lines = [
    opp ? `⚔️ ${team} is looking for an opponent` : `⚽ ${host ? 'Join my game' : 'Join'}: ${matchTitle(m)}`,
    `📍 ${[m.venue.name, m.venue.area].filter(Boolean).join(', ')}`,
    `🗓 ${formatDay(calendarDay(m.day, m.start), { year: false })} · ${formatRange(m.start, m.end)} · ${matchSize(m)}`,
    opp
      ? m.share > 0
        ? `Your team pays ${formatTaka(m.share)}`
        : 'The host pays the turf'
      : `${plural(m.spotsLeft, 'spot')} left${m.share > 0 ? ` · ${formatTaka(m.share)} per player` : ''}`,
  ];
  const tail = m.shareUrl ? `${opp ? 'Challenge them' : 'Join'} on TurfSides 👉 ${m.shareUrl}` : `Open TurfSides → Games → ${opp ? 'Opponents' : 'Players'}`;
  return { message: [...lines, '', tail].join('\n') };
}

/** "5-a-side" → 10 players (same rule as the server). */
export const squadSize = (format: string) => {
  const m = /^(\d+)-a-side$/.exec(format);
  return m ? Math.min(Number(m[1]) * 2, 30) : 10;
};

/** What the opposing team can be asked to pay: their share of the turf. */
export const OPPONENT_SPLITS: { percent: 50 | 40 | 30; label: string }[] = [
  { percent: 50, label: 'Half' },
  { percent: 40, label: '40%' },
  { percent: 30, label: '30%' },
];
/** The opposing team's part of a booking total (rounded up to the taka, like the server). */
export const teamShare = (total: number, percent: number) => Math.ceil((total * percent) / 100 / 100) * 100;
/** One player's part of a booking total (rounded up to the taka, like the server). */
export const playerShare = (total: number, players: number) => Math.ceil(total / players / 100) * 100;

/**
 * Post a confirmed booking as a game, from its ticket (Games ▸ Host has the same form). First choose what you need:
 *  - Need players: open spots; each player pays the booking split across the squad.
 *  - Find an opponent: one whole team challenges you and pays its share of the turf.
 * Prices are previews; the server sets them.
 */
export function CreateMatchSheet({
  booking,
  onClose,
}: {
  booking: { id: string; amountPaid: number; format: string; start: number } | null;
  onClose: () => void;
}) {
  const players = squadSize(booking?.format ?? '5-a-side');
  const hour = Math.floor((booking?.start ?? 0) / 60) % 24;
  const part = hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : hour < 21 ? 'Evening' : 'Late night';
  const [type, setType] = useState<MatchType | null>(null);
  const [title, setTitle] = useState('');
  const [teamName, setTeamName] = useState('');
  const [percent, setPercent] = useState<50 | 40 | 30>(50);
  const [level, setLevel] = useState<MatchLevel>('casual');
  const [spots, setSpots] = useState(1);
  // Agreement to share a number, and which one: the account's, or another just for this game.
  const phone = usePhoneShare();
  // Each time the sheet opens for a booking, start fresh at the first step.
  const [openFor, setOpenFor] = useState<string | null>(null);
  if ((booking?.id ?? null) !== openFor) {
    setOpenFor(booking?.id ?? null);
    if (booking) {
      setType(null);
      setSpots(1);
      setTitle('');
      setTeamName('');
      setPercent(50);
      setLevel('casual');
      phone.reset();
    }
  }
  const create = useCreateMatch();
  const opponent = type === 'opponent';
  const canOpen = phone.agreed && phone.ok && (!opponent || teamName.trim().length >= 2);
  const share = booking ? playerShare(booking.amountPaid, players) : 0;
  const theirs = booking ? teamShare(booking.amountPaid, percent) : 0;
  const open = () => {
    if (!booking || !canOpen || !type) return;
    create.mutate(
      opponent
        ? {
            bookingId: booking.id,
            type,
            teamName: teamName.trim(),
            opponentPercent: percent,
            level,
            title: title.trim() || undefined,
            contactPhone: phone.value,
          }
        : { bookingId: booking.id, type, title: title.trim() || undefined, level, openSpots: spots, contactPhone: phone.value },
      {
        onSuccess: (m) => {
          haptic.success();
          onClose();
          router.push({ pathname: '/match/[id]', params: { id: m.id } });
        },
        onError: (e) => {
          haptic.error();
          Alert.alert(opponent ? 'Could not post your challenge' : 'Could not open spots', e.message);
        },
      },
    );
  };
  return (
    <Sheet visible={!!booking} onClose={onClose}>
      {booking && !type ? (
        <View style={styles.sheet}>
          <View style={styles.sheetHead}>
            <Text variant="h2">What do you need?</Text>
            <Text variant="label" color={colors.textMuted}>
              Post this booking so others nearby can find it.
            </Text>
          </View>
          <TypeChoice
            icon={UsersRound}
            title="Need players"
            body="Fill open spots in your squad. Each player pays their share."
            onPress={() => setType('players')}
          />
          <TypeChoice
            icon={Swords}
            title="Find an opponent"
            body="Challenge another team to play you. They pay part of the turf."
            onPress={() => setType('opponent')}
          />
        </View>
      ) : booking && type ? (
        <View style={styles.sheet}>
          <View style={styles.sheetHead}>
            <Pressable accessibilityRole="button" onPress={() => setType(null)} hitSlop={8} style={styles.backRow}>
              <ChevronLeft size={16} color={colors.textMuted} strokeWidth={2} />
              <Text variant="label" color={colors.textMuted}>
                {opponent ? 'Find an opponent' : 'Need players'}
              </Text>
            </Pressable>
            <Text variant="h2">{opponent ? 'Challenge a team' : 'Find players'}</Text>
            <Text variant="label" color={colors.textMuted}>
              {opponent
                ? 'Teams nearby challenge you; you pick the one you play.'
                : 'Open spots on this booking. Players nearby ask to join; you choose who plays.'}
            </Text>
          </View>
          {opponent ? (
            <Input
              label="Your team name"
              value={teamName}
              onChangeText={setTeamName}
              placeholder="e.g., Badda FC"
              maxLength={40}
              autoCapitalize="words"
            />
          ) : (
            <Input label="Match name" value={title} onChangeText={setTitle} placeholder={`${part} ${booking.format}`} maxLength={60} />
          )}
          <Text variant="labelStrong">{opponent ? 'Your team’s level' : 'Level'}</Text>
          <View style={styles.choices}>
            {LEVELS.map((l) => (
              <Chip key={l.value} label={l.label} active={level === l.value} tone="dark" onPress={() => setLevel(l.value)} />
            ))}
          </View>
          {opponent ? (
            <>
              <Text variant="labelStrong">The other team pays</Text>
              <View style={styles.choices}>
                {OPPONENT_SPLITS.map((o) => (
                  <Chip
                    key={o.percent}
                    label={`${o.label} · ${formatTaka(teamShare(booking.amountPaid, o.percent))}`}
                    active={percent === o.percent}
                    tone="dark"
                    onPress={() => setPercent(o.percent)}
                  />
                ))}
              </View>
              <View style={styles.note}>
                <Check size={16} color={colors.limeText} strokeWidth={2.4} />
                <Text variant="label" color={colors.textMuted} style={styles.flex}>
                  The team you accept pays {formatTaka(theirs)} of your {formatTaka(booking.amountPaid)} booking. It plays {booking.format}{' '}
                  against you.
                </Text>
              </View>
            </>
          ) : (
            <>
              <View style={styles.stepRow}>
                <View style={styles.flex}>
                  <Text variant="labelStrong">Open spots</Text>
                  <Text variant="caption" color={colors.textMuted}>
                    Your group fills the other {players - spots} of {players}
                  </Text>
                </View>
                <IconButton icon={Minus} label="Fewer spots" variant="light" onPress={() => setSpots((n) => Math.max(1, n - 1))} />
                <Text variant="number" style={styles.stepValue}>
                  {spots}
                </Text>
                <IconButton icon={Plus} label="More spots" variant="light" onPress={() => setSpots((n) => Math.min(players - 1, n + 1))} />
              </View>
              <View style={styles.note}>
                <Check size={16} color={colors.limeText} strokeWidth={2.4} />
                <Text variant="label" color={colors.textMuted} style={styles.flex}>
                  Each player pays {formatTaka(share)}, the booking split {players} ways. Nobody pays more than their share.
                </Text>
              </View>
            </>
          )}
          <PhoneConsent light phone={phone} text={(n) => (opponent ? `Share ${n} with the captain of the team I accept` : `Share ${n} with the players I accept`)} />
          <Button
            label={opponent ? 'Find an opponent' : `Open ${spots} spot${spots === 1 ? '' : 's'}`}
            icon={opponent ? Swords : undefined}
            onPress={open}
            loading={create.isPending}
            disabled={!canOpen}
          />
        </View>
      ) : null}
    </Sheet>
  );
}

/** A big tappable option on the first step of posting. */
function TypeChoice({ icon: Icon, title, body, onPress }: { icon: typeof Swords; title: string; body: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={() => {
        haptic.select();
        onPress();
      }}
      style={({ pressed }) => [styles.typeChoice, pressed && styles.typeChoicePressed]}>
      <View style={styles.typeIcon}>
        <Icon size={22} color={colors.charcoal} strokeWidth={1.9} />
      </View>
      <View style={styles.flex}>
        <Text variant="title">{title}</Text>
        <Text variant="label" color={colors.textMuted}>
          {body}
        </Text>
      </View>
      <ChevronRight size={20} color={colors.textMuted} strokeWidth={1.8} />
    </Pressable>
  );
}

const styles = createStyles(() => ({
  flex: { flex: 1 },
  sheet: { padding: space[5], gap: space[3] },
  sheetHead: { gap: space[1], marginBottom: space[1] },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  note: { flexDirection: 'row', gap: space[2], alignItems: 'flex-start', paddingVertical: space[1] },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  backRow: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start', marginBottom: space[1] },
  typeChoice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[4],
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  typeChoicePressed: { backgroundColor: colors.surfaceMuted },
  typeIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  stepValue: { minWidth: 28, textAlign: 'center' },
}));
