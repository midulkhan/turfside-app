import { Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';

import { useCreateOffer, useDeleteOffer, useOffers, useUpdateOffer } from '@/api/queries';
import type { Offer } from '@/api/types';
import { useVenue } from '@/api/venue';
import { addDays, clock, shortDay, taka, todayDhaka } from '@/lib/format';
import { isTime, toMin } from '@/lib/pricing';
import { RangeCalendar } from '@/ui/calendar';
import { Badge, Button, Card, Empty, ErrorNote, Field, Loading, Sheet, T } from '@/ui/kit';
import { Switch } from '@/ui/switch';
import { useTheme } from '@/ui/theme';
import { TimeInput } from '@/ui/turf/bits';

/**
 * Offers: automatic discounts. A percent off every player's price on the days, times and dates
 * the owner picks; players see "10% off" on those sessions. No code to type.
 */
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// Bangladesh week: Saturday first.
const ORDER = [6, 0, 1, 2, 3, 4, 5];
const STATE: Record<Offer['state'], { label: string; tone: 'success' | 'neutral' | 'info' }> = {
  live: { label: 'Live', tone: 'success' },
  scheduled: { label: 'Starts later', tone: 'info' },
  ended: { label: 'Ended', tone: 'neutral' },
  off: { label: 'Off', tone: 'neutral' },
};

/** "Sun–Thu", "Fri, Sat" or "Every day". */
function daysLabel(days: number[] | null) {
  if (!days?.length || days.length === 7) return 'Every day';
  const order = ORDER.filter((d) => days.includes(d));
  const idx = order.map((d) => ORDER.indexOf(d));
  const run = idx.every((x, i) => i === 0 || x === idx[i - 1]! + 1);
  return run && order.length > 2 ? `${DAYS[order[0]!]}–${DAYS[order.at(-1)!]}` : order.map((d) => DAYS[d]).join(', ');
}
export function offerRules(o: Pick<Offer, 'weekdays' | 'from' | 'to' | 'startsOn' | 'endsOn'>) {
  return [
    daysLabel(o.weekdays),
    o.from != null && o.to != null ? `${clock(o.from)} – ${clock(o.to)}` : 'All day',
    o.startsOn || o.endsOn ? `${o.startsOn ? shortDay(o.startsOn) : 'Now'} – ${o.endsOn ? shortDay(o.endsOn) : 'no end'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function OffersTab({ onNew }: { onNew: () => void }) {
  const { c } = useTheme();
  const list = useOffers();
  return (
    <>
      <Button label="New offer" icon={(fg) => <Plus size={17} color={fg} />} onPress={onNew} />
      <T size={12} color={c.dim}>
        Everyone gets it, no code needed. Players see the lower price and “% off” on those sessions. It comes off your price, and promo
        codes still work on top. Bookings already made keep their price.
      </T>
      {list.isPending ? (
        <Loading />
      ) : list.error ? (
        <ErrorNote error={list.error} onRetry={() => void list.refetch()} />
      ) : list.data.items.length ? (
        list.data.items.map((o) => <OfferCard key={o.id} o={o} />)
      ) : (
        <Empty title="No offers yet" body="Fill quiet times: 10% off weekday mornings, or 20% off for Eid week." />
      )}
    </>
  );
}

function OfferCard({ o }: { o: Offer }) {
  const { c } = useTheme();
  const { venues } = useVenue();
  const update = useUpdateOffer();
  const del = useDeleteOffer();
  const st = STATE[o.state];
  const where = o.venueIds
    ? venues
        .filter((v) => o.venueIds!.includes(v.id))
        .map((v) => v.name)
        .join(', ')
    : venues.length > 1
      ? 'All your turfs'
      : null;
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View
          style={{
            backgroundColor: c.limeSoft,
            borderColor: c.limeLine,
            borderWidth: 1,
            borderRadius: 10,
            paddingHorizontal: 10,
            paddingVertical: 6,
          }}>
          <T weight="bold" color={c.limeText}>
            {o.percent}% off
          </T>
        </View>
        <View style={{ flex: 1 }}>
          <T weight="semibold" numberOfLines={1}>
            {o.name}
          </T>
          {where ? (
            <T size={12} color={c.dim} numberOfLines={1}>
              {where}
            </T>
          ) : null}
        </View>
        <Badge label={st.label} tone={st.tone} />
      </View>
      <T size={12.5} color={c.dim}>
        {offerRules(o)}
      </T>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {[
          ['Bookings', String(o.bookings)],
          ['Given off', taka(o.discountGiven)],
        ].map(([k, v]) => (
          <View key={k} style={{ flex: 1, backgroundColor: c.chip, borderRadius: 10, padding: 8 }}>
            <T size={11.5} color={c.dim}>
              {k}
            </T>
            <T weight="semibold" tabular>
              {v}
            </T>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Switch
            value={o.active}
            onValueChange={(active) => update.mutate({ id: o.id, active }, { onError: (e) => Alert.alert('Couldn’t do that', e.message) })}
            accessibilityLabel={`Turn ${o.name} ${o.active ? 'off' : 'on'}`}
          />
          <T size={13}>{o.active ? 'On' : 'Off'}</T>
        </View>
        <Button
          small
          kind="ghost"
          label="Delete"
          onPress={() =>
            Alert.alert(
              `Delete ${o.name}?`,
              o.bookings
                ? 'Bookings got it, so it’s switched off instead. They keep their discount.'
                : 'Prices go back to normal straight away.',
              [
                { text: 'Keep', style: 'cancel' },
                { text: o.bookings ? 'Switch off' : 'Delete', style: 'destructive', onPress: () => del.mutate(o.id, { onError: (e) => Alert.alert('Couldn’t do that', e.message) }) },
              ],
            )
          }
        />
      </View>
    </Card>
  );
}

export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        minWidth: 44,
        paddingHorizontal: 12,
        height: 38,
        borderRadius: 19,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: on ? c.lime : c.line,
        backgroundColor: on ? c.lime : c.card,
      }}>
      <T size={13} weight="semibold" color={on ? c.onLime : c.text}>
        {label}
      </T>
    </Pressable>
  );
}

export function NewOffer({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { c } = useTheme();
  const { venues } = useVenue();
  const create = useCreateOffer();
  const today = todayDhaka();
  const [name, setName] = useState('');
  const [percent, setPercent] = useState('10');
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [hours, setHours] = useState(false);
  const [from, setFrom] = useState('07:00');
  const [to, setTo] = useState('12:00');
  const [dates, setDates] = useState(false);
  const [range, setRange] = useState({ from: today, to: addDays(today, 6) });
  const [only, setOnly] = useState<string[] | null>(null);

  const n = Number(percent);
  const pctOk = Number.isInteger(n) && n >= 1 && n <= 90;
  // An end at or before the start runs past midnight (11:00 PM – 2:00 AM); sent as minutes past 24:00.
  const timesOk = !hours || (isTime(from) && isTime(to) && toMin(to) !== toMin(from));
  const endMin = (f: string, t: string) => (toMin(t) > toMin(f) ? toMin(t) : toMin(t) + 1440);
  const ok = name.trim().length >= 2 && pctOk && days.length > 0 && timesOk && (!only || only.length > 0);
  const weekdays = days.length === 7 ? null : days;
  const preview = offerRules({
    weekdays,
    from: hours && timesOk ? toMin(from) : null,
    to: hours && timesOk ? endMin(from, to) : null,
    startsOn: dates ? range.from : null,
    endsOn: dates ? range.to || range.from : null,
  });

  const reset = () => {
    setName('');
    setPercent('10');
    setDays([0, 1, 2, 3, 4, 5, 6]);
    setHours(false);
    setDates(false);
    setOnly(null);
    create.reset();
  };
  const save = () =>
    create.mutate(
      {
        name: name.trim(),
        percent: n,
        venueIds: only && only.length < venues.length ? only : null,
        weekdays,
        from: hours ? toMin(from) : null,
        to: hours ? endMin(from, to) : null,
        startsOn: dates ? range.from : null,
        endsOn: dates ? range.to || range.from : null,
      },
      {
        onSuccess: () => {
          reset();
          onClose();
        },
      },
    );

  return (
    <Sheet visible={visible} onClose={onClose} title="New offer" scrolls={false}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 12, paddingBottom: 4 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 2 }}>
            <Field label="Name (only you see it)" value={name} onChangeText={setName} placeholder="Weekday mornings" maxLength={40} />
          </View>
          <View style={{ flex: 1 }}>
            <Field
              label="% off"
              value={percent}
              onChangeText={(t) => setPercent(t.replace(/\D/g, ''))}
              keyboardType="number-pad"
              placeholder="10"
              maxLength={2}
            />
          </View>
        </View>

        <View style={{ gap: 8 }}>
          <T size={13} weight="medium" color={c.dim}>
            Days
          </T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {ORDER.map((d) => (
              <Chip
                key={d}
                label={DAYS[d]!}
                on={days.includes(d)}
                onPress={() => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort()))}
              />
            ))}
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <T weight="medium">Only some hours</T>
          <Switch value={hours} onValueChange={setHours} accessibilityLabel="Only some hours" />
        </View>
        {hours ? (
          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <TimeInput label="From" value={from} onChange={setFrom} error={!timesOk} style={{ flex: 1 }} />
              <T color={c.dim}>to</T>
              <TimeInput label="To" value={to} onChange={setTo} error={!timesOk} style={{ flex: 1 }} />
            </View>
            <T size={12} color={timesOk ? c.dim : c.danger}>
              {timesOk
                ? 'Sessions that start in this window get it. 24-hour time, e.g. 07:00 to 12:00, or 23:00 to 02:00 past midnight.'
                : 'Use two different times.'}
            </T>
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <T weight="medium">Only on some dates</T>
          <Switch value={dates} onValueChange={setDates} accessibilityLabel="Only on some dates" />
        </View>
        {dates ? <RangeCalendar from={range.from} to={range.to} onChange={setRange} /> : null}

        {venues.length > 1 ? (
          <View style={{ gap: 8 }}>
            <T size={13} weight="medium" color={c.dim}>
              Turfs
            </T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {venues.map((v) => {
                const on = !only || only.includes(v.id);
                return (
                  <Chip
                    key={v.id}
                    label={v.name}
                    on={on}
                    onPress={() => {
                      const cur = only ?? venues.map((x) => x.id);
                      setOnly(on ? cur.filter((x) => x !== v.id) : [...cur, v.id]);
                    }}
                  />
                );
              })}
            </View>
          </View>
        ) : null}

        <Card tone="lime" style={{ gap: 2 }}>
          <T weight="semibold">{pctOk ? `${n}% off` : '— % off'} for everyone</T>
          <T size={12.5} color={c.dim}>
            {preview}
          </T>
        </Card>
        {create.error ? (
          <T size={13} color={c.danger}>
            {create.error.message}
          </T>
        ) : null}
        <Button label="Start offer" loading={create.isPending} disabled={!ok} onPress={save} />
      </ScrollView>
    </Sheet>
  );
}
