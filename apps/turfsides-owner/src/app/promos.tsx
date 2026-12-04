import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import { Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCreatePromo, useDeletePromo, useOffers, usePromos, useUpdatePromo } from '@/api/queries';
import type { Promo } from '@/api/types';
import { useVenue } from '@/api/venue';
import { addDays, shortDay, taka, todayDhaka } from '@/lib/format';
import { RangeCalendar } from '@/ui/calendar';
import { Badge, Button, Card, Empty, ErrorNote, Field, Header, Loading, Segments, Sheet, T } from '@/ui/kit';
import { NewOffer, OffersTab } from '@/ui/offers';
import { Switch } from '@/ui/switch';
import { useTheme } from '@/ui/theme';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';

const STATE: Record<Promo['state'], { label: string; tone: 'success' | 'neutral' | 'info' | 'warning' }> = {
  live: { label: 'Live', tone: 'success' },
  scheduled: { label: 'Starts later', tone: 'info' },
  used_up: { label: 'Used up', tone: 'warning' },
  ended: { label: 'Ended', tone: 'neutral' },
  off: { label: 'Off', tone: 'neutral' },
};
const off = (p: Pick<Promo, 'kind' | 'value'>) => (p.kind === 'percent' ? `${p.value}% off` : `${taka(p.value)} off`);

/**
 * Discounts: offers (automatic, everyone gets them) and promo codes (players type them at
 * checkout). Both come off your price.
 */
export default function Promos() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const list = usePromos();
  const offers = useOffers();
  // From the floating +: open straight on a new offer.
  const { new: start } = useLocalSearchParams<{ new?: string }>();
  const [tab, setTab] = useState<'offers' | 'codes'>('offers');
  const pull = usePullToRefresh(() => (tab === 'offers' ? offers.refetch() : list.refetch()));
  const [adding, setAdding] = useState(false);
  const [addingOffer, setAddingOffer] = useState(start === 'offer');

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Discounts" subtitle="Offers and promo codes" />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 10 }}
        refreshControl={
          <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />
        }>
        <Segments
          items={[
            { key: 'offers', label: 'Offers · automatic' },
            { key: 'codes', label: 'Promo codes' },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'offers' ? (
          <OffersTab onNew={() => setAddingOffer(true)} />
        ) : (
          <>
            <Button label="New promo code" icon={(fg) => <Plus size={17} color={fg} />} onPress={() => setAdding(true)} />
            <T size={12} color={c.dim}>
              The discount comes off your price, and the TurfSides fee is on what the player pays. Share the code on Facebook, WhatsApp or
              at the counter.
            </T>
            {list.isPending ? (
              <Loading />
            ) : list.error ? (
              <ErrorNote error={list.error} onRetry={() => void list.refetch()} />
            ) : list.data.items.length ? (
              list.data.items.map((p) => <PromoCard key={p.id} p={p} />)
            ) : (
              <Empty title="No promo codes yet" body="Make one for Eid, a slow weekday morning, or your regulars." />
            )}
          </>
        )}
      </ScrollView>
      <NewPromo visible={adding} onClose={() => setAdding(false)} />
      <NewOffer visible={addingOffer} onClose={() => setAddingOffer(false)} />
    </View>
  );
}

function PromoCard({ p }: { p: Promo }) {
  const { c } = useTheme();
  const { venues } = useVenue();
  const update = useUpdatePromo();
  const del = useDeletePromo();
  const st = STATE[p.state];
  const where = p.venueIds
    ? venues
        .filter((v) => p.venueIds!.includes(v.id))
        .map((v) => v.name)
        .join(', ')
    : venues.length > 1
      ? 'All your turfs'
      : null;
  const rules = [
    p.startsOn || p.endsOn ? `${p.startsOn ? shortDay(p.startsOn) : 'Now'} – ${p.endsOn ? shortDay(p.endsOn) : 'no end'}` : null,
    p.maxUses ? `${p.uses}/${p.maxUses} used` : null,
    p.perPlayer > 1 ? `${p.perPlayer} times per player` : 'Once per player',
    p.minSpend ? `On ${taka(p.minSpend)}+` : null,
  ].filter(Boolean);

  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Copy ${p.code}`}
          onPress={() =>
            void Clipboard.setStringAsync(p.code).then(() =>
              Alert.alert('Copied', `${p.code} is copied. Paste it in your post or message.`),
            )
          }
          style={{
            borderWidth: 1,
            borderStyle: 'dashed',
            borderColor: c.limeLine,
            backgroundColor: c.limeSoft,
            borderRadius: 10,
            paddingHorizontal: 10,
            paddingVertical: 6,
          }}>
          <T weight="bold" color={c.limeText} style={{ letterSpacing: 1 }}>
            {p.code}
          </T>
        </Pressable>
        <View style={{ flex: 1 }}>
          <T weight="semibold">{off(p)}</T>
          {where ? (
            <T size={12} color={c.dim} numberOfLines={1}>
              {where}
            </T>
          ) : null}
        </View>
        <Badge label={st.label} tone={st.tone} />
      </View>
      <T size={12.5} color={c.dim}>
        {rules.join(' · ')}
      </T>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {[
          ['Used', String(p.uses)],
          ['Given off', taka(p.discountGiven)],
          ['Bookings', taka(p.sales)],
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
            value={p.active}
            onValueChange={(active) => update.mutate({ id: p.id, active }, { onError: (e) => Alert.alert('Couldn’t do that', e.message) })}
            accessibilityLabel={`Turn ${p.code} ${p.active ? 'off' : 'on'}`}
          />
          <T size={13}>{p.active ? 'On' : 'Off'}</T>
        </View>
        <Button
          small
          kind="ghost"
          label="Delete"
          onPress={() =>
            Alert.alert(
              `Delete ${p.code}?`,
              p.uses
                ? 'It has been used, so it’s switched off instead. Those bookings keep their discount.'
                : 'Players can’t use it any more.',
              [
                { text: 'Keep', style: 'cancel' },
                { text: p.uses ? 'Switch off' : 'Delete', style: 'destructive', onPress: () => del.mutate(p.id, { onError: (e) => Alert.alert('Couldn’t do that', e.message) }) },
              ],
            )
          }
        />
      </View>
    </Card>
  );
}

function NewPromo({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { c } = useTheme();
  const { venues } = useVenue();
  const create = useCreatePromo();
  const today = todayDhaka();
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<Promo['kind']>('percent');
  const [value, setValue] = useState('');
  const [limit, setLimit] = useState('');
  const [minSpend, setMinSpend] = useState('');
  const [perPlayer, setPerPlayer] = useState<'1' | '3' | '100'>('1');
  const [dates, setDates] = useState(false);
  const [range, setRange] = useState({ from: today, to: addDays(today, 6) });
  const [only, setOnly] = useState<string[] | null>(null);

  const reset = () => {
    setCode('');
    setValue('');
    setLimit('');
    setMinSpend('');
    setDates(false);
    setOnly(null);
    create.reset();
  };
  const n = Number(value);
  const valueOk = kind === 'percent' ? Number.isInteger(n) && n >= 1 && n <= 90 : n > 0 && n <= 100_000;
  const codeOk = /^[A-Za-z0-9]{3,20}$/.test(code.trim());

  const save = () =>
    create.mutate(
      {
        code: code.trim().toUpperCase(),
        kind,
        value: n,
        venueIds: only && only.length ? only : null,
        startsOn: dates ? range.from : null,
        endsOn: dates ? range.to || range.from : null,
        maxUses: limit.trim() ? Number(limit) : null,
        perPlayer: Number(perPlayer),
        minSpend: minSpend.trim() ? Number(minSpend) : null,
      },
      {
        onSuccess: () => {
          reset();
          onClose();
        },
      },
    );

  return (
    <Sheet visible={visible} onClose={onClose} title="New promo code" scrolls={false}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 12, paddingBottom: 4 }} keyboardShouldPersistTaps="handled">
        <Field
          label="Code"
          value={code}
          onChangeText={(t) => setCode(t.replace(/[^A-Za-z0-9]/g, '').toUpperCase())}
          placeholder="EID20"
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={20}
          hint="3–20 letters and numbers. Players type this."
        />
        <Segments
          items={[
            { key: 'percent', label: '% off' },
            { key: 'amount', label: '৳ off' },
          ]}
          value={kind}
          onChange={setKind}
        />
        <Field
          label={kind === 'percent' ? 'Percent off (1–90)' : 'Taka off the booking'}
          value={value}
          onChangeText={setValue}
          keyboardType="number-pad"
          placeholder={kind === 'percent' ? '10' : '200'}
          maxLength={6}
        />
        <View style={{ gap: 8 }}>
          <T size={13} weight="medium" color={c.dim}>
            Each player can use it
          </T>
          <Segments
            items={[
              { key: '1', label: 'Once' },
              { key: '3', label: '3 times' },
              { key: '100', label: 'Any time' },
            ]}
            value={perPlayer}
            onChange={setPerPlayer}
          />
        </View>
        <Field
          label="Total uses (optional)"
          value={limit}
          onChangeText={setLimit}
          keyboardType="number-pad"
          placeholder="e.g., 50 for the first 50 bookings"
          maxLength={6}
        />
        <Field
          label="Minimum booking (optional, ৳)"
          value={minSpend}
          onChangeText={setMinSpend}
          keyboardType="number-pad"
          placeholder="e.g., 2000"
          maxLength={7}
        />

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <T weight="medium">Only on some dates</T>
          <Switch value={dates} onValueChange={setDates} accessibilityLabel="Only on some dates" />
        </View>
        {dates ? (
          <>
            <RangeCalendar from={range.from} to={range.to} onChange={setRange} />
            <T size={12} color={c.dim}>
              Players can use it from {shortDay(range.from)} to {shortDay(range.to || range.from)} (the day they book).
            </T>
          </>
        ) : null}

        {venues.length > 1 ? (
          <View style={{ gap: 8 }}>
            <T size={13} weight="medium" color={c.dim}>
              Turfs
            </T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {venues.map((v) => {
                const on = !only || only.includes(v.id);
                return (
                  <Pressable
                    key={v.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    onPress={() => {
                      const cur = only ?? venues.map((x) => x.id);
                      const next = on ? cur.filter((x) => x !== v.id) : [...cur, v.id];
                      setOnly(next.length === venues.length ? null : next);
                    }}
                    style={{
                      minHeight: 36,
                      paddingHorizontal: 12,
                      borderRadius: 999,
                      borderWidth: 1,
                      justifyContent: 'center',
                      borderColor: on ? c.limeLine : c.line,
                      backgroundColor: on ? c.limeSoft : c.card,
                    }}>
                    <T size={13} weight="semibold" color={on ? c.limeText : c.text}>
                      {v.name}
                    </T>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {create.error ? (
          <T size={13} color={c.danger}>
            {create.error.message}
          </T>
        ) : null}
        <Button
          label="Create code"
          loading={create.isPending}
          disabled={!codeOk || !valueOk || (only !== null && only.length === 0) || (dates && range.from < today)}
          onPress={save}
        />
      </ScrollView>
    </Sheet>
  );
}
