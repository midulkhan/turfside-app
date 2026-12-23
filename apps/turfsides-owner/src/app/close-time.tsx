import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAddBlock } from '@/api/queries';
import type { BlockKind } from '@/api/types';
import { useVenue } from '@/api/venue';
import { addDays, shortDay, todayDhaka } from '@/lib/format';
import { Button, Card, Field, Header, Segments, T, goBack, KeyboardScreen } from '@/ui/kit';
import { RangeCalendar } from '@/ui/calendar';
import { DayCalendar } from '@/ui/ends';
import { useLeaveGuard } from '@/ui/leave-guard';
import { TurfPicker } from '@/ui/parts';
import { useTheme } from '@/ui/theme';
import { timeText, TimeField } from '@/ui/time-field';

const KINDS: { key: BlockKind; label: string }[] = [
  { key: 'closed', label: 'Closed' },
  { key: 'maintenance', label: 'Maintenance' },
  { key: 'event', label: 'Event' },
  { key: 'private', label: 'Private / corporate' },
];
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);

/** Close time: one day or several, the whole day or from–to, with a kind and a reason. */
export default function CloseTime() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const p = useLocalSearchParams<{ day?: string; start?: string; end?: string }>();
  const { venue, venues } = useVenue();
  const add = useAddBlock();
  const today = todayDhaka();

  const [span, setSpan] = useState<'one' | 'many'>('one');
  const [from, setFrom] = useState(p.day ?? todayDhaka());
  const [to, setTo] = useState(addDays(p.day ?? todayDhaka(), 1));
  const [whole, setWhole] = useState<'whole' | 'times'>(p.start ? 'times' : 'whole');
  const [start, setStart] = useState(p.start ?? '18:00');
  const [end, setEnd] = useState(p.end ?? '19:00');
  const [kind, setKind] = useState<BlockKind>('closed');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const problem = !isDay(from)
    ? 'Pick a day.'
    : span === 'many' && (!isDay(to) || to < from)
      ? 'Pick the last day on the calendar.'
      : span === 'many' && daysBetween(from, to) > 91
        ? 'Close at most 92 days at a time.'
        : whole === 'times' && (!isTime(start) || !isTime(end))
          ? 'Pick both times.'
          : whole === 'times' && start === end
            ? 'Pick an end time different from the start.'
            : null;
  // What the button will close, in words.
  const what = `${span === 'many' && isDay(to) && to >= from ? `${shortDay(from)} – ${shortDay(to)}` : shortDay(from)}, ${
    whole === 'whole' ? 'the whole day' : `${timeText(start)} – ${timeText(end)}${end < start ? ' (next day)' : ''}`
  }`;

  const form = JSON.stringify([span, from, to, whole, start, end, kind, reason.trim()]);
  const [opened] = useState(form);
  const leave = useLeaveGuard(form !== opened && !add.isPending, { title: 'Discard changes?', message: 'This time isn’t closed yet.' });

  const save = () => {
    setError(null);
    if (problem || !venue) return setError(problem);
    add.mutate(
      {
        venueId: venue.id,
        from,
        to: span === 'many' ? to : undefined,
        start: whole === 'times' ? start : undefined,
        end: whole === 'times' ? end : undefined,
        kind,
        reason: reason.trim() || undefined,
      },
      {
        onSuccess: () =>
          leave(() => {
            goBack();
            Alert.alert('Time closed', `${what}. Players can’t book it. To open it again, tap it on the day or go to Closures.`);
          }),
        onError: (e) => setError(e.message),
      },
    );
  };

  return (
    <KeyboardScreen style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Close time" subtitle="Players can’t book closed time" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 24, gap: 18 }} keyboardShouldPersistTaps="handled">
        {venues.length > 1 ? (
          <View style={{ gap: 6 }}>
            <T size={13} weight="medium" color={c.dim}>
              Turf
            </T>
            <TurfPicker allowAll={false} />
          </View>
        ) : null}
        <Segments items={[{ key: 'one', label: 'One day' }, { key: 'many', label: 'Several days' }]} value={span} onChange={setSpan} />
        {/* Pick days on the calendar: typing YYYY-MM-DD on a phone is slow and easy to get wrong. */}
        <View style={{ gap: 8 }}>
          <T size={13} weight="medium" color={c.dim}>
            {span === 'many'
              ? `${shortDay(from)} – ${to >= from ? shortDay(to) : 'pick the last day'}`
              : shortDay(from)}
          </T>
          {span === 'many' ? (
            <RangeCalendar from={from} to={to} min={today} onChange={(r) => { setFrom(r.from); setTo(r.to); }} />
          ) : (
            <DayCalendar value={from} min={today} onChange={setFrom} />
          )}
        </View>
        <Segments items={[{ key: 'whole', label: 'Whole day' }, { key: 'times', label: 'From – to' }]} value={whole} onChange={setWhole} />
        {whole === 'whole' ? (
          <T size={12} color={c.dim}>
            From opening to closing time.
          </T>
        ) : (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <TimeField label="From" value={start} onChange={setStart} />
            </View>
            <View style={{ flex: 1 }}>
              <TimeField label="To" value={end} onChange={setEnd} hint={end < start ? 'After midnight, the next day' : undefined} />
            </View>
          </View>
        )}
        <View style={{ gap: 8 }}>
          <T size={13} weight="medium" color={c.dim}>
            Why
          </T>
          <Segments items={KINDS} value={kind} onChange={setKind} />
        </View>
        <Field label="Reason (optional)" value={reason} onChangeText={setReason} placeholder="Lighting repair" maxLength={200} />
        {error ? (
          <Card tone="orange">
            <T size={13} color={c.orange}>
              {error}
            </T>
          </Card>
        ) : null}
        {problem ? null : (
          <T size={13} color={c.dim}>
            Closes {what}.
          </T>
        )}
        <Button label="Close this time" loading={add.isPending} onPress={save} />
      </ScrollView>
    </KeyboardScreen>
  );
}
