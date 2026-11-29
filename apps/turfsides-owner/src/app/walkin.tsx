import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import { Copy, Share2 } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import * as api from '@/api/client';
import { useCreateWalkin, useDaySheet } from '@/api/queries';
import type { Booking } from '@/api/types';
import { useVenue } from '@/api/venue';
import { newIdempotencyKey } from '@/lib/ids';
import { clock, relDay, shortDay, taka, timeRange, todayDhaka, validBdPhone, validEmail } from '@/lib/format';
import { Button, Card, Empty, Field, Header, Loading, T, goBack } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

export default function Walkin() {
  const { c, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ day?: string; start?: string }>();
  const day = params.day ?? todayDhaka();
  const { venue } = useVenue();
  const sheet = useDaySheet(venue?.id, day);
  const create = useCreateWalkin();
  // One key per filled-in form, so a double tap or a retry after a timeout never books twice.
  const key = useRef(newIdempotencyKey());

  const open = useMemo(() => (sheet.data?.sessions ?? []).filter((s) => s.status === 'available' && !s.past && s.kind !== 'booking'), [sheet.data]);
  const [picked, setPicked] = useState<number[]>(() => (params.start ? [Number(params.start)] : []));
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Booking[] | null>(null);

  const chosen = open.filter((s) => picked.includes(s.start));
  const listed = chosen.reduce((n, s) => n + s.price, 0);
  const amountNum = amount.trim() === '' ? undefined : Number(amount.replace(/[, ]/g, ''));

  const problems = {
    sessions: chosen.length === 0 ? 'Pick at least one open session.' : null,
    name: name.trim().length < 2 ? 'Enter the customer’s name.' : null,
    phone: !validBdPhone(phone) ? 'Enter a Bangladesh mobile number, like 01712345678.' : null,
    email: !validEmail(email) ? 'Enter their email so we can send the ticket.' : null,
    amount: amountNum !== undefined && (!Number.isFinite(amountNum) || amountNum < 0) ? 'Enter an amount in taka.' : null,
  };
  const ok = !Object.values(problems).some(Boolean);

  const toggle = (start: number) => {
    setPicked((p) => (p.includes(start) ? p.filter((x) => x !== start) : p.length >= 8 ? p : [...p, start]));
    key.current = newIdempotencyKey();
  };

  const submit = () => {
    setTried(true);
    setError(null);
    if (!ok || !venue) return;
    create.mutate(
      {
        key: key.current,
        body: {
          venueId: venue.id,
          day,
          starts: chosen.map((s) => s.start).sort((a, b) => a - b),
          guestName: name.trim(),
          guestPhone: phone.trim(),
          guestEmail: email.trim(),
          amount: amountNum,
          note: note.trim() || undefined,
        },
      },
      { onSuccess: (r) => setDone(r.bookings), onError: (e) => setError(e.message) },
    );
  };

  if (done) return <Done bookings={done} />;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header title="Walk-in booking" subtitle={`${venue?.name ?? ''} · ${relDay(day) === shortDay(day) ? shortDay(day) : `${relDay(day)}, ${shortDay(day)}`}`} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24, gap: 16 }} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 8 }}>
          <T size={13} weight="semibold" color={c.dim}>
            Open sessions · pick one or more
          </T>
          {sheet.isPending ? (
            <Loading />
          ) : open.length === 0 ? (
            <Empty title="Nothing open this day" body="Every session is booked, closed or already over." />
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {open.map((s) => {
                const on = picked.includes(s.start);
                return (
                  <Pressable
                    key={s.start}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={`${timeRange(s.start, s.end)}, ${taka(s.price)}`}
                    onPress={() => toggle(s.start)}
                    style={{
                      width: '31.5%',
                      minHeight: 58,
                      borderRadius: 14,
                      borderWidth: on ? 2 : 1,
                      borderColor: on ? (dark ? c.lime : c.hero) : problems.sessions && tried ? c.danger : c.line,
                      backgroundColor: on ? c.hero : c.card,
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 2,
                    }}
                  >
                    <T weight="semibold" color={on ? '#ffffff' : c.text}>
                      {clock(s.start)}
                    </T>
                    <T size={12} color={on ? c.lime : c.dim}>
                      {taka(s.price)}
                    </T>
                  </Pressable>
                );
              })}
            </View>
          )}
          {tried && problems.sessions ? (
            <T size={12} color={c.danger}>
              {problems.sessions}
            </T>
          ) : null}
        </View>

        <Field label="Customer name" value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" error={tried ? problems.name : null} />
        <Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" placeholder="01712 345678" error={tried ? problems.phone : null} />
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          placeholder="name@example.com"
          hint="Their ticket (QR code) is emailed here."
          error={tried ? problems.email : null}
        />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Field label="Amount charged" value={amount} onChangeText={setAmount} keyboardType="number-pad" placeholder={taka(listed)} error={tried ? problems.amount : null} />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Note" value={note} onChangeText={setNote} placeholder="Only you see it" maxLength={300} />
          </View>
        </View>
        <T size={12} color={c.dim}>
          Listed price {taka(listed)}. Change the amount for a discount. If this phone or email has a TurfSides account, the booking shows in their app too.
        </T>
      </ScrollView>
      {/* Errors sit next to the button, where the owner is looking. */}
      {error ? (
        <View style={{ backgroundColor: c.orangeSoft, borderTopWidth: 1, borderTopColor: c.orangeLine, paddingHorizontal: 20, paddingVertical: 10 }}>
          <T size={13} color={c.orange}>
            {error}
          </T>
        </View>
      ) : tried && !ok ? (
        <View style={{ backgroundColor: c.orangeSoft, borderTopWidth: 1, borderTopColor: c.orangeLine, paddingHorizontal: 20, paddingVertical: 10 }}>
          <T size={13} color={c.orange}>
            {Object.values(problems).find(Boolean)}
          </T>
        </View>
      ) : null}
      <View style={{ backgroundColor: c.card, borderTopWidth: 1, borderTopColor: c.line, paddingHorizontal: 20, paddingTop: 14, paddingBottom: insets.bottom + 12, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={{ flex: 1 }}>
          <T size={12} color={c.dim}>
            {chosen.length === 1 ? '1 session' : `${chosen.length} sessions`}
          </T>
          <T size={20} weight="bold">
            {taka(amountNum ?? listed)}
          </T>
        </View>
        <Button label="Book & email ticket" loading={create.isPending} onPress={submit} style={{ minHeight: 52, paddingHorizontal: 22 }} />
      </View>
    </KeyboardAvoidingView>
  );
}

function Done({ bookings }: { bookings: Booking[] }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [copied, setCopied] = useState<string | null>(null);

  const linkOf = async (b: Booking) => (await api.ticket(b.id)).url;
  const share = async (b: Booking) => {
    const url = await linkOf(b);
    await Share.share({ message: `Your TurfSides ticket ${b.code}: ${b.venue.name}, ${shortDay(b.day)} ${timeRange(b.start, b.end)}\n${url}` });
  };
  const copy = async (b: Booking) => {
    await Clipboard.setStringAsync(await linkOf(b));
    setCopied(b.id);
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Booked" subtitle="The ticket is on its way to their email" onBack={goBack} />
      <ScrollView contentContainerStyle={{ padding: 20, gap: 10, paddingBottom: insets.bottom + 24 }}>
        {bookings.map((b) => (
          <Card key={b.id} style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <T weight="semibold">{b.code}</T>
              <T weight="semibold">{taka(b.amount)}</T>
            </View>
            <T size={13} color={c.dim}>
              {b.customer.name} · {relDay(b.day)}, {timeRange(b.start, b.end)}
            </T>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button small kind="outline" label="Share" icon={(fg) => <Share2 size={16} color={fg} />} style={{ flex: 1 }} onPress={() => void share(b).catch(() => {})} />
              <Button small kind="outline" label={copied === b.id ? 'Copied' : 'Copy link'} icon={(fg) => <Copy size={16} color={fg} />} style={{ flex: 1 }} onPress={() => void copy(b).catch(() => {})} />
            </View>
          </Card>
        ))}
        <Card tone="orange">
          <T size={12} color={c.orange}>
            Anyone with a link can see that ticket and its QR code, so send it only to the customer.
          </T>
        </Card>
        <Button label="Done" onPress={goBack} />
      </ScrollView>
    </View>
  );
}
