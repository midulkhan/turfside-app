import { router, type Href } from 'expo-router';
import { Clock, Plus, Tag, Timer } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useVenues } from '@/api/queries';
import type { Venue } from '@/api/types';
import { taka } from '@/lib/format';
import { fromPrice, hoursLabel, sessionsLabel } from '@/lib/pricing';
import { PitchIcon } from '@/ui/auth';
import { Button, Card, Empty, ErrorNote, Header, Loading, T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';
import { StatusBadge } from '@/ui/turf/top';

const open = (id: string) => router.push(`/turf/${id}` as Href);

/** The owner's turfs (the website's /turfs): one card each, tap to edit. */
export default function Turfs() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const q = useVenues();
  const list = q.data ?? [];

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header
        title="Turfs"
        subtitle={q.data ? `${list.length} turf${list.length === 1 ? '' : 's'}` : undefined}
        right={<Button small label="Add turf" icon={(fg) => <Plus size={16} color={fg} />} onPress={() => open('new')} />}
      />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 12 }}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={c.dim} />}
      >
        {q.isPending ? (
          <Loading label="Loading turfs…" />
        ) : q.error && !q.data ? (
          <ErrorNote error={q.error} onRetry={() => void q.refetch()} />
        ) : list.length === 0 ? (
          <Empty title="No turfs yet" body="Add your turf with its sessions, prices and photos so players can book it." action={<Button label="Add turf" onPress={() => open('new')} />} />
        ) : (
          list.map((v) => <TurfCard key={v.id} v={v} />)
        )}
      </ScrollView>
    </View>
  );
}

function TurfCard({ v }: { v: Venue }) {
  const { c } = useTheme();
  const cover = v.photos[0];
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${v.name}`} onPress={() => open(v.id)} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <View style={{ height: 150, backgroundColor: c.muted, alignItems: 'center', justifyContent: 'center' }}>
          {cover ? (
            <Image source={{ uri: cover }} style={{ width: '100%', height: '100%' }} resizeMode="cover" accessibilityIgnoresInvertColors />
          ) : (
            <PitchIcon size={40} color={c.subtle} />
          )}
          <View style={{ position: 'absolute', top: 10, left: 10 }}>
            <StatusBadge status={v.status} />
          </View>
        </View>
        <View style={{ padding: 14, gap: 8 }}>
          <View>
            <T size={17} weight="semibold" numberOfLines={1}>
              {v.name}
            </T>
            <T size={13} color={c.dim} numberOfLines={1}>
              {[v.ref, [v.area, v.city].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}
            </T>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <InfoChip icon={<Clock size={13} color={c.dim} />} label={hoursLabel(v.schedule.opens, v.schedule.closes)} />
            <InfoChip icon={<Timer size={13} color={c.dim} />} label={sessionsLabel(v)} />
            <InfoChip icon={<Tag size={13} color={c.dim} />} label={`from ${taka(fromPrice(v))}/slot`} />
          </View>
        </View>
      </Card>
    </Pressable>
  );
}

function InfoChip({ icon, label }: { icon: ReactNode; label: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: c.chip, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 }}>
      {icon}
      <T size={12} weight="medium" color={c.dim}>
        {label}
      </T>
    </View>
  );
}
