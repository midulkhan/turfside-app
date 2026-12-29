import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { Clock3, Copy, MessageCircle, Pencil, QrCode, Share2, UsersRound } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, Share, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Block, ContactButtons, Panel, positionText } from '@/components/games/bits';
import { GameHero } from '@/components/games/hero';
import { Shirts } from '@/components/games/shirts';
import { formatPhone } from '@/components/match/contact-row';
import { shareMatchContent } from '@/components/match/match-ui';
import { Alert } from '@/components/ui/dialog';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ScreenHeader } from '@/components/ui/headers';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { Sheet } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { StickyHeader, useScrolled } from '@/components/ui/sticky-header';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { toast } from '@/components/ui/toast';
import { useDecideRequest, useMatchManage, useUpdateMatch } from '@/features/api/queries';
import { useLiveMatch, useRefreshAt } from '@/features/api/realtime';
import { ApiError, type MatchManage, type MatchPerson } from '@/features/api/types';
import { useFocusPoll, useNow } from '@/features/games/hooks';
import { openGames } from '@/features/games/open-games';
import { useSession } from '@/features/session/session';
import { dateText, endMs, firstName, kickoffMs, kickoffText, levelText, matchSize, plural } from '@/lib/games';
import { haptic } from '@/lib/haptics';
import { formatTaka } from '@/lib/money';
import { formatRangeSpaced } from '@/lib/time';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';
import { createStyles } from '@/theme/styles';
import { colors, gutter, radius, space } from '@/theme/tokens';

/** A booked game as its host sees it: who asked, who's in, the link to share, and the on/off switch. */
export default function ManageMatch() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const scrolled = useScrolled();
  const now = useNow();
  const q = useMatchManage(id);
  useLiveMatch(id); // requests and released spots appear as they happen
  useFocusPoll(15_000, q.refetch);
  useRefreshAt(q.data?.reservedUntil, q.refetch);
  const pull = usePullToRefresh(q.refetch);
  const update = useUpdateMatch(id);
  const [editing, setEditing] = useState(false);
  const m = q.data;
  const gone = q.error instanceof ApiError && q.error.code === 'not_found';

  return (
    <View style={styles.root}>
      <StickyHeader progress={scrolled.progress}>
        <ScreenHeader
          title="Your game"
          right={m ? <IconButton icon={Share2} label="Share game" onPress={() => void Share.share(shareMatchContent(m, true)).catch(() => {})} /> : undefined}
        />
      </StickyHeader>
      {gone ? (
        <EmptyState icon={Clock3} title="This game is no longer on" body="Its booking was cancelled." action="My games" onAction={() => openGames('mine')} />
      ) : q.isError && !m ? (
        <ErrorState message={q.error.message} onRetry={() => void q.refetch()} />
      ) : (
        <ScrollView
          onScroll={scrolled.onScroll}
          scrollEventThrottle={16}
          refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.ink} />}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space[8] }]}
          showsVerticalScrollIndicator={false}>
          {m ? (
            <Body
              m={m}
              now={now}
              onRename={() => setEditing(true)}
              pausing={update.isPending}
              onPause={(paused) =>
                update.mutate(
                  { paused },
                  {
                    onSuccess: () => toast(paused ? 'Paused. Nobody new can ask.' : 'Taking requests again.'),
                    onError: (e) => Alert.alert('Couldn’t change that', e.message),
                  },
                )
              }
            />
          ) : (
            <>
              <Skeleton height={330} r={radius.xl} />
              <Skeleton height={180} r={radius.lg} />
              <Skeleton height={220} r={radius.xl} />
            </>
          )}
        </ScrollView>
      )}
      <TitleSheet
        visible={editing}
        initial={m?.title ?? ''}
        saving={update.isPending}
        onClose={() => setEditing(false)}
        onSave={(title) => update.mutate({ title }, { onSuccess: () => setEditing(false), onError: (e) => Alert.alert('Could not rename', e.message) })}
      />
    </View>
  );
}

function Body({ m, now, onRename, onPause, pausing }: { m: MatchManage; now: number; onRename: () => void; onPause: (paused: boolean) => void; pausing: boolean }) {
  const { user } = useSession();
  const decide = useDecideRequest(m.id);
  const [deciding, setDeciding] = useState<string | null>(null);
  const opp = m.type === 'opponent';
  const started = now >= kickoffMs(m);
  const ended = now >= endMs(m);
  const open = m.spotsLeft;
  const inN = Math.max(0, m.playersTotal - open);
  // Every spot taken, or an opponent confirmed: nothing left to fill.
  const filled = m.status === 'full' || open === 0;
  const paused = m.status === 'paused';
  const confirmed = m.squad.reduce((n, p) => n + (opp ? 1 : (p.spots ?? 1)), 0);

  const answer = (p: MatchPerson, accept: boolean) => {
    haptic.select();
    setDeciding(`${p.userId}:${accept}`);
    decide.mutate(
      { userId: p.userId, accept },
      {
        onSuccess: () => {
          if (accept) haptic.success();
          toast(accept ? (opp ? 'Accepted. Game on with their team.' : 'Accepted. They’re in the squad.') : 'Declined.');
        },
        onError: (e) => {
          haptic.error();
          Alert.alert(accept ? 'Couldn’t accept' : 'Couldn’t decline', e.message);
        },
        onSettled: () => setDeciding(null),
      },
    );
  };

  return (
    <>
      <GameHero
        photo={m.venue.photo}
        pill={ended ? 'Played' : 'You’re hosting'}
        live={!ended}
        countdown={kickoffText(m, now)}
        title={opp ? `${m.teamName ?? 'Your team'} vs ${m.opponent?.teamName ?? 'your opponent?'}` : open > 0 ? `Needs ${plural(open, 'player')}` : 'Full squad'}
        note={opp ? 'A match at' : `${m.title} at`}
        venue={m.venue}
        facts={[
          ['Date', dateText(m.day, m.start)],
          ['Time', formatRangeSpaced(m.start, m.end)],
          ['Game', `${matchSize(m)}, ${levelText(m.level).toLowerCase()}`],
          [opp ? 'Their team pays' : 'Each player pays', opp && m.share === 0 ? 'Nothing, you pay' : formatTaka(m.share)],
        ]}
      />

      {/* Requests: gone once it's full and nobody is waiting, or it has been played. */}
      {!started && !(filled && !m.requests.length) ? (
        <Block
          title={opp ? 'Challenges' : 'Requests'}
          right={
            m.requests.length ? (
              <Text variant="label" color={colors.textMuted}>
                {m.requests.length} waiting
              </Text>
            ) : null
          }>
          {m.requests.length ? (
            m.requests.map((p, i) => {
              const spots = p.spots ?? 1;
              const tooMany = !opp && open < spots;
              const info = p.more
                ? `Already in, wants ${spots} more (has ${p.currentSpots ?? 1})`
                : [
                    opp ? `Captain ${firstName(p.name)}` : null,
                    opp && p.teamSize ? plural(p.teamSize, 'player') : null,
                    !opp && spots > 1 ? plural(spots, 'spot') : null,
                    opp ? levelText(p.level) : `${positionText(p.position)}, ${p.level}`,
                  ]
                    .filter(Boolean)
                    .join('. ');
              return (
                <View key={`${p.userId}${p.more ? ':more' : ''}`} style={[styles.request, i > 0 && styles.line]}>
                  <Person name={p.teamName ?? p.name} avatar={p.avatar} info={info} extra={p.games > 0 ? `${plural(p.games, 'game')} played` : 'New player'} />
                  {tooMany ? (
                    <Text variant="caption" color={colors.warningText}>
                      Not enough spots left: {plural(open, 'spot')} open.
                    </Text>
                  ) : null}
                  <View style={styles.pair}>
                    <Button
                      small
                      variant="outline"
                      label="Decline"
                      style={styles.grow}
                      loading={deciding === `${p.userId}:false`}
                      disabled={decide.isPending}
                      onPress={() => answer(p, false)}
                      accessibilityHint={p.teamName ?? p.name}
                    />
                    <Button
                      small
                      label={!opp && spots > 1 ? `Accept ${spots}` : 'Accept'}
                      style={styles.grow}
                      loading={deciding === `${p.userId}:true`}
                      disabled={decide.isPending || tooMany}
                      onPress={() => answer(p, true)}
                      accessibilityHint={p.teamName ?? p.name}
                    />
                  </View>
                </View>
              );
            })
          ) : (
            <View style={styles.waiting}>
              <View style={styles.waitIcon}>
                <UsersRound size={24} color={colors.ink} strokeWidth={1.9} />
              </View>
              <Text variant="title" align="center">
                {m.status === 'paused' ? 'Requests are paused' : opp ? 'Looking for a team to play you' : 'Looking for players'}
              </Text>
              <Text variant="label" color={colors.textMuted} align="center">
                {m.status === 'paused'
                  ? 'Your game is off the public list. Turn on “Taking requests” below to open it again.'
                  : `New ${opp ? 'challenges' : 'requests'} show up here by themselves. Share your link in a group to fill it faster.`}
              </Text>
            </View>
          )}
        </Block>
      ) : null}

      {!filled && !started && m.status !== 'paused' ? <ShareCard m={m} /> : null}

      <Block title={opp ? 'Your opponent' : 'Your squad'} sub={m.squad.length ? undefined : opp ? 'You see the captain’s number after you accept a team.' : 'You see a player’s number after you accept them.'}>
        {m.squad.length ? (
          m.squad.map((p, i) => (
            <View key={p.userId} style={[styles.request, i > 0 && styles.line]}>
              <Person
                name={p.teamName ?? p.name}
                avatar={p.avatar}
                info={[
                  p.teamName ? `Captain ${p.name}` : null,
                  p.teamSize ? plural(p.teamSize, 'player') : null,
                  opp ? null : plural(p.spots ?? 1, 'spot'),
                  opp ? null : positionText(p.position),
                ]
                  .filter(Boolean)
                  .join('. ')}
                extra={p.phone && !ended ? formatPhone(p.phone) : undefined}
              />
              {p.phone && !ended ? <ContactButtons on="light" name={firstName(p.name)} phone={p.phone} /> : null}
            </View>
          ))
        ) : (
          <Text variant="label" color={colors.textMuted}>
            {opp ? 'No team yet. Accept a challenge and it’s game on.' : 'Nobody yet. Players you accept appear here with their number.'}
          </Text>
        )}
      </Block>

      {!opp ? (
        <Block title="Team sheet" sub={`${inN} of ${m.playersTotal} in, ${open ? `${plural(open, 'spot')} open` : 'the squad is full'}`}>
          <Shirts
            label={`${inN} of ${m.playersTotal} players are in`}
            shirts={Array.from({ length: m.playersTotal }, (_, i) =>
              i < inN
                ? { mark: String(i + 1), label: i === 0 ? 'You' : m.faces[i] ? firstName(m.faces[i].name) : 'Player', in: true, you: i === 0 && !!user }
                : { mark: '+', label: 'Open', in: false },
            )}
          />
        </Block>
      ) : null}

      {/* A preview from the API's share; nothing at all when the host pays the turf. */}
      {m.share > 0 ? (
        <Card style={styles.collect}>
          <View style={styles.collectRow}>
            <Text variant="h3" style={styles.flex}>
              {ended ? 'You collected' : 'You collect so far'}
            </Text>
            <Text variant="number">{formatTaka(m.share * confirmed)}</Text>
          </View>
          <Text variant="label" color={colors.textMuted}>
            {opp ? `Their team pays you ${formatTaka(m.share)} at the turf.` : `Players pay you ${formatTaka(m.share)} each at the turf.`}
            {!opp && open > 0 && !ended ? ` With a full squad you collect ${formatTaka(m.share * (confirmed + open))}.` : ''}
          </Text>
        </Card>
      ) : null}

      <Block>
        {!started && m.status !== 'closed' ? (
          <View style={styles.toggle}>
            <View style={styles.flex}>
              <Text variant="title">Taking requests</Text>
              <Text variant="label" color={colors.textMuted}>
                {paused ? 'Paused. Nobody new can ask' : filled ? (opp ? 'You have your opponent' : 'The squad is full') : opp ? 'Teams can challenge you' : 'Players can ask to join'}
              </Text>
            </View>
            <Switch value={!paused && !filled} disabled={pausing || filled} onValueChange={(on) => onPause(!on)} accessibilityLabel="Taking requests" />
          </View>
        ) : null}
        <View style={styles.pair}>
          <Button
            small
            variant="outline"
            icon={QrCode}
            label="View ticket"
            style={styles.grow}
            onPress={() => router.push({ pathname: '/booking/[id]', params: { id: m.booking.id } })}
          />
          {!started ? <Button small variant="outline" icon={Pencil} label="Rename" style={styles.grow} onPress={onRename} /> : null}
        </View>
      </Block>
    </>
  );
}

function Person({ name, avatar, info, extra }: { name: string; avatar: string | null; info: string; extra?: string }) {
  return (
    <View style={styles.person}>
      <Avatar name={name} uri={avatar} size={52} />
      <View style={styles.flex}>
        <Text variant="bodyStrong">{name}</Text>
        <Text variant="label" color={colors.textMuted}>
          {info}
        </Text>
        {extra ? (
          <Text variant="label" color={colors.textMuted} selectable>
            {extra}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function ShareCard({ m }: { m: MatchManage }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(t);
  }, [copied]);
  const url = m.shareUrl;
  const text = shareMatchContent(m, true).message;
  return (
    <Panel title="Fill it faster" sub="Send the link to your groups. Anyone can open it and ask to join.">
      {url ? (
        <View style={styles.link}>
          <Text variant="labelStrong" color={colors.textOnDark} style={styles.flex} selectable>
            {url.replace(/^https?:\/\//, '')}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Copy the link"
            onPress={() => {
              void Clipboard.setStringAsync(url);
              haptic.success();
              setCopied(true);
            }}
            style={[styles.copy, copied && styles.copied]}>
            <Copy size={16} color={colors.charcoal} strokeWidth={2.2} />
            <Text variant="labelStrong" color={colors.charcoal}>
              {copied ? 'Copied' : 'Copy'}
            </Text>
          </Pressable>
        </View>
      ) : null}
      <Button
        label="Share on WhatsApp"
        icon={MessageCircle}
        onPress={() => void Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`).catch(() => Share.share({ message: text }))}
      />
    </Panel>
  );
}

function TitleSheet({ visible, initial, saving, onClose, onSave }: { visible: boolean; initial: string; saving: boolean; onClose: () => void; onSave: (t: string) => void }) {
  const [value, setValue] = useState(initial);
  const [shown, setShown] = useState(visible);
  if (visible !== shown) {
    setShown(visible);
    if (visible) setValue(initial);
  }
  const ok = value.trim().length >= 2;
  return (
    <Sheet visible={visible} onClose={onClose}>
      <View style={styles.sheet}>
        <Text variant="h2">Game name</Text>
        <Input
          value={value}
          onChangeText={setValue}
          maxLength={60}
          placeholder="E.g. Friday night crew"
          autoFocus
          returnKeyType="done"
          onSubmitEditing={() => ok && onSave(value.trim())}
        />
        <Button label="Save" onPress={() => onSave(value.trim())} disabled={!ok} loading={saving} />
      </View>
    </Sheet>
  );
}

const styles = createStyles(() => ({
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1, minWidth: 0, gap: 1 },
  content: { paddingHorizontal: gutter, paddingTop: space[4], gap: space[4] },
  request: { gap: space[3] },
  line: { paddingTop: space[4], borderTopWidth: 1, borderTopColor: colors.border },
  person: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  grow: { flexGrow: 1, flexBasis: '46%' },
  waiting: { alignItems: 'center', gap: space[2], paddingVertical: space[3] },
  waitIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  link: { flexDirection: 'row', alignItems: 'center', gap: space[2], borderRadius: radius.pill, backgroundColor: colors.inkMuted, paddingLeft: space[4], padding: 6 },
  copy: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: space[4], borderRadius: radius.pill, backgroundColor: colors.textOnDark },
  copied: { backgroundColor: colors.lime },
  collect: { gap: space[1] },
  collectRow: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  sheet: { padding: space[5], gap: space[4] },
}));
