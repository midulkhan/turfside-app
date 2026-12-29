import { router, useLocalSearchParams, useScrollToTop } from 'expo-router';
import { Bell } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { RefreshControl, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from 'react-native';

import { GamesFeed } from '@/components/games/feed';
import { FormScroll, GamesGate, HostSwitch, type HostWay } from '@/components/games/host';
import { HostBooked } from '@/components/games/host-booked';
import { HostOpen } from '@/components/games/host-open';
import { MyGames } from '@/components/games/my-games';
import { useTabBarSpace } from '@/components/navigation/tab-bar';
import { IconButton } from '@/components/ui/icon-button';
import { PressableScale } from '@/components/ui/pressable-scale';
import { StickyHeader, useScrolled } from '@/components/ui/sticky-header';
import { Text } from '@/components/ui/text';
import { toast } from '@/components/ui/toast';
import { useHasUnread } from '@/features/api/queries';
import { useLiveMatchFeed } from '@/features/api/realtime';
import { useFocusPoll, useNeedsAnswer, useRefreshGames } from '@/features/games/hooks';
import { GAMES_TABS, type GamesTabKey } from '@/features/games/open-games';
import { useAuthGate } from '@/features/session/auth-gate';
import { useSession } from '@/features/session/session';
import type { DayFilter } from '@/lib/games';
import { haptic } from '@/lib/haptics';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';
import { createStyles } from '@/theme/styles';
import { colors, gutter, radius, space } from '@/theme/tokens';

const LABEL: Record<GamesTabKey, { short: string; full: string }> = {
  players: { short: 'Players', full: 'Join as a player' },
  opponents: { short: 'Opponents', full: 'Find an opponent' },
  host: { short: 'Host', full: 'Host a game' },
  mine: { short: 'My games', full: 'My games' },
};

/**
 * Games: Join as a player · Find an opponent · Host a game · My games (the same four sections as
 * turfsides.com/games). Everyone can browse the two lists; hosting and My games need an account.
 * The open section is in the route (`tab`), so links, buttons and notifications can land on any of them.
 */
export default function Games() {
  const params = useLocalSearchParams<{ tab?: string; host?: string }>();
  const tab = GAMES_TABS.find((t) => t === params.tab) ?? 'players';
  const way: HostWay = params.host === 'booked' ? 'booked' : 'open';
  const { user } = useSession();
  const { requireAuth } = useAuthGate();
  const unread = useHasUnread(!!user);
  const bottom = useTabBarSpace();
  const scrolled = useScrolled();
  const [day, setDay] = useState<DayFilter>('any');
  const [nearby, setNearby] = useState(false);
  const owed = useNeedsAnswer();
  const refresh = useRefreshGames();
  // Requests without a booking have no realtime event, so the lists are also refreshed on a timer.
  const front = useFocusPoll(tab === 'mine' ? 20_000 : 60_000, refresh);
  useLiveMatchFeed(front);

  const open = (t: GamesTabKey) => {
    haptic.select();
    scrolled.setPast(false);
    router.setParams({ tab: t });
  };

  return (
    <View style={styles.root}>
      <StickyHeader progress={scrolled.progress}>
        <View style={styles.sticky}>
          <View style={styles.titleRow}>
            <View style={styles.flex}>
              <Text variant="pageTitle" accessibilityRole="header">
                Games
              </Text>
              <Text variant="label" color={colors.textMuted}>
                Join a team, find an opponent, or host your own game.
              </Text>
            </View>
            <IconButton
              icon={Bell}
              label="Notifications"
              badge={unread}
              onPress={() => requireAuth('Sign in to see your notifications', () => router.push('/notifications'))}
            />
          </View>
          <View style={styles.tabs} accessibilityRole="tablist">
            {GAMES_TABS.map((t) => {
              const on = t === tab;
              const count = t === 'mine' ? owed.count : 0;
              return (
                <PressableScale
                  key={t}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={count ? `${LABEL[t].full}, ${count} waiting for your answer` : LABEL[t].full}
                  onPress={() => open(t)}
                  style={[styles.tab, on && styles.tabOn]}>
                  <Text
                    variant="labelStrong"
                    color={on ? colors.lime : colors.text}
                    style={styles.tabText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                    maxFontSizeMultiplier={1.05}>
                    {LABEL[t].short}
                  </Text>
                  {count ? (
                    <View style={styles.badge} pointerEvents="none">
                      <Text variant="caption" color={colors.charcoal} style={styles.badgeText}>
                        {count > 9 ? '9+' : count}
                      </Text>
                    </View>
                  ) : null}
                </PressableScale>
              );
            })}
          </View>
        </View>
      </StickyHeader>

      {tab === 'players' || tab === 'opponents' ? (
        <GamesFeed
          key={tab}
          kind={tab === 'players' ? 'players' : 'opponent'}
          day={day}
          onDay={setDay}
          nearby={nearby}
          onNearby={setNearby}
          bottom={bottom}
          onScroll={scrolled.onScroll}
        />
      ) : tab === 'host' ? (
        <Page key={`host:${way}`} bottom={bottom} onScroll={scrolled.onScroll}>
          <HostSwitch value={way} onChange={(w) => router.setParams({ tab: 'host', host: w })} />
          <GamesGate
            title="Sign in to host a game"
            text={
              way === 'open'
                ? 'Ask for an opponent without a booking: pick a day, a time and a turf. Teams challenge you, and you choose who you play.'
                : 'Post a slot you booked: open the spots you can’t fill, or find a team to play against. You choose who plays.'
            }>
            {way === 'open' ? <OpenForm /> : <HostBooked onOpened={openedGame} />}
          </GamesGate>
        </Page>
      ) : (
        <Page key="mine" bottom={bottom} onScroll={scrolled.onScroll} onRefresh={user ? refresh : undefined}>
          <GamesGate title="Sign in to see your games" text="Games you host and join, requests waiting for an answer, and the ones you played.">
            <MyGames owed={owed} />
          </GamesGate>
        </Page>
      )}
    </View>
  );
}

const openedGame = (m: { id: string; type?: string }) => {
  toast(m.type === 'opponent' ? 'Your request is open. Teams can challenge you now.' : 'Your request is open. Players can ask to join now.');
  router.push({ pathname: '/match/[id]', params: { id: m.id } });
};

/** A fresh form after each request that was opened. */
function OpenForm() {
  const [n, setN] = useState(0);
  return (
    <HostOpen
      key={n}
      onOpened={(c) => {
        toast('Your request is open. Teams can challenge you now.');
        router.push({ pathname: '/challenge/[id]', params: { id: c.id } });
        setN((x) => x + 1);
      }}
    />
  );
}

function Page({
  children,
  bottom,
  onScroll,
  onRefresh,
}: {
  children: React.ReactNode;
  bottom: number;
  onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onRefresh?: () => Promise<unknown>;
}) {
  const ref = useRef<ScrollViewInstance>(null);
  useScrollToTop(ref as never); // tap the active tab again → back to top
  const pull = usePullToRefresh(onRefresh ?? (() => Promise.resolve()));
  return (
    <FormScroll
      innerRef={ref}
      bottom={bottom}
      onScroll={onScroll}
      refreshControl={onRefresh ? <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.ink} /> : undefined}>
      {children}
    </FormScroll>
  );
}

const styles = createStyles(() => ({
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1, minWidth: 0, gap: 2 },
  sticky: { paddingHorizontal: gutter, paddingTop: space[4], paddingBottom: space[3], gap: space[4] },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  tabs: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tab: { flexGrow: 1, flexShrink: 1, minHeight: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  tabOn: { backgroundColor: colors.inverse },
  tabText: { fontSize: 13.5 },
  badge: {
    position: 'absolute',
    top: -5,
    right: 2,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 4,
    borderRadius: 10,
    backgroundColor: colors.lime,
    borderWidth: 2,
    borderColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 11, lineHeight: 13, fontFamily: 'Geist_700Bold' },
}));
