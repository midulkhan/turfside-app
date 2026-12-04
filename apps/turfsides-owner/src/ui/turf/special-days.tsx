import { useState } from 'react';
import { View } from 'react-native';

import { addDays, shortDay, taka, todayDhaka, weekdayShort } from '@/lib/format';
import { parseTaka, typingProblem, type Draft } from '@/lib/pricing';
import { RangeCalendar } from '@/ui/calendar';
import { confirmDelete } from '@/ui/confirm';
import { Button, Sheet, T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

import { AddButton, Group, RemoveButton, TakaInput } from './bits';

const MAX_DAYS = 62;

/**
 * Holiday and special-day prices: one price per slot on chosen dates (Eid, a final, a local
 * holiday). It wins over every other price rule that day. Past dates aren't shown.
 */
export function SpecialDays({ d, up }: { d: Draft; up: (f: (x: Draft) => Partial<Draft>) => void }) {
  const { c } = useTheme();
  const today = todayDhaka();
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState({ from: '', to: '' });
  const [price, setPrice] = useState('');

  // Neighbouring dates with the same price show as one line ("Eid: Jun 6 – Jun 9").
  const days = Object.entries(d.specialDates)
    .filter(([day]) => day >= today)
    .sort(([a], [b]) => a.localeCompare(b));
  const runs: { from: string; to: string; price: number }[] = [];
  for (const [day, p] of days) {
    const last = runs.at(-1);
    if (last && last.price === p && addDays(last.to, 1) === day) last.to = day;
    else runs.push({ from: day, to: day, price: p });
  }

  const pp = typingProblem(price);
  const value = parseTaka(price);
  const end = range.to || range.from;
  const count = range.from ? Math.round((Date.parse(end) - Date.parse(range.from)) / 86_400_000) + 1 : 0;
  const ok = !!range.from && range.from >= today && count <= MAX_DAYS && !pp && value != null && value > 0;

  const add = () => {
    up((x) => {
      const next = { ...x.specialDates };
      for (let day = range.from; day <= end; day = addDays(day, 1)) next[day] = value!;
      return { specialDates: next };
    });
    setOpen(false);
    setRange({ from: '', to: '' });
    setPrice('');
  };
  const label = (r: { from: string; to: string }) => (r.from === r.to ? `${weekdayShort(r.from)}, ${shortDay(r.from)}` : `${shortDay(r.from)} – ${shortDay(r.to)}`);

  return (
    <Group label="Holiday & special-day prices" hint="One price per slot on the dates you pick, e.g. Eid or a big match day. It beats every other price that day.">
      {runs.length === 0 ? (
        <T size={13} color={c.subtle}>
          No special days coming up.
        </T>
      ) : null}
      {runs.map((r) => (
        <View key={r.from} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: c.line, borderRadius: 14, paddingLeft: 12, paddingVertical: 6 }}>
          <View style={{ flex: 1 }}>
            <T weight="semibold">{label(r)}</T>
            <T size={12.5} color={c.dim}>
              {taka(r.price)} per slot
            </T>
          </View>
          <RemoveButton
            label={`Remove the price for ${label(r)}`}
            onPress={() =>
              confirmDelete({
                title: 'Remove this special price?',
                message: `${label(r)} goes back to the usual prices. Nothing changes for players until you save.`,
                action: 'Remove',
                onConfirm: () =>
                  up((x) => {
                    const next = { ...x.specialDates };
                    for (let day = r.from; day <= r.to; day = addDays(day, 1)) delete next[day];
                    return { specialDates: next };
                  }),
              })
            }
          />
        </View>
      ))}
      <AddButton label="Add special-day price" onPress={() => setOpen(true)} />

      <Sheet visible={open} onClose={() => setOpen(false)} title="Special-day price">
        <T size={13} color={c.dim}>
          Tap a day, or the first and last day of a holiday.
        </T>
        <RangeCalendar from={range.from} to={range.to} onChange={setRange} />
        <TakaInput label="Price per slot on these days" value={price} onChange={setPrice} error={!!pp} placeholder="Price per slot" />
        {pp ? (
          <T size={12} color={c.danger}>
            {pp}
          </T>
        ) : range.from && range.from < today ? (
          <T size={12} color={c.danger}>
            Pick today or a later day.
          </T>
        ) : count > MAX_DAYS ? (
          <T size={12} color={c.danger}>
            Pick up to {MAX_DAYS} days at a time.
          </T>
        ) : null}
        <Button label={count > 1 ? `Use for ${count} days` : 'Use this price'} disabled={!ok} onPress={add} />
      </Sheet>
    </Group>
  );
}
