import { Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAddons, useCreateAddon, useDeleteAddon, useUpdateAddon } from '@/api/queries';
import { useVenue } from '@/api/venue';
import { taka } from '@/lib/format';
import { Button, Card, Empty, ErrorNote, Field, Header, Loading, T } from '@/ui/kit';
import { TurfPicker } from '@/ui/parts';
import { Switch } from '@/ui/switch';
import { useTheme } from '@/ui/theme';

const IDEAS = ['Bibs', 'Match ball', 'Water (2 bottles)', 'Referee', 'Goalkeeper gloves'];

/** Extras a turf sells with a booking; players add them at checkout and pay with the booking. */
export default function Addons() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { venue, venues } = useVenue();
  const list = useAddons(venue?.id);
  const create = useCreateAddon();
  const update = useUpdateAddon();
  const del = useDeleteAddon();
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');

  const add = () =>
    create.mutate(
      { venueId: venue!.id, name: name.trim(), price: Number(price) },
      {
        onSuccess: () => {
          setName('');
          setPrice('');
        },
      },
    );

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header title="Extras" subtitle="Sold with a booking at checkout" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 12 }} keyboardShouldPersistTaps="handled">
        {venues.length > 1 ? <TurfPicker allowAll={false} /> : null}
        <T size={12.5} color={c.dim}>
          Players add these when they book in the app and pay for them with the booking. The money comes to you with the booking (after the TurfSides fee).
        </T>

        <Card style={{ gap: 12 }}>
          <T weight="semibold">Add an extra</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {IDEAS.map((i) => (
              <Button key={i} small kind="outline" label={i} onPress={() => setName(i)} />
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 2 }}>
              <Field label="Name" value={name} onChangeText={setName} placeholder="Bibs" maxLength={60} />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Price (৳)" value={price} onChangeText={setPrice} keyboardType="number-pad" placeholder="100" maxLength={6} />
            </View>
          </View>
          {create.error ? (
            <T size={13} color={c.danger}>
              {create.error.message}
            </T>
          ) : null}
          <Button
            label="Add"
            icon={(fg) => <Plus size={17} color={fg} />}
            loading={create.isPending}
            disabled={!venue || name.trim().length < 2 || !(Number(price) > 0)}
            onPress={add}
          />
        </Card>

        {!venue ? null : list.isPending ? (
          <Loading />
        ) : list.error ? (
          <ErrorNote error={list.error} onRetry={() => void list.refetch()} />
        ) : list.data.items.length ? (
          <Card style={{ gap: 14 }}>
            {list.data.items.map((a) => (
              <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <T weight="semibold" color={a.active ? c.text : c.dim}>
                    {a.name}
                  </T>
                  <T size={12.5} color={c.dim}>
                    {taka(a.price)}
                    {a.active ? '' : ' · not for sale'}
                  </T>
                </View>
                <Switch value={a.active} onValueChange={(active) => update.mutate({ id: a.id, active }, { onError: (e) => Alert.alert('Couldn’t do that', e.message) })} accessibilityLabel={`${a.name} for sale`} />
                <Button
                  small
                  kind="ghost"
                  label="Delete"
                  onPress={() =>
                    Alert.alert(`Delete ${a.name}?`, 'Bookings that already have it keep it.', [
                      { text: 'Keep', style: 'cancel' },
                      { text: 'Delete', style: 'destructive', onPress: () => del.mutate(a.id, { onError: (e) => Alert.alert('Couldn’t do that', e.message) }) },
                    ])
                  }
                />
              </View>
            ))}
          </Card>
        ) : (
          <Empty title="No extras yet" body="Bibs, a match ball, water or a referee are popular." />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
