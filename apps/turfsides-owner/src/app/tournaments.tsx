import { router } from 'expo-router';
import { Plus } from 'lucide-react-native';
import { Image, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useIsStaff, useTournaments } from '@/api/queries';
import type { Tournament } from '@/api/types';
import { useVenue } from '@/api/venue';
import { taka, todayDhaka } from '@/lib/format';
import { Badge, Button, Card, Empty, ErrorNote, Header, Loading, T } from '@/ui/kit';
import { dayRange, editTournamentHref, STATUS, tournamentHref } from '@/ui/tournament/meta';
import { useTheme } from '@/ui/theme';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';

export default function Tournaments() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { filterId } = useVenue();
  const q = useTournaments(filterId);
  const pull = usePullToRefresh(q.refetch);
  const today = todayDhaka();
  const list = q.data ?? [];
  const current = list.filter((t) => t.endsOn >= today && t.status !== 'cancelled' && t.status !== 'completed');
  const past = list.filter((t) => !current.includes(t));
  const create = () => router.push(editTournamentHref());
  const staff = useIsStaff();

  // Tournaments are the owner's (staff can land here from a notification).
  if (staff) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Tournaments" />
        <Empty title="Owner only" body="Only the turf owner manages tournaments." />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header
        title="Tournaments"
        right={
          <Button small label="New" icon={(fg) => <Plus size={16} color={fg} />} onPress={create} accessibilityLabel="New tournament" />
        }
      />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 10 }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}>
        <T size={13} color={c.dim} style={{ paddingHorizontal: 4 }}>
          Host tournaments at your turf: entry fees, teams, prizes and rules in one place.
        </T>
        {q.isPending ? (
          <Loading />
        ) : q.error && !q.data ? (
          <ErrorNote error={q.error} onRetry={() => void q.refetch()} />
        ) : list.length === 0 ? (
          <Empty
            title="No tournaments yet"
            body="Create one with its dates, entry fee, prizes and terms. Add teams as they register."
            action={<Button label="New tournament" icon={(fg) => <Plus size={18} color={fg} />} onPress={create} />}
          />
        ) : (
          [
            { title: 'Upcoming & running', items: current },
            { title: 'Past & cancelled', items: past },
          ]
            .filter((g) => g.items.length)
            .map((g) => (
              <View key={g.title} style={{ gap: 10 }}>
                <T size={13} weight="semibold" color={c.dim} style={{ marginTop: 8, paddingHorizontal: 4 }}>
                  {g.title}
                </T>
                {g.items.map((t) => (
                  <Row key={t.id} t={t} />
                ))}
              </View>
            ))
        )}
      </ScrollView>
    </View>
  );
}

function Row({ t }: { t: Tournament }) {
  const { c } = useTheme();
  const s = STATUS[t.status];
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${t.title}, ${s.label}`} onPress={() => router.push(tournamentHref(t.id))}>
      {({ pressed }) => (
        <Card style={{ padding: 0, overflow: 'hidden', opacity: pressed ? 0.9 : 1 }}>
          {t.coverUrl ? (
            <Image source={{ uri: t.coverUrl }} style={{ width: '100%', aspectRatio: 16 / 7, backgroundColor: c.chip }} />
          ) : null}
          <View style={{ padding: 14, gap: 6 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
              <T weight="semibold" style={{ flex: 1 }}>
                {t.title}
              </T>
              <Badge label={s.label} tone={s.tone} />
            </View>
            <T size={12} color={c.dim}>
              {dayRange(t)} · {t.venue.name}
            </T>
            <T size={12} color={c.dim}>
              {t.format}
            </T>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 2 }}>
              <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: c.chip, overflow: 'hidden' }}>
                <View
                  style={{
                    width: `${Math.min(100, (t.teams / Math.max(1, t.maxTeams)) * 100)}%`,
                    height: '100%',
                    backgroundColor: c.barOn,
                  }}
                />
              </View>
              <T size={12} color={c.dim} tabular>
                teams {t.teams}/{t.maxTeams} · {t.entryFee ? `${taka(t.entryFee)} entry` : 'Free entry'}
              </T>
            </View>
          </View>
        </Card>
      )}
    </Pressable>
  );
}
