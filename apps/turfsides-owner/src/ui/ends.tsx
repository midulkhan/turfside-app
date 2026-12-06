import { useState } from 'react';
import { Alert, View } from 'react-native';

import { addDays, shortDay, todayDhaka } from '@/lib/format';
import { RangeCalendar } from '@/ui/calendar';
import { Button, Segments, Sheet, T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/**
 * When an offer or promo code runs: no end, until a last day (it stops by itself after it), or
 * between two dates. Used by the new-offer and new-code forms and by "Change end date" on their cards.
 */
export type RunMode = 'open' | 'until' | 'range';
export type Run = { mode: RunMode; from: string; to: string };

export const newRun = (): Run => {
  const today = todayDhaka();
  return { mode: 'open', from: today, to: addDays(today, 6) };
};
/** The dates to send: startsOn / endsOn (null = none). */
export const runDates = (r: Run) => ({
  startsOn: r.mode === 'range' ? r.from : null,
  endsOn: r.mode === 'open' ? null : r.mode === 'until' ? r.to || null : r.to || r.from,
});

/** "Ends 30 Dec" / "No end date", for cards. */
export const endsLabel = (endsOn: string | null) => (endsOn ? `Ends ${shortDay(endsOn)}` : 'No end date');

/** Pick one day on the month calendar; days before `min` can't be picked. */
export function DayCalendar({ value, min, onChange }: { value: string; min?: string; onChange: (d: string) => void }) {
  return (
    <RangeCalendar
      from={value}
      to={value}
      min={min}
      onChange={(r) => {
        if (!min || r.from >= min) onChange(r.from);
      }}
    />
  );
}

export function RunPicker({ value, onChange, what }: { value: Run; onChange: (r: Run) => void; what: string }) {
  const { c } = useTheme();
  const today = todayDhaka();
  return (
    <View style={{ gap: 10 }}>
      <T weight="medium">Ends</T>
      <Segments
        items={[
          { key: 'open', label: 'No end date' },
          { key: 'until', label: 'End date' },
          { key: 'range', label: 'Date range' },
        ]}
        value={value.mode}
        onChange={(mode) => onChange({ ...value, mode, to: value.to || value.from })}
      />
      {value.mode === 'until' ? (
        <DayCalendar value={value.to} min={today} onChange={(to) => onChange({ ...value, to })} />
      ) : value.mode === 'range' ? (
        <RangeCalendar
          from={value.from}
          to={value.to}
          min={today}
          onChange={(r) => {
            if (r.from >= today) onChange({ ...value, ...r });
          }}
        />
      ) : null}
      <T size={12} color={c.dim}>
        {value.mode === 'open'
          ? `Runs until you switch it off. You can add an end date later.`
          : value.mode === 'until'
            ? `${what} from now, and stops by itself after ${shortDay(value.to)}.`
            : value.to
              ? `${what} from ${shortDay(value.from)} and stops by itself after ${shortDay(value.to)}.`
              : 'Now tap the last day.'}
      </T>
    </View>
  );
}

/** "Change end date" on an offer or code card: pick a last day, or remove it. */
export function EndDateSheet({
  visible,
  onClose,
  title,
  endsOn,
  startsOn,
  saving,
  onSave,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  endsOn: string | null;
  startsOn: string | null;
  saving: boolean;
  onSave: (endsOn: string | null, done: () => void, fail: (e: Error) => void) => void;
}) {
  const { c } = useTheme();
  const today = todayDhaka();
  const min = startsOn && startsOn > today ? startsOn : today;
  const [day, setDay] = useState(endsOn && endsOn >= min ? endsOn : addDays(min, 6));
  const save = (d: string | null) =>
    onSave(d, onClose, (e) => Alert.alert('Couldn’t do that', e.message));
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <View style={{ gap: 12 }}>
        <DayCalendar value={day} min={min} onChange={setDay} />
        <T size={12} color={c.dim}>
          It stops by itself after {shortDay(day)}. Bookings already made keep their discount.
        </T>
        <Button label={`End after ${shortDay(day)}`} loading={saving} onPress={() => save(day)} />
        {endsOn ? <Button kind="outline" label="Remove end date" disabled={saving} onPress={() => save(null)} /> : null}
      </View>
    </Sheet>
  );
}
