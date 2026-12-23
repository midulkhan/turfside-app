import { useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBooking, useConfig, useDaySheet, useEditWalkin } from '@/api/queries';
import type { Booking } from '@/api/types';
import { addDays, clock, dayNum, onCalendar, shortDay, taka, todayDhaka, validBdPhone, validEmail, weekdayShort } from '@/lib/format';
import { Button, Card, ErrorNote, Field, goBack, Header, Loading, T, KeyboardScreen } from '@/ui/kit';
import { useLeaveGuard } from '@/ui/leave-guard';
import { useTheme } from '@/ui/theme';

/** Edit a walk-in (like the website's "Edit walk-in"): customer, amount, note, or move it to another free session. */
export default function WalkinEdit() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useBooking(id);
  const { c } = useTheme();
  if (!q.data) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Edit walk-in" />
        <View style={{ padding: 20 }}>{q.error ? <ErrorNote error={q.error} onRetry={() => void q.refetch()} /> : <Loading />}</View>
      </View>
    );
  }
  return <Form b={q.data} />;
}

function Form({ b }: { b: Booking }) {
  const { c, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const edit = useEditWalkin();
  const [name, setName] = useState(b.customer.name);
  const [phone, setPhone] = useState(b.customer.phone ?? '');
  const [email, setEmail] = useState(b.customer.email ?? '');
  const [amount, setAmount] = useState(String(b.amount));
  const [note, setNote] = useState(b.note ?? '');
  const [day, setDay] = useState(b.day);
  const [start, setStart] = useState(b.start);
  const [error, setError] = useState<string | null>(null);
  // A ticket with more than one time moves as a new walk-in instead (cancel this one first).
  const several = (b.slotIds?.length ?? 1) > 1;
  const canMove = b.status !== 'checked_in' && !several;

  // Free sessions on the chosen day; the booking's own session counts as free (it's being moved).
  const sheet = useDaySheet(b.venue.id, day);
  const choices = useMemo(
    () =>
      (sheet.data?.sessions ?? []).filter(
        (s) => (s.status === 'available' && !s.past) || (s.booking?.id === b.id && day === b.day),
      ),
    [sheet.data, b.id, b.day, day],
  );
  const horizon = useConfig().data?.horizonDays ?? 60;
  // Every day that can be booked; a booking already in the past keeps its own day at the front.
  const days = useMemo(() => {
    const today = todayDhaka();
    const ahead = Array.from({ length: horizon + 1 }, (_, i) => addDays(today, i));
    return b.day < today ? [b.day, ...ahead] : ahead;
  }, [b.day, horizon]);
  // Open the day strip at the booking's day (two days of context before it).
  const strip = useRef<ScrollViewInstance>(null);
  const placed = useRef(false);
  const showBookingDay = () => {
    if (placed.current) return;
    placed.current = true;
    const i = days.indexOf(b.day);
    if (i > 0) strip.current?.scrollTo({ x: Math.max(0, i - 2) * 54, animated: false });
  };

  // Emptied isn't zero: ask for the amount.
  const amountNum = amount.trim() === '' ? NaN : Number(amount.replace(/[, ]/g, ''));
  const mail = email.trim();
  const problem =
    name.trim().length < 2
      ? 'Enter the customer’s name.'
      : !validBdPhone(phone)
        ? 'Enter a Bangladesh mobile number, like 01712345678.'
        : mail && !validEmail(mail)
          ? 'Check the customer’s email.'
          : !mail && b.customer.email
            ? 'The email can be changed, but not removed.'
            : !Number.isFinite(amountNum) || amountNum < 0
              ? 'Enter the amount in taka.'
              : start < 0
                ? `Pick a time on ${shortDay(day)}, or go back to ${shortDay(b.day)}.`
                : null;

  // Only what changed; moving sends day and start together.
  const body: Parameters<typeof edit.mutate>[0]['body'] = {};
  if (name.trim() !== b.customer.name) body.guestName = name.trim();
  if (phone.trim() !== (b.customer.phone ?? '')) body.guestPhone = phone.trim();
  if (email.trim() !== (b.customer.email ?? '')) body.guestEmail = email.trim();
  if (Number.isFinite(amountNum) && amountNum !== b.amount) body.amount = amountNum;
  if (note.trim() !== (b.note ?? '')) body.note = note.trim();
  if (day !== b.day || start !== b.start) {
    body.day = day;
    body.start = start;
  }
  const changed = Object.keys(body).length > 0 || amount.trim() !== String(b.amount);
  const leave = useLeaveGuard(changed && !edit.isPending, { title: 'Discard changes?', message: 'You have changes that aren’t saved.' });

  const save = () => {
    setError(null);
    if (problem) return setError(problem);
    if (!changed) return goBack();
    edit.mutate({ id: b.id, body }, { onSuccess: () => leave(goBack), onError: (e) => setError(e.message) });
  };

  return (
    <KeyboardScreen style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Edit walk-in" subtitle={`${b.code} · ${shortDay(onCalendar(b).day)}, ${clock(b.start)}`} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, gap: 14 }} keyboardShouldPersistTaps="handled">
        <Field label="Customer name" value={name} onChangeText={setName} autoCapitalize="words" />
        <Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        <Field label={b.customer.email ? 'Email' : 'Email (optional)'} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" hint="Their ticket (QR code) is emailed here." />
        <Field label="Amount charged" value={amount} onChangeText={setAmount} keyboardType="number-pad" hint={several ? 'For the whole ticket (every time on it). This is what counts in your revenue.' : 'This is what counts in your revenue.'} />
        <Field label="Note" value={note} onChangeText={setNote} placeholder="Visible only to you" maxLength={300} />

        <View style={{ gap: 8 }}>
          <T size={13} weight="medium" color={c.dim}>
            Time
          </T>
          {!canMove ? (
            <Card tone="muted">
              <T size={13} color={c.dim}>
                {several
                  ? 'This ticket has more than one time, so it can’t be moved. To change the times, cancel it and add a new walk-in.'
                  : 'Checked in, so it can’t be moved.'}
              </T>
            </Card>
          ) : (
            <>
              <ScrollView ref={strip} onLayout={showBookingDay} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {days.map((d) => {
                  const on = d === day;
                  return (
                    <Pressable
                      key={d}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      onPress={() => {
                        setDay(d);
                        if (d !== b.day) setStart(-1);
                        else setStart(b.start);
                      }}
                      style={{ width: 48, height: 58, borderRadius: 14, backgroundColor: on ? c.hero : c.card, borderWidth: on ? 0 : 1, borderColor: c.line, alignItems: 'center', justifyContent: 'center', gap: 2 }}
                    >
                      <T size={11} color={on ? c.lime : c.dim}>
                        {weekdayShort(d)}
                      </T>
                      <T size={16} weight="bold" color={on ? '#ffffff' : c.text}>
                        {String(dayNum(d))}
                      </T>
                    </Pressable>
                  );
                })}
              </ScrollView>
              {sheet.error && !sheet.data ? (
                <ErrorNote error={sheet.error} onRetry={() => sheet.refetch()} />
              ) : !sheet.data ? (
                <Loading />
              ) : choices.length === 0 ? (
                <T size={13} color={c.dim}>
                  No free sessions on {shortDay(day)}.
                </T>
              ) : (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {choices.map((s) => {
                    const on = s.start === start;
                    const current = day === b.day && s.start === b.start;
                    return (
                      <Pressable
                        key={s.start}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: on }}
                        onPress={() => setStart(s.start)}
                        style={{
                          width: '31.5%',
                          minHeight: 58,
                          borderRadius: 14,
                          borderWidth: on ? 2 : 1,
                          borderColor: on ? (dark ? c.lime : c.hero) : c.line,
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
                          {current ? 'Current time' : taka(s.price)}
                        </T>
                      </Pressable>
                    );
                  })}
                </View>
              )}
              {day !== b.day ? (
                <Pressable accessibilityRole="button" onPress={() => (setDay(b.day), setStart(b.start))} style={{ alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' }}>
                  <T size={13} weight="semibold" color={c.limeText}>
                    Back to {shortDay(b.day)}
                  </T>
                </Pressable>
              ) : null}
            </>
          )}
        </View>
        {error ? (
          <Card tone="orange">
            <T size={13} color={c.orange}>
              {error}
            </T>
          </Card>
        ) : null}
      </ScrollView>
      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 12, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.card }}>
        <Button kind="outline" label="Cancel" style={{ flex: 1 }} onPress={goBack} />
        <Button label="Save changes" style={{ flex: 1 }} loading={edit.isPending} onPress={save} />
      </View>
    </KeyboardScreen>
  );
}
