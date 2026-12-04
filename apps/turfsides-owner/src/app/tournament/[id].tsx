import * as Linking from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import { Pencil, Phone, Plus, Trash2 } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Alert, Image, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDeleteTournament, useSaveTeam, useTournament } from '@/api/queries';
import type { Team, Tournament } from '@/api/types';
import { shortDay, taka } from '@/lib/format';
import { Badge, Button, Card, ErrorNote, Header, Loading, SectionTitle, T, goBack } from '@/ui/kit';
import { dayRange, editTournamentHref, hours, sportLabel, STATUS } from '@/ui/tournament/meta';
import { TeamSheet, teamBody } from '@/ui/tournament/team-sheet';
import { useTheme } from '@/ui/theme';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';

export default function TournamentDetail() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useTournament(id);
  const pull = usePullToRefresh(q.refetch);
  const del = useDeleteTournament();
  const [sheet, setSheet] = useState<{ team: Team | null } | null>(null);
  const t = q.data;

  if (!t) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Tournament" />
        <View style={{ padding: 20 }}>{q.error ? <ErrorNote error={q.error} onRetry={() => void q.refetch()} /> : <Loading />}</View>
      </View>
    );
  }

  const s = STATUS[t.status];
  const teams = t.teamList ?? [];
  const full = t.teams >= t.maxTeams;

  const confirmDelete = () =>
    Alert.alert(
      'Delete this tournament?',
      `${t.title} and its teams are deleted for good. To keep its history, set it to Cancelled instead.`,
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => del.mutate(t.id, { onSuccess: goBack, onError: (e) => Alert.alert('Couldn’t delete it', e.message) }),
        },
      ],
    );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header
        title="Tournament"
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Edit tournament"
            hitSlop={8}
            onPress={() => router.push(editTournamentHref(t.id))}
            style={{ width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}>
            <Pencil size={20} color={c.text} />
          </Pressable>
        }
      />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 28, gap: 14 }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}>
        {t.coverUrl ? (
          <Image
            source={{ uri: t.coverUrl }}
            style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: 16, backgroundColor: c.chip }}
            accessibilityLabel="Cover photo"
          />
        ) : null}

        <View style={{ gap: 8 }}>
          <Badge label={s.label} tone={s.tone} />
          <T size={22} weight="bold" selectable>
            {t.title}
          </T>
          <T size={13} color={c.dim}>
            {s.hint}
          </T>
        </View>

        <Card style={{ gap: 10 }}>
          <Line label="Dates" value={dayRange(t)} />
          <Line label="Hours" value={`${hours(t)} each day`} />
          {t.registrationCloses ? <Line label="Registration closes" value={shortDay(t.registrationCloses)} /> : null}
          <Line label="Turf" value={t.venue.name} />
          <Line label="Format" value={`${sportLabel(t.sport)} · ${t.format} · ${t.teamSize} per team`} />
          <Line label="Entry fee" value={t.entryFee ? `${taka(t.entryFee)} per team` : 'Free entry'} />
          {t.contactPhone ? (
            <Line
              label="Contact"
              value={t.contactPhone}
              onPress={() => void Linking.openURL(`tel:${(t.contactPhone ?? '').replace(/[^\d+]/g, '')}`)}
            />
          ) : null}
          {/* The server only closes the turf while the tournament is open for entries or entries are closed. */}
          <Line
            label="Turf bookings"
            value={
              !t.blockTurf || t.status === 'cancelled'
                ? 'Stay open'
                : t.status === 'draft'
                  ? 'Close once it’s open for entries'
                  : 'Closed during its hours'
            }
          />
        </Card>

        {t.prizes ? <TextCard title="Prizes" body={t.prizes} /> : null}
        {t.description ? <TextCard title="Description" body={t.description} /> : null}
        {t.terms ? <TextCard title="Terms & conditions" body={t.terms} /> : null}

        <Money t={t} />

        <View style={{ gap: 10 }}>
          <SectionTitle title="Teams" />
          <Card style={{ gap: 8 }}>
            <T size={13} color={c.dim} tabular>
              {t.teams} of {t.maxTeams} places{full ? ' · full' : ''}
            </T>
            <View style={{ height: 8, borderRadius: 4, backgroundColor: c.chip, overflow: 'hidden' }}>
              <View
                style={{ width: `${Math.min(100, (t.teams / Math.max(1, t.maxTeams)) * 100)}%`, height: '100%', backgroundColor: c.barOn }}
              />
            </View>
          </Card>
          {teams.length === 0 ? (
            <T size={13} color={c.dim} align="center" style={{ paddingVertical: 12 }}>
              No teams yet. Add them as they register.
            </T>
          ) : (
            teams.map((team) => <TeamRow key={team.id} t={t} team={team} onEdit={() => setSheet({ team })} />)
          )}
          <Button
            kind="outline"
            label="Add team"
            icon={(fg) => <Plus size={18} color={fg} />}
            disabled={full}
            onPress={() => setSheet({ team: null })}
          />
          {full ? (
            <T size={12} color={c.dim} align="center">
              All places are taken. Raise “Teams (max)” to add more.
            </T>
          ) : null}
        </View>

        <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
          <Button
            kind="outline"
            label="Edit"
            icon={(fg) => <Pencil size={16} color={fg} />}
            onPress={() => router.push(editTournamentHref(t.id))}
            style={{ flex: 1 }}
          />
          <Button
            kind="danger"
            label="Delete"
            icon={(fg) => <Trash2 size={16} color={fg} />}
            loading={del.isPending}
            onPress={confirmDelete}
            style={{ flex: 1 }}
          />
        </View>
      </ScrollView>

      <TeamSheet open={!!sheet} onClose={() => setSheet(null)} tournamentId={t.id} team={sheet?.team ?? null} teamSize={t.teamSize} />
    </View>
  );
}

function Line({ label, value, onPress }: { label: string; value: string; onPress?: () => void }) {
  const { c } = useTheme();
  const v = (
    <T size={14} weight="medium" align="right" style={{ flex: 1 }} color={onPress ? c.limeText : undefined}>
      {value}
    </T>
  );
  return (
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
      <T size={13} color={c.dim} style={{ width: 130 }}>
        {label}
      </T>
      {onPress ? (
        <Pressable accessibilityRole="link" accessibilityLabel={`Call ${value}`} onPress={onPress} style={{ flex: 1 }} hitSlop={6}>
          {v}
        </Pressable>
      ) : (
        v
      )}
    </View>
  );
}

function TextCard({ title, body }: { title: string; body: string }) {
  return (
    <Card style={{ gap: 6 }}>
      <T size={15} weight="semibold">
        {title}
      </T>
      <T size={14} selectable style={{ lineHeight: 20 }}>
        {body}
      </T>
    </Card>
  );
}

function Money({ t }: { t: Tournament }) {
  const { c } = useTheme();
  const unpaid = Math.max(0, t.teams - t.paidTeams);
  return (
    <Card tone="lime" style={{ gap: 12 }}>
      <View style={{ gap: 2 }}>
        <T size={13} color={c.dim}>
          Entry fees collected
        </T>
        <T size={26} weight="bold" tabular>
          {taka(t.collected)}
        </T>
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Stat label="Paid" value={String(t.paidTeams)} />
        <Stat label="Unpaid" value={String(unpaid)} />
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Stat label="Fee per team" value={t.entryFee ? taka(t.entryFee) : 'Free'} />
        <Stat label="Most it could collect" value={taka(t.entryFee * t.maxTeams)} />
      </View>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <T size={12} color={c.dim}>
        {label}
      </T>
      <T size={16} weight="semibold" tabular>
        {value}
      </T>
    </View>
  );
}

function TeamRow({ t, team, onEdit }: { t: Tournament; team: Team; onEdit: () => void }) {
  const { c } = useTheme();
  const save = useSaveTeam();
  const togglePaid = () =>
    save.mutate(
      { id: t.id, teamId: team.id, body: teamBody(team, { paid: !team.paid }) },
      { onError: (e) => Alert.alert('Couldn’t update the team', e.message) },
    );
  return (
    <Card style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T weight="semibold">{team.name}</T>
          <T size={13} color={c.dim}>
            {team.captainName} · {team.players} player{team.players === 1 ? '' : 's'}
          </T>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${team.paid ? 'Paid' : 'Unpaid'}. Mark as ${team.paid ? 'unpaid' : 'paid'}`}
          accessibilityState={{ busy: save.isPending }}
          disabled={save.isPending}
          hitSlop={8}
          onPress={togglePaid}
          style={{ opacity: save.isPending ? 0.5 : 1 }}>
          <Badge label={team.paid ? 'Paid' : 'Unpaid'} tone={team.paid ? 'success' : 'warning'} />
        </Pressable>
      </View>
      {team.note ? (
        <T size={12} color={c.dim}>
          {team.note}
        </T>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button
          small
          kind="outline"
          label={team.captainPhone}
          accessibilityLabel={`Call ${team.captainName} on ${team.captainPhone}`}
          icon={(fg) => <Phone size={14} color={fg} />}
          onPress={() => void Linking.openURL(`tel:${team.captainPhone.replace(/[^\d+]/g, '')}`)}
          style={{ flex: 1 }}
        />
        <Button
          small
          kind="outline"
          label="Edit"
          icon={(fg) => <Pencil size={14} color={fg} />}
          onPress={onEdit}
          accessibilityLabel={`Edit ${team.name}`}
        />
      </View>
    </Card>
  );
}
