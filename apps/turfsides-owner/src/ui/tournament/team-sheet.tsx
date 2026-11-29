import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';

import { useDeleteTeam, useSaveTeam } from '@/api/queries';
import type { Team, TeamInput } from '@/api/types';
import { Button, Field, Sheet, T } from '@/ui/kit';
import { Switch } from '@/ui/switch';
import { useTheme } from '@/ui/theme';

/** Body for saving a team with only some fields changed (the API wants every field). */
export const teamBody = (t: Team, patch: Partial<TeamInput> = {}): TeamInput => ({
  name: t.name,
  captainName: t.captainName,
  captainPhone: t.captainPhone,
  players: t.players,
  paid: t.paid,
  ...(t.note ? { note: t.note } : {}),
  ...patch,
});

/** Add a team (team = null) or edit one. The form starts fresh each time the sheet opens. */
export function TeamSheet(props: { open: boolean; onClose: () => void; tournamentId: string; team: Team | null; teamSize: number }) {
  return (
    <Sheet visible={props.open} onClose={props.onClose} title={props.team ? 'Edit team' : 'Add team'}>
      {props.open ? <TeamForm key={props.team?.id ?? 'new'} {...props} /> : null}
    </Sheet>
  );
}

function TeamForm({
  onClose,
  tournamentId,
  team,
  teamSize,
}: {
  onClose: () => void;
  tournamentId: string;
  team: Team | null;
  teamSize: number;
}) {
  const { c } = useTheme();
  const save = useSaveTeam();
  const remove = useDeleteTeam();
  const [name, setName] = useState(team?.name ?? '');
  const [captain, setCaptain] = useState(team?.captainName ?? '');
  const [phone, setPhone] = useState(team?.captainPhone ?? '');
  const [players, setPlayers] = useState(String(team ? team.players : teamSize));
  const [paid, setPaid] = useState(team?.paid ?? false);
  const [note, setNote] = useState(team?.note ?? '');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const n = Number(players.trim() || '0');
  const errs = {
    name: name.trim().length < 2 ? 'Enter the team’s name (at least 2 letters).' : null,
    captain: captain.trim().length < 2 ? 'Enter the captain’s name.' : null,
    phone: phone.trim().replace(/\D/g, '').length < 6 ? 'Enter the captain’s phone number.' : null,
    players: !/^\d*$/.test(players.trim()) || n > 40 ? 'Players must be a whole number up to 40.' : null,
    note: note.trim().length > 300 ? 'Keep the note under 300 characters.' : null,
  };
  const valid = !Object.values(errs).some(Boolean);
  const show = (k: keyof typeof errs) => (tried ? errs[k] : null);

  const submit = () => {
    setTried(true);
    setError(null);
    if (!valid) return;
    const body: TeamInput = {
      name: name.trim(),
      captainName: captain.trim(),
      captainPhone: phone.trim(),
      players: n,
      paid,
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    save.mutate({ id: tournamentId, teamId: team?.id, body }, { onSuccess: onClose, onError: (e) => setError(e.message) });
  };

  const confirmRemove = () => {
    if (!team) return;
    Alert.alert('Remove this team?', `${team.name} comes off the tournament.${team.paid ? ' They have paid: refund them yourself.' : ''}`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove team',
        style: 'destructive',
        onPress: () => remove.mutate({ id: tournamentId, teamId: team.id }, { onSuccess: onClose, onError: (e) => setError(e.message) }),
      },
    ]);
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flexShrink: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 14, paddingBottom: 4 }}>
        <Field label="Team name" value={name} onChangeText={setName} maxLength={60} placeholder="Dhanmondi Strikers" error={show('name')} />
        <Field label="Captain" value={captain} onChangeText={setCaptain} maxLength={80} autoComplete="name" error={show('captain')} />
        <Field
          label="Captain’s phone"
          value={phone}
          onChangeText={setPhone}
          maxLength={20}
          keyboardType="phone-pad"
          autoComplete="tel"
          placeholder="017XXXXXXXX"
          error={show('phone')}
        />
        <Field label="Players" value={players} onChangeText={setPlayers} maxLength={2} keyboardType="number-pad" error={show('players')} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
          <T weight="medium" style={{ flex: 1 }}>
            Entry fee paid
          </T>
          <Switch value={paid} onValueChange={setPaid} accessibilityLabel="Entry fee paid" />
        </View>
        <Field label="Note" value={note} onChangeText={setNote} maxLength={300} multiline placeholder="Optional" error={show('note')} />
        {error ? (
          <T size={13} color={c.danger}>
            {error}
          </T>
        ) : null}
        <Button label={team ? 'Save team' : 'Add team'} loading={save.isPending} disabled={remove.isPending} onPress={submit} />
        {team ? (
          <Button kind="danger" label="Remove team" loading={remove.isPending} disabled={save.isPending} onPress={confirmRemove} />
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
