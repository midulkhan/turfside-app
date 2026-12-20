import { router, type Href } from 'expo-router';
import { Archive, ChevronRight, Clock, Plus, Tag, Timer, Trophy } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useArchivedVenues, useVenues } from '@/api/queries';
import type { Venue } from '@/api/types';
import { dhakaDateTime, taka } from '@/lib/format';
import { SPORT_LABEL, fromPrice, hoursLabel, sessionsLabel, sportsOf } from '@/lib/pricing';
import { PitchIcon } from '@/ui/auth';
import { Button, Card, Empty, ErrorNote, Header, Loading, Sheet, T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';
import { StatusBadge } from '@/ui/turf/top';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';

const open = (id: string) => router.push(`/turf/${id}` as Href);

/** The owner's turfs (the website's /turfs): one card each, tap to edit. */
export default function Turfs() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const q = useVenues();
  const pull = usePullToRefresh(q.refetch);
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
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={c.dim} />}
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
        <Archived />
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
            <InfoChip icon={<Trophy size={13} color={c.dim} />} label={sportsOf(v).map((s) => SPORT_LABEL[s]).join(' · ')} />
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

/**
 * Turfs the owner deleted. They're archived, not erased: every booking and record is kept. Owners
 * can only look; restoring or removing one for good is done by TurfSides (admin).
 */
function Archived() {
  const { c } = useTheme();
  const q = useArchivedVenues();
  const [shown, setShown] = useState<Venue | null>(null);
  const list = q.data ?? [];
  if (!list.length) return null;
  return (
    <View style={{ gap: 10, marginTop: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Archive size={17} color={c.dim} />
        <T size={16} weight="semibold" style={{ flex: 1 }}>
          Archived
        </T>
        <T size={13} color={c.dim}>
          {list.length} turf{list.length === 1 ? '' : 's'}
        </T>
      </View>
      <T size={12.5} color={c.dim}>
        Deleted turfs stay here with all their bookings and history. Players can’t see them.
      </T>
      <Card style={{ padding: 0, borderRadius: 20, overflow: 'hidden' }}>
        {list.map((v, i) => (
          <Pressable
            key={v.id}
            accessibilityRole="button"
            accessibilityLabel={`${v.name}, archived`}
            onPress={() => setShown(v)}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: c.line, backgroundColor: pressed ? c.muted : 'transparent' })}
          >
            <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center' }}>
              <Archive size={18} color={c.dim} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <T weight="semibold" color={c.dim} numberOfLines={1}>
                {v.name}
              </T>
              <T size={12} color={c.subtle} numberOfLines={1}>
                {[v.ref, v.archivedAt ? `Archived ${dhakaDateTime(v.archivedAt)}` : 'Archived'].filter(Boolean).join(' · ')}
              </T>
            </View>
            <ChevronRight size={18} color={c.subtle} />
          </Pressable>
        ))}
      </Card>

      <Sheet visible={!!shown} onClose={() => setShown(null)} title={shown?.name ?? ''}>
        {shown ? (
          <View style={{ gap: 12 }}>
            <Card style={{ padding: 0, borderRadius: 18, overflow: 'hidden' }}>
              {[
                ['Turf ID', shown.ref ?? '–'],
                ['Area', [shown.area, shown.city].filter(Boolean).join(', ')],
                ['Hours', hoursLabel(shown.schedule.opens, shown.schedule.closes)],
                ['Sessions', sessionsLabel(shown)],
                ['Price', `from ${taka(fromPrice(shown))}/slot`],
                ['Archived', shown.archivedAt ? dhakaDateTime(shown.archivedAt) : '–'],
              ].map(([k, val], i) => (
                <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingHorizontal: 14, paddingVertical: 11, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}>
                  <T size={13} color={c.dim}>
                    {k}
                  </T>
                  <T size={13} weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }} align="right">
                    {val}
                  </T>
                </View>
              ))}
            </Card>
            <T size={12.5} color={c.dim}>
              Kept with all its bookings, payments and history. To bring it back or remove it for good, contact TurfSides support.
            </T>
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}
