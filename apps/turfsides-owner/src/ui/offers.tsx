import { Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';

import { useCreateOffer, useDeleteOffer, useOffers, useUpdateOffer } from '@/api/queries';
import type { Offer } from '@/api/types';
import { useVenue } from '@/api/venue';
import { clock, shortDay, taka, todayDhaka } from '@/lib/format';
import { isTime, toMin } from '@/lib/pricing';
import { EndDateSheet, endsLabel, newRun, runDates, RunPicker, type Run } from '@/ui/ends';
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
/** Days, hours and start date (the end date has its own line). */
export function offerRules(o: Pick<Offer, 'weekdays' | 'from' | 'to' | 'startsOn'>) {
  return [
    daysLabel(o.weekdays),
    o.from != null && o.to != null ? `${clock(o.from)} – ${clock(o.to)}` : 'All day',
    o.startsOn && o.startsOn > todayDhaka() ? `From ${shortDay(o.startsOn)}` : null,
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
      ) : list.error && !list.data ? (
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
  const [ending, setEnding] = useState(false);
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
      <EndLine endsOn={o.endsOn} ended={o.state === 'ended'} onChange={() => setEnding(true)} />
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
            disabled={update.isPending}
            onValueChange={(active) => update.mutate({ id: o.id, active }, { onError: (e) => Alert.alert('Couldn’t do that', e.message) })}
            accessibilityLabel={`Turn ${o.name} ${o.active ? 'off' : 'on'}`}
          />
          <T size={13} color={o.active && o.state === 'ended' ? c.dim : c.text}>
            {!o.active ? 'Off' : o.state === 'ended' ? 'On, but past its end date' : 'On'}
          </T>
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
      {ending ? (
        <EndDateSheet
          visible
          onClose={() => setEnding(false)}
          title={`When ${o.name} ends`}
          endsOn={o.endsOn}
          startsOn={o.startsOn}
          saving={update.isPending}
          onSave={(endsOn, done, fail) => update.mutate({ id: o.id, endsOn }, { onSuccess: done, onError: fail })}
        />
      ) : null}
    </Card>
  );
}

/** "Ends 30 Dec" or "No end date", with a button to change it. */
export function EndLine({ endsOn, ended, onChange }: { endsOn: string | null; ended: boolean; onChange: () => void }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <T size={13} weight="medium" color={ended ? c.dim : c.text}>
        {ended && endsOn ? `Ended ${shortDay(endsOn)}` : endsLabel(endsOn)}
      </T>
      <Button small kind="outline" label={endsOn ? 'Change end date' : 'Add end date'} onPress={onChange} />
    </View>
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
  const [name, setName] = useState('');
  const [percent, setPercent] = useState('10');
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [hours, setHours] = useState(false);
  const [from, setFrom] = useState('07:00');
  const [to, setTo] = useState('12:00');
  const [run, setRun] = useState<Run>(newRun);
  const [only, setOnly] = useState<string[] | null>(null);

  const n = Number(percent);
  const pctOk = Number.isInteger(n) && n >= 1 && n <= 90;
  // An end at or before the start runs past midnight (11:00 PM – 2:00 AM); sent as minutes past 24:00.
  const timesOk = !hours || (isTime(from) && isTime(to) && toMin(to) !== toMin(from));
  const endMin = (f: string, t: string) => (toMin(t) > toMin(f) ? toMin(t) : toMin(t) + 1440);
  const datesOk = run.mode !== 'range' || !!run.to;
  const ok = name.trim().length >= 2 && pctOk && days.length > 0 && timesOk && datesOk && (!only || only.length > 0);
  const weekdays = days.length === 7 ? null : days;
  const preview = offerRules({
    weekdays,
    from: hours && timesOk ? toMin(from) : null,
    to: hours && timesOk ? endMin(from, to) : null,
    ...runDates(run),
  });

  const reset = () => {
    setName('');
    setPercent('10');
    setDays([0, 1, 2, 3, 4, 5, 6]);
    setHours(false);
    setRun(newRun());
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
        ...runDates(run),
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
                ? 'Sessions that start in this window get it. It can run past midnight, like 11:00 PM to 2:00 AM.'
                : 'Use two different times.'}
            </T>
          </View>
        ) : null}

        <RunPicker value={run} onChange={setRun} what="It runs" />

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
          <T size={12.5} color={c.dim}>
            {endsLabel(runDates(run).endsOn)}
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
