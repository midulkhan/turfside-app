import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { taka, timeRange } from '@/lib/format';
import { WEEKDAYS, DAY_SHORT, bandProblems, lengthLabel, preview, priceProblem, rulesOf, typingProblem, uid, weekdayProblems, isTime, toMin, type PriceTag } from '@/lib/pricing';
import { T } from '@/ui/kit';
import { confirmDelete } from '@/ui/confirm';
import { useTheme } from '@/ui/theme';

import { SpecialDays } from './special-days';
import { AddButton, Chip, DayChips, Group, Problems, RangeHeadings, RangePriceRow, RemoveButton, SectionCard, TakaInput, type EditorProps } from './bits';

const TAG: Record<PriceTag, string> = { std: 'std', time: 'time', day: 'day', set: 'set' };

/** 4. Prices: standard, time-of-day and weekday prices, and what players will pay. */
export function Prices({ d, up, err, at, section }: EditorProps) {
  const { c } = useTheme();
  const tried = !!err('standard') || !!err('bands') || !!err('weekday') || !!err('sets') || !!err('name');
  const stdProblem = typingProblem(d.standard) ?? err('standard');

  return (
    <SectionCard title="Prices" help="One price for everything, or different prices by time of day or weekday." onLayout={section('prices')}>
      <Group
        label="Standard price per slot *"
        onLayout={at('standard')}
        error={stdProblem}
        hint={
          d.perHour
            ? `This turf is priced by time: prices here are for a ${lengthLabel(d.perHour.len)} session, and longer or shorter sessions cost in proportion.`
            : 'What one session costs, whatever its length, unless a rule below says otherwise.'
        }>
        <TakaInput label="Standard price per slot" value={d.standard} onChange={(standard) => up(() => ({ standard }))} error={!!stdProblem} />
      </Group>

      <Group
        label="Time-of-day prices"
        onLayout={at('bands')}
        hint={
          d.perHour
            ? 'Sessions starting in this time use this price, e.g. 6:00–11:00 PM on Fri and Sat.'
            : 'Each one is a session of its own, e.g. 7:30–9:30 PM ৳1,660 on Fri and Sat. The rest of the day is split into 1 hour sessions around it.'
        }>
        {d.bands.length === 0 ? (
          <T size={13} color={c.subtle}>
            No time-of-day prices. Every session uses the standard price.
          </T>
        ) : null}
        {d.bands.map((b) => {
          const set = (p: Partial<typeof b>) => up((x) => ({ bands: x.bands.map((y) => (y.id === b.id ? { ...y, ...p } : y)) }));
          const pp = typingProblem(b.price) ?? (tried ? priceProblem(b.price) : null);
          return (
            <View key={b.id} style={{ borderWidth: 1, borderColor: c.line, borderRadius: 14, padding: 10, gap: 10 }}>
              <RangeHeadings start="From" end="To" price="Price per slot" />
              <RangePriceRow
                start={b.from}
                end={b.to}
                price={b.price}
                onChange={(p) => set({ ...(p.start !== undefined ? { from: p.start } : {}), ...(p.end !== undefined ? { to: p.end } : {}), ...(p.price !== undefined ? { price: p.price } : {}) })}
                timeError={(!isTime(b.from) && (tried || b.from.length >= 5)) || (!isTime(b.to) && (tried || b.to.length >= 5))}
                priceError={!!pp}
                labels={{ start: 'From', end: 'To', price: 'Time price', remove: 'Remove time price' }}
                onRemove={() =>
                  confirmDelete({
                    title: 'Remove this time price?',
                    message: `${isTime(b.from) && isTime(b.to) ? timeRange(toMin(b.from), toMin(b.to)) : 'This time'} goes back to the standard price. Nothing changes for players until you save.`,
                    action: 'Remove',
                    onConfirm: () => up((x) => ({ bands: x.bands.filter((y) => y.id !== b.id) })),
                  })
                }
              />
              {pp ? (
                <T size={12} color={c.danger}>
                  {pp}
                </T>
              ) : null}
              <DayChips value={b.days} onChange={(days) => set({ days })} />
              <T size={12} color={c.dim}>
                {b.days.length ? 'Only on these days.' : 'No days picked = every day.'}
              </T>
            </View>
          );
        })}
        <Problems items={d.bands.length ? bandProblems(d).filter((p) => tried || !/pick a start and an end|Enter a price/.test(p)) : []} />
        {d.bands.length < 24 ? (
          <AddButton label="Add time price" onPress={() => up((x) => ({ bands: [...x.bands, { id: uid('b'), from: '19:30', to: '21:30', price: x.standard, days: [] }] }))} />
        ) : null}
      </Group>

      <Group label="Weekday prices" onLayout={at('weekday')} hint="A different price per slot on chosen days, every week. e.g. Friday and Saturday ৳2,000 per slot.">
        {d.weekday.length === 0 ? (
          <T size={13} color={c.subtle}>
            No weekday prices. Every day uses the standard price.
          </T>
        ) : null}
        {d.weekday.map((w) => {
          const set = (p: Partial<typeof w>) => up((x) => ({ weekday: x.weekday.map((y) => (y.id === w.id ? { ...y, ...p } : y)) }));
          const pp = typingProblem(w.price) ?? (tried ? priceProblem(w.price) : null);
          return (
            <View key={w.id} style={{ borderWidth: 1, borderColor: c.line, borderRadius: 14, padding: 10, gap: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <TakaInput label="Weekday price" value={w.price} onChange={(price) => set({ price })} error={!!pp} style={{ flex: 1 }} />
                <RemoveButton
                  label="Remove weekday price"
                  onPress={() =>
                    confirmDelete({
                      title: 'Remove this weekday price?',
                      message: `${w.days.length ? w.days.map((y) => DAY_SHORT[y]).join(', ') : 'Those days'} go back to the standard price. Nothing changes for players until you save.`,
                      action: 'Remove',
                      onConfirm: () => up((x) => ({ weekday: x.weekday.filter((y) => y.id !== w.id) })),
                    })
                  }
                />
              </View>
              {pp ? (
                <T size={12} color={c.danger}>
                  {pp}
                </T>
              ) : null}
              <DayChips value={w.days} onChange={(days) => set({ days })} />
            </View>
          );
        })}
        <Problems items={d.weekday.length ? weekdayProblems(d).filter((p) => tried || !/Enter a price|Pick the days/.test(p)) : []} />
        <AddButton
          label="Add weekday price"
          onPress={() =>
            up((x) => {
              const used = new Set(x.weekday.flatMap((y) => y.days));
              const days = (['fri', 'sat'] as const).filter((y) => !used.has(y));
              return { weekday: [...x.weekday, { id: uid('w'), days: [...days], price: '' }] };
            })
          }
        />
      </Group>

      <SpecialDays d={d} up={up} />

      <PayPreview {...{ d, up, err, at, section }} />
    </SectionCard>
  );
}

/** "What players will pay": each session of a weekday with its price and where the price comes from. */
function PayPreview({ d }: EditorProps) {
  const { c } = useTheme();
  // Start on today (Dhaka), like the website.
  const [dow, setDow] = useState(() => new Date(Date.now() + 6 * 3600_000).getUTCDay());
  const rows = useMemo(() => preview(rulesOf(d), dow), [d, dow]);
  const noStd = priceProblem(d.standard) != null;
  return (
    <View style={{ gap: 10, borderTopWidth: 1, borderTopColor: c.line, paddingTop: 14 }}>
      <T size={15} weight="semibold">
        What players will pay
      </T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {WEEKDAYS.map((w, i) => (
          <Chip key={w} small label={DAY_SHORT[w]} on={dow === i} onPress={() => setDow(i)} />
        ))}
      </View>
      {rows.length === 0 ? (
        <T size={13} color={c.subtle}>
          {d.mode === 'custom' ? 'No live session set runs on this day: closed.' : 'No sessions fit these opening hours.'}
        </T>
      ) : (
        <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: 12, overflow: 'hidden' }}>
          {rows.map((r, i) => (
            <View
              key={`${r.start}-${r.end}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, minHeight: 42, borderTopWidth: i ? 1 : 0, borderTopColor: c.line, backgroundColor: i % 2 ? c.muted : c.card }}
            >
              <T size={13} style={{ flex: 1 }} tabular>
                {timeRange(r.start, r.end)}
              </T>
              <T size={14} weight="semibold" tabular color={r.tag === 'std' && noStd ? c.subtle : c.text}>
                {r.tag === 'std' && noStd ? '—' : taka(r.price)}
              </T>
              <View style={{ minWidth: 40, alignItems: 'center', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2, backgroundColor: r.tag === 'std' ? c.chip : r.tag === 'set' ? c.infoSoft : c.limeSoft }}>
                <T size={11} weight="semibold" color={r.tag === 'std' ? c.dim : r.tag === 'set' ? c.info : c.limeText}>
                  {TAG[r.tag]}
                </T>
              </View>
            </View>
          ))}
        </View>
      )}
      <T size={12} color={c.dim}>
        Same rules the app uses. A TurfSides service fee may be added at checkout.
      </T>
    </View>
  );
}
