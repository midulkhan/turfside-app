import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import { Copy, Share2, X } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, Share, View, type ScrollViewInstance, type TextInputInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import * as api from '@/api/client';
import { useConfig, useCreateWalkin, useDaySheet, useDaySheets } from '@/api/queries';
import type { Booking, DaySession, SeriesResult } from '@/api/types';
import { useVenue } from '@/api/venue';
import { newIdempotencyKey } from '@/lib/ids';
import { addDays, relDay, taka, timeRange, timesLabel, todayDhaka, validBdPhone, validEmail } from '@/lib/format';
import { Button, Card, Empty, ErrorNote, Field, Header, Loading, Segments, T, goBack, KeyboardScreen } from '@/ui/kit';
import { TimesList, TurfPicker } from '@/ui/parts';
import { useLeaveGuard } from '@/ui/leave-guard';
import { SessionTimeline } from '@/ui/session-row';
import { WeekStrip } from '@/ui/week-strip';
import { useTheme } from '@/ui/theme';

/** Sessions a walk-in can still take. */
const openOf = (sessions: DaySession[] | undefined) => (sessions ?? []).filter((s) => s.status === 'available' && !s.past && s.kind !== 'booking');
const MAX_DAYS = 30;

/**
 * Book a customer in at the counter or on the phone. Sessions can be picked on several dates:
 * everything picked is one booking, with one ticket (QR code) and one email listing every date.
 * Two steps: the times, then the customer. Back on the second returns to the times, nothing lost.
 */
export default function Walkin() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ day?: string; start?: string; name?: string; phone?: string; email?: string }>();
  const today = todayDhaka();
  const [day, setDay] = useState(params.day ?? today);
  const horizon = useConfig().data?.horizonDays ?? 60;
  const { venue, venues } = useVenue();
  const sheet = useDaySheet(venue?.id, day);
  const create = useCreateWalkin();
  // One key per filled-in form, so a double tap or a retry after a timeout never books twice.
  const key = useRef(newIdempotencyKey());

  const open = useMemo(() => openOf(sheet.data?.sessions), [sheet.data]);
  // Session starts picked, by date. Days with nothing picked aren't kept.
  const [picks, setPicks] = useState<Record<string, number[]>>(() => (params.start ? { [day]: [Number(params.start)] } : {}));
  const pickDays = Object.keys(picks).sort();
  // Another turf: its sessions differ, so start the pick again.
  const [pickedFor, setPickedFor] = useState(venue?.id);
  if (pickedFor !== venue?.id) {
    setPickedFor(venue?.id);
    if (pickedFor !== undefined) setPicks({});
  }
  const [name, setName] = useState(params.name ?? '');
  const [phone, setPhone] = useState(params.phone ?? '');
  const [email, setEmail] = useState(params.email ?? '');
  // null = follow the listed price of the picked sessions; a string = what the owner typed.
  const [amount, setAmount] = useState<string | null>(null);
  const [note, setNote] = useState('');
  // Paid now at the counter; empty = paid in full.
  const [paidNow, setPaidNow] = useState('');
  const [step, setStep] = useState<'times' | 'details'>('times');
  const toTimes = () => (setStep('times'), setError(null));
  const [timesTried, setTimesTried] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ bookings: Booking[]; series?: SeriesResult } | null>(null);
  // A regular booking: the same times every week (1 = just this once).
  const [weeks, setWeeks] = useState(1);
  // A regular booking: did they pay for the later weeks now, or will they pay each week at the turf?
  const [later, setLater] = useState<'due' | 'paid'>('due');

  // Every picked date's sessions as they are now: one that was just taken drops out of the pick.
  const sheets = useDaySheets(venue?.id, pickDays);
  const loadingPicks = sheets.some((q) => !q.data);
  const dates = pickDays
    .map((d, i) => {
      const sessions = openOf(sheets[i]?.data?.sessions).filter((s) => picks[d]!.includes(s.start));
      return { day: d, sessions, listed: sessions.reduce((n, s) => n + s.price, 0) };
    })
    .filter((d) => d.sessions.length);
  const many = dates.length > 1;
  const count = dates.reduce((n, d) => n + d.sessions.length, 0);
  const listed = dates.reduce((n, d) => n + d.listed, 0);
  const custom = amount !== null;
  const amountNum = custom ? (amount.trim() === '' ? NaN : Number(amount.replace(/[, ]/g, ''))) : listed;

  const perWeek = Number.isFinite(amountNum) ? amountNum : 0;
  const paidNum = paidNow.trim() === '' ? null : Number(paidNow.replace(/[, ]/g, ''));
  const problems = {
    sessions: count === 0 ? 'Pick at least one open session.' : null,
    name: name.trim().length < 2 ? 'Enter the customer’s name.' : null,
    phone: !validBdPhone(phone) ? 'Enter a Bangladesh mobile number, like 01712345678.' : null,
    email: email.trim() && !validEmail(email) ? 'Check the email, or leave it empty.' : null,
    amount: !Number.isFinite(amountNum) || amountNum < 0 ? 'Enter an amount in taka.' : null,
    paid:
      paidNum != null && (!Number.isFinite(paidNum) || paidNum < 0 || paidNum > (Number.isFinite(amountNum) ? amountNum : 0))
        ? 'Paid now can’t be more than the amount.'
        : null,
  };
  const ok = !Object.values(problems).some(Boolean);

  // The customer fields sit below a long list of sessions, so a failed tap takes the owner straight
  // to the first thing that's missing (and puts the cursor in it).
  const scroll = useRef<ScrollViewInstance>(null);
  const at = useRef<Partial<Record<keyof typeof problems, number>>>({});
  const nameInput = useRef<TextInputInstance>(null);
  const phoneInput = useRef<TextInputInstance>(null);
  const emailInput = useRef<TextInputInstance>(null);
  const amountInput = useRef<TextInputInstance>(null);
  const showFirstProblem = () => {
    const k = (Object.keys(problems) as (keyof typeof problems)[]).find((x) => problems[x]);
    if (!k) return;
    scroll.current?.scrollTo({ y: Math.max(0, (at.current[k] ?? 0) - 16), animated: true });
    const input = { sessions: null, name: nameInput, phone: phoneInput, email: emailInput, amount: amountInput, paid: amountInput }[k];
    if (input) setTimeout(() => input.current?.focus(), 350);
  };

  const toggle = (start: number) => {
    // Say why a tap does nothing at the limits.
    const had = picks[day] ?? [];
    setError(
      had.includes(start)
        ? null
        : had.length >= 8
          ? 'Up to 8 sessions a day on one booking.'
          : !had.length && pickDays.length >= MAX_DAYS
            ? `Up to ${MAX_DAYS} dates on one booking.`
            : null,
    );
    setPicks((p) => {
      const had = p[day] ?? [];
      const next = had.includes(start) ? had.filter((x) => x !== start) : had.length >= 8 ? had : [...had, start];
      const { [day]: _, ...rest } = p;
      if (!next.length) return rest;
      return !had.length && Object.keys(rest).length >= MAX_DAYS ? p : { ...rest, [day]: next };
    });
    key.current = newIdempotencyKey();
    if (weeks > 1 && pickDays.some((d) => d !== day)) setWeeks(1); // weekly repeats are for one date
  };
  const dropDay = (d: string) => {
    setPicks(({ [d]: _, ...rest }) => rest);
    key.current = newIdempotencyKey();
  };

  const next = () => {
    setTimesTried(true);
    if (problems.sessions) return scroll.current?.scrollTo({ y: 0, animated: true });
    setTimesTried(false);
    setStep('details');
  };

  const submit = () => {
    if (loadingPicks) return;
    // Everything picked was taken by someone else meanwhile: back to the times to pick again.
    if (problems.sessions) return setTimesTried(true), toTimes();
    setTried(true);
    setError(null);
    if (!ok) return showFirstProblem();
    if (!venue) return;
    const [first, ...rest] = dates.map((d) => ({ day: d.day, starts: d.sessions.map((s) => s.start).sort((a, b) => a - b) }));
    create.mutate(
      {
        key: key.current,
        body: {
          venueId: venue.id,
          ...first!,
          moreDays: rest.length ? rest : undefined,
          guestName: name.trim(),
          guestPhone: phone.trim(),
          guestEmail: email.trim() || undefined,
          amount: custom ? amountNum : undefined, // left out = the listed price
          note: note.trim() || undefined,
          repeatWeeks: weeks > 1 ? weeks : undefined,
          paid: paidNum != null && paidNum < amountNum ? paidNum : undefined,
          laterWeeks: weeks > 1 ? later : undefined,
        },
      },
      { onSuccess: (r) => setDone(r), onError: (e) => setError(e.message) },
    );
  };

  const upcoming = (sheet.data?.sessions ?? []).filter((s) => !s.past);
  const overCount = (sheet.data?.sessions.length ?? 0) - upcoming.length;

  // Going back by accident would lose every pick: ask first.
  useLeaveGuard(!done && !create.isPending && (count > 0 || name !== (params.name ?? '') || phone !== (params.phone ?? '') || email !== (params.email ?? '') || !!note), {
    title: 'Leave this booking?',
    message: count
      ? `You picked ${count === 1 ? '1 session' : `${count} sessions`}${many ? ` on ${dates.length} dates` : ''}. Nothing is booked yet, and you’ll have to start again.`
      : 'Nothing is booked yet, and you’ll have to start again.',
    stay: 'Keep booking',
    go: 'Leave',
    back: step === 'details' ? toTimes : undefined,
  });

  if (done) return <Done bookings={done.bookings} series={done.series} />;

  return (
    <KeyboardScreen style={{ flex: 1, backgroundColor: c.bg }}>
      <Header
        title={step === 'times' ? 'Walk-in booking' : 'Customer details'}
        subtitle={venue?.name ?? ''}
        onBack={step === 'times' ? undefined : toTimes}
      />
      <ScrollView
        key={step} // each step opens at its top
        ref={scroll}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24, gap: 16 }}
        keyboardShouldPersistTaps="handled">
        {step === 'times' ? (
          <>
            {/* Several turfs: show which one this books, and let it change (with "All turfs" picked
                elsewhere it would quietly be the first turf). */}
            {venues.length > 1 ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <T size={13} weight="semibold" color={c.dim}>
                  Turf
                </T>
                <TurfPicker allowAll={false} pill />
              </View>
            ) : null}
            <View style={{ marginHorizontal: -16, marginTop: -8, marginBottom: -8 }}>
              <WeekStrip day={day} today={today} min={today} max={addDays(today, horizon)} marked={pickDays} onChange={setDay} />
            </View>
            <View style={{ gap: 8 }}>
              {sheet.data ? (
                <T size={13} weight="semibold" color={c.dim}>
                  {open.length ? 'Pick open sessions. You can pick on more than one date.' : 'Nothing open this day: every session is booked, closed or over'}
                </T>
              ) : null}
              {sheet.error && !sheet.data ? (
                <ErrorNote error={sheet.error} onRetry={() => sheet.refetch()} />
              ) : !sheet.data ? (
                <Loading />
              ) : !sheet.data.sessions.length ? (
                <Empty title="No sessions this day" body="This day has no sessions set." />
              ) : (
                <>
                  {/* Sessions that are over can't take a walk-in: leave them out so the open ones come first. */}
                  {overCount ? (
                    <T size={12.5} color={c.dim}>
                      {overCount} earlier {overCount === 1 ? 'session is' : 'sessions are'} over
                    </T>
                  ) : null}
                  <SessionTimeline
                    sessions={upcoming}
                    day={day}
                    grouped={false}
                    select={{ picked: picks[day] ?? [], onToggle: (x) => toggle(x.start), error: !!(problems.sessions && timesTried) }}
                  />
                </>
              )}
              {timesTried && problems.sessions ? (
                <T size={12} color={c.danger}>
                  {problems.sessions}
                </T>
              ) : null}
            </View>
          </>
        ) : (
          <>
            <Card style={{ gap: 4 }}>
              {dates.map((d) => (
                <View key={d.day} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Pressable accessibilityRole="button" accessibilityHint="Goes back to this date’s sessions" onPress={() => (setDay(d.day), toTimes())} style={{ flex: 1, minHeight: 44, justifyContent: 'center' }}>
                    <T size={14} weight="medium">
                      {relDay(d.day)}
                    </T>
                    <T size={12.5} color={c.dim}>
                      {d.sessions.map((s) => timeRange(s.start, s.end)).join(', ')} · {taka(d.listed)}
                    </T>
                  </Pressable>
                  {many ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${relDay(d.day)}`} hitSlop={6} onPress={() => dropDay(d.day)} style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
                      <X size={18} color={c.dim} />
                    </Pressable>
                  ) : null}
                </View>
              ))}
              {many ? (
                <T size={12} color={c.dim}>
                  One booking: one ticket, QR code and email for every date.
                </T>
              ) : null}
            </Card>
            <View
              onLayout={(e) => {
                at.current.name = e.nativeEvent.layout.y;
              }}>
              <Field
                inputRef={nameInput}
                label="Customer name"
                value={name}
                onChangeText={setName}
                autoCapitalize="words"
                autoComplete="name"
                returnKeyType="next"
                onSubmitEditing={() => phoneInput.current?.focus()}
                error={tried ? problems.name : null}
              />
            </View>
            <View
              onLayout={(e) => {
                at.current.phone = e.nativeEvent.layout.y;
              }}>
              <Field
                inputRef={phoneInput}
                label="Phone"
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                autoComplete="tel"
                placeholder="01712 345678"
                error={tried ? problems.phone : null}
              />
            </View>
            <View
              onLayout={(e) => {
                at.current.email = e.nativeEvent.layout.y;
              }}>
              <Field
                inputRef={emailInput}
                label="Email (optional)"
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                placeholder="name@example.com"
                hint="We email them the ticket. No email? Share the ticket link after booking."
                error={tried ? problems.email : null}
              />
            </View>
            <View
              style={{ flexDirection: 'row', gap: 10 }}
              onLayout={(e) => {
                at.current.amount = e.nativeEvent.layout.y;
              }}>
              <View style={{ flex: 1 }}>
                <Field
                  inputRef={amountInput}
                  label="Amount charged"
                  value={amount ?? (listed ? String(listed) : '')}
                  onChangeText={setAmount}
                  keyboardType="number-pad"
                  placeholder="0"
                  error={tried ? problems.amount : null}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Field
                  label="Paid now (optional)"
                  value={paidNow}
                  onChangeText={setPaidNow}
                  keyboardType="number-pad"
                  placeholder="Full amount"
                  error={problems.paid}
                />
              </View>
            </View>
            {paidNum != null && Number.isFinite(paidNum) && Number.isFinite(amountNum) && paidNum < amountNum ? (
              <T size={12} color={c.orange}>
                {taka(amountNum - paidNum)} due at the turf{weeks > 1 ? ' for this week' : ''}. You can mark it paid on the booking.
              </T>
            ) : null}
            <Field label="Note" value={note} onChangeText={setNote} placeholder="Visible only to you" maxLength={300} />
            <View style={{ gap: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <T size={12} color={c.dim}>
                  {count
                    ? `Listed price ${taka(listed)}.${custom ? '' : ' Change the amount for a discount.'}`
                    : 'Pick a session to see its price.'}
                </T>
                {custom && amountNum !== listed ? (
                  <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setAmount(null)}>
                    <T size={12} weight="semibold" color={c.limeText}>
                      Use listed price
                    </T>
                  </Pressable>
                ) : null}
              </View>
              <T size={12} color={c.dim}>
                Tell the customer you’re saving their name and phone for this booking. If this email has a TurfSides account, the booking shows in their app too.
              </T>
            </View>
            {many ? null : (
              <View style={{ gap: 8 }}>
                <T size={13} weight="medium" color={c.dim}>
                  Repeat every week
                </T>
                <Segments
                  items={REPEATS.map((n) => ({ key: String(n), label: n === 1 ? 'Just once' : `${n} weeks` }))}
                  value={String(weeks)}
                  onChange={(k) => setWeeks(Number(k))}
                />
                {weeks > 1 ? (
                  <T size={12} color={c.dim}>
                    Same time every {weekdayOf(dates[0]?.day ?? day)} for {weeks} weeks, {taka(perWeek)} each week. Each week is its own ticket; weeks that are
                    already taken or closed are skipped.
                  </T>
                ) : null}
              </View>
            )}
            {weeks > 1 ? (
              <View style={{ gap: 8 }}>
                <T size={13} weight="medium" color={c.dim}>
                  Later weeks
                </T>
                <Segments
                  items={[
                    { key: 'due', label: 'Pay each week at the turf' },
                    { key: 'paid', label: 'Paid for all weeks now' },
                  ]}
                  value={later}
                  onChange={setLater}
                />
                <T size={12} color={c.dim}>
                  {later === 'due'
                    ? `Weeks 2–${weeks} show ${taka(perWeek)} due. Mark each one paid when they pay that week.`
                    : `Weeks 2–${weeks} are marked paid. Collect ${taka(perWeek * (weeks - 1))} for them now, on top of this week.`}
                </T>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
      {/* Errors sit next to the button, where the owner is looking. */}
      {error ? (
        <View
          style={{
            backgroundColor: c.orangeSoft,
            borderTopWidth: 1,
            borderTopColor: c.orangeLine,
            paddingHorizontal: 20,
            paddingVertical: 10,
          }}>
          <T size={13} color={c.orange}>
            {error}
          </T>
        </View>
      ) : (step === 'times' ? timesTried && problems.sessions : tried && !ok) ? (
        <View
          style={{
            backgroundColor: c.orangeSoft,
            borderTopWidth: 1,
            borderTopColor: c.orangeLine,
            paddingHorizontal: 20,
            paddingVertical: 10,
          }}>
          <T size={13} color={c.orange}>
            {Object.values(problems).find(Boolean)}
          </T>
        </View>
      ) : null}
      <View
        style={{
          backgroundColor: c.card,
          borderTopWidth: 1,
          borderTopColor: c.line,
          paddingHorizontal: 20,
          paddingTop: 14,
          paddingBottom: insets.bottom + 12,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
        }}>
        <View style={{ flex: 1 }}>
          <T size={12} color={c.dim}>
            {count === 1 ? '1 session' : `${count} sessions`}
            {many ? ` · ${dates.length} dates` : ''}
            {weeks > 1 ? (later === 'paid' ? ` · all ${weeks} weeks` : ' · this week') : ''}
          </T>
          <T size={20} weight="bold">
            {taka(weeks > 1 && later === 'paid' ? perWeek * weeks : perWeek)}
          </T>
        </View>
        {step === 'times' ? (
              <Button label="Continue" disabled={loadingPicks} onPress={next} style={{ minHeight: 52, paddingHorizontal: 32 }} />
            ) : (
              <Button label={email.trim() ? 'Book & email ticket' : 'Book now'} loading={create.isPending} disabled={loadingPicks} onPress={submit} style={{ minHeight: 52, paddingHorizontal: 22 }} />
            )}
          </View>
        </KeyboardScreen>
      );
    }

    const REPEATS = [1, 4, 8, 12, 26];
    const weekdayOf = (day: string) =>
      ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(`${day}T00:00:00Z`).getUTCDay()]!;

    function Done({ bookings, series }: { bookings: Booking[]; series?: SeriesResult }) {
      const { c } = useTheme();
      const insets = useSafeAreaInsets();
      const [copied, setCopied] = useState<string | null>(null);
      // The link is fetched on tap, so show which button is working and say if it fails.
      const [busy, setBusy] = useState<string | null>(null);
      const run = (key: string, fn: () => Promise<void>) => {
        if (busy) return;
        setBusy(key);
        fn()
          .catch(() => Alert.alert('Couldn’t get the ticket link', 'Check your connection and try again.'))
          .finally(() => setBusy(null));
      };

      const linkOf = async (b: Booking) => (await api.ticket(b.id)).url;
      const share = async (b: Booking) => {
        const url = await linkOf(b);
        await Share.share({
          message: `Your TurfSides ticket ${b.code}: ${b.venue.name}, ${timesLabel(b)}\n${url}`,
        });
      };
      const copy = async (b: Booking) => {
        await Clipboard.setStringAsync(await linkOf(b));
        setCopied(b.id);
        setTimeout(() => setCopied(null), 2500);
      };

      return (
        <View style={{ flex: 1, backgroundColor: c.bg }}>
          <Header title="Booked" subtitle={bookings[0]?.customer.email ? 'The ticket is on its way to their email' : 'Share the ticket link with the customer'} onBack={goBack} />
          <ScrollView contentContainerStyle={{ padding: 20, gap: 10, paddingBottom: insets.bottom + 24 }}>
            {bookings.map((b) => (
              <Card key={b.id} style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <T weight="semibold">{b.code}</T>
                  <T weight="semibold">{taka(b.amount)}</T>
                </View>
                <T size={13} color={c.dim}>
                  {b.customer.name}
                </T>
                <TimesList b={b} dayLabel={relDay} />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Button
                    small
                    kind="outline"
                    label="Share"
                    icon={(fg) => <Share2 size={16} color={fg} />}
                    style={{ flex: 1 }}
                    loading={busy === `share-${b.id}`}
                    onPress={() => run(`share-${b.id}`, () => share(b).then(() => {}))}
                  />
                  <Button
                    small
                    kind="outline"
                    label={copied === b.id ? 'Copied' : 'Copy link'}
                    icon={(fg) => <Copy size={16} color={fg} />}
                    style={{ flex: 1 }}
                    loading={busy === `copy-${b.id}`}
                    onPress={() => run(`copy-${b.id}`, () => copy(b))}
                  />
                </View>
              </Card>
            ))}
            {series ? (
              <Card style={{ gap: 6 }}>
                <T weight="semibold">
                  Booked {series.weeks} week{series.weeks === 1 ? '' : 's'}
                </T>
                <T size={13} color={c.dim}>
                  {series.skipped.length
                    ? `Skipped ${series.skipped.map((x) => relDay(x.day)).join(', ')}: already taken or closed.`
                    : 'Every week is booked. This is the first week’s ticket; each week has its own in Bookings.'}
                </T>
              </Card>
            ) : null}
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
