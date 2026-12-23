import { router, useLocalSearchParams } from 'expo-router';
import { CalendarPlus, Mail, MessageCircle, Phone } from 'lucide-react-native';
import { useState } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ShowMore } from '@/ui/show-more';
import { useBookingsPaged, useCustomer, useSetCustomerNote } from '@/api/queries';
import type { CustomerTag } from '@/api/types';
import { CUSTOMER_TAGS, localPhone } from '@/lib/customers';
import { clock, initials, shortDay, taka } from '@/lib/format';
import { Avatar, Badge, Button, Card, ErrorNote, Field, Header, KeyboardScreen, Loading, T } from '@/ui/kit';
import { useLeaveGuard } from '@/ui/leave-guard';
import { BookingRow } from '@/ui/parts';
import { useTheme } from '@/ui/theme';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';

/** One customer: how often they book and spend, a private note and tag, and their bookings. */
export default function CustomerDetail() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { key } = useLocalSearchParams<{ key: string }>();
  const cu = useCustomer(key);
  const x = cu.data;
  // Their bookings, by the same customer key the list uses (phone's last 10 digits, else email…).
  const bookings = useBookingsPaged({ customer: key, sort: 'day_desc', limit: 30 }, !!key);
  const pull = usePullToRefresh(() => Promise.all([cu.refetch(), bookings.refetch()]));
  const save = useSetCustomerNote();
  // What the owner is typing; null = showing what's saved.
  const [draft, setDraft] = useState<{ note: string; tag: CustomerTag | null } | null>(null);
  const [saved, setSaved] = useState(false);
  const unsaved = !!x && !!draft && (draft.note.trim() !== x.note || draft.tag !== x.tag);
  useLeaveGuard(unsaved && !save.isPending, { title: 'Discard your note?', message: 'You have changes that aren’t saved.' });

  if (!x) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Customer" />
        <View style={{ padding: 20 }}>{cu.error ? <ErrorNote error={cu.error} onRetry={() => void cu.refetch()} /> : <Loading />}</View>
      </View>
    );
  }

  const note = draft?.note ?? x.note;
  const tag = draft ? draft.tag : x.tag;
  const dirty = note.trim() !== x.note || tag !== x.tag;
  const edit = (d: { note?: string; tag?: CustomerTag | null }) => {
    setDraft({ note, tag, ...d });
    setSaved(false);
  };
  const wa = localPhone(x.phone);
  const stats: [string, string][] = [
    ['Bookings', String(x.bookings)],
    ['Spent', taka(x.spent)],
    ['Usual time', x.usualStart != null ? clock(x.usualStart) : '—'],
  ];

  return (
    <KeyboardScreen style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Customer" />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 28, gap: 12 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />
        }>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar text={initials(x.name)} size={56} tone={x.tag === 'blocked' ? 'orange' : 'lime'} />
          <View style={{ flex: 1, gap: 4 }}>
            <T size={20} weight="bold" selectable>
              {x.name}
            </T>
            <T size={13} color={c.dim}>
              {x.app ? 'On the TurfSides app' : 'Walk-in customer'}
              {x.firstDay ? ` · since ${shortDay(x.firstDay)}` : ''}
            </T>
          </View>
          {x.tag ? <Badge label={CUSTOMER_TAGS[x.tag].label} tone={CUSTOMER_TAGS[x.tag].tone} /> : null}
        </View>

        <View style={{ flexDirection: 'row', gap: 8 }}>
          {stats.map(([label, value]) => (
            <Card key={label} style={{ flex: 1, gap: 2, padding: 12 }}>
              <T size={12} color={c.dim}>
                {label}
              </T>
              <T size={17} weight="bold" tabular numberOfLines={1}>
                {value}
              </T>
            </Card>
          ))}
        </View>
        {x.cancelled ? (
          <T size={12} color={c.dim}>
            {x.cancelled} cancelled booking{x.cancelled === 1 ? '' : 's'}, not counted above.
          </T>
        ) : null}

        <View style={{ flexDirection: 'row', gap: 8 }}>
          {x.phone ? (
            <Button
              small
              kind="outline"
              label="Call"
              icon={(fg) => <Phone size={16} color={fg} />}
              style={{ flex: 1 }}
              onPress={() => void Linking.openURL(`tel:${x.phone}`)}
            />
          ) : null}
          {wa ? (
            <Button
              small
              kind="outline"
              label="WhatsApp"
              icon={(fg) => <MessageCircle size={16} color={fg} />}
              style={{ flex: 1 }}
              onPress={() => void Linking.openURL(`https://wa.me/88${wa}`)}
            />
          ) : null}
          {x.email ? (
            <Button
              small
              kind="outline"
              label="Email"
              icon={(fg) => <Mail size={16} color={fg} />}
              style={{ flex: 1 }}
              onPress={() => void Linking.openURL(`mailto:${x.email}`)}
            />
          ) : null}
        </View>
        {x.tag !== 'blocked' ? (
          <Button
            kind="lime"
            label="Book them again"
            icon={(fg) => <CalendarPlus size={17} color={fg} />}
            onPress={() => router.push({ pathname: '/walkin', params: { name: x.name, phone: wa, email: x.email ?? '' } })}
          />
        ) : null}

        <Card style={{ gap: 12 }}>
          <T weight="semibold">Your note</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(Object.keys(CUSTOMER_TAGS) as CustomerTag[]).map((k) => {
              const on = tag === k;
              return (
                <Pressable
                  key={k}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  onPress={() => edit({ tag: on ? null : k })}
                  style={{
                    minHeight: 40,
                    paddingHorizontal: 14,
                    borderRadius: 999,
                    borderWidth: 1,
                    justifyContent: 'center',
                    borderColor: on ? c.limeLine : c.line,
                    backgroundColor: on ? c.limeSoft : c.card,
                  }}>
                  <T size={13} weight="semibold" color={on ? c.limeText : c.text}>
                    {CUSTOMER_TAGS[k].label}
                  </T>
                </Pressable>
              );
            })}
          </View>
          <Field
            label="Note (only you see it)"
            value={note}
            onChangeText={(t) => edit({ note: t })}
            placeholder="Prefers cash, plays Friday nights"
            maxLength={500}
            multiline
          />
          <Button
            small
            label={saved && !dirty ? 'Saved' : 'Save note'}
            disabled={!dirty}
            loading={save.isPending}
            onPress={() =>
              save.mutate(
                { key: x.key, note: note.trim(), tag },
                {
                  onSuccess: () => {
                    setDraft(null);
                    setSaved(true);
                  },
                },
              )
            }
          />
          {save.error ? (
            <T size={12} color={c.danger}>
              {save.error.message}
            </T>
          ) : null}
        </Card>

        <T size={16} weight="semibold" style={{ marginTop: 4 }}>
          Bookings
        </T>
        {bookings.isPending ? (
          <Loading />
        ) : bookings.error && !bookings.data ? (
          <ErrorNote error={bookings.error} onRetry={() => void bookings.refetch()} />
        ) : bookings.data?.items.length ? (
          <View style={{ gap: 8 }}>
            {bookings.data.items.map((b) => (
              <BookingRow key={b.id} b={b} showDay showVenue />
            ))}
            <ShowMore q={bookings} />
          </View>
        ) : (
          <T size={13} color={c.dim}>
            No bookings to show.
          </T>
        )}
      </ScrollView>
    </KeyboardScreen>
  );
}
