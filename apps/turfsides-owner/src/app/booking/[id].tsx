import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { Copy, ExternalLink, Mail, Phone } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Alert, Linking, Pressable, RefreshControl, ScrollView, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SvgXml } from 'react-native-svg';

import {
  useBooking,
  useCancelBooking,
  useCancelSeries,
  useCheckIn,
  useCollectPayment,
  useIsStaff,
  useResendTicket,
  useTicket,
} from '@/api/queries';
import { ApiError, type Booking } from '@/api/types';
import { localPhone } from '@/lib/customers';
import { newIdempotencyKey } from '@/lib/ids';
import { dhakaDateTime, taka } from '@/lib/format';
import { Badge, Button, Card, ErrorNote, Field, Header, KeyboardScreen, Loading, Sheet, T } from '@/ui/kit';
import { statusLabel, statusTone, TimesList } from '@/ui/parts';
import { useTheme } from '@/ui/theme';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';

/** Dhaka time as an instant: `end` can pass 1440 (a late session after midnight). */
const endsAt = (day: string, end: number) => Date.parse(`${day}T00:00:00+06:00`) + end * 60_000;
/**
 * Not over yet: the ticket's last time hasn't ended. A ticket can hold gaps (6–7 PM and 9–10 PM),
 * so it's still upcoming at 8 PM; the booking's own day/end are only its first block.
 */
const isUpcoming = (b: Booking) => {
  if (b.status !== 'confirmed' && b.status !== 'checked_in') return false;
  const last = b.times?.length ? b.times[b.times.length - 1]! : { day: b.day, end: b.end };
  return endsAt(last.day, last.end) > Date.now();
};

export default function BookingDetail() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useBooking(id);
  const pull = usePullToRefresh(q.refetch);
  const b = q.data;
  const hasTicket = !!b && (b.status === 'confirmed' || b.status === 'checked_in' || b.status === 'completed');
  const t = useTicket(id, hasTicket);
  const checkIn = useCheckIn();
  const cancel = useCancelBooking();
  const resend = useResendTicket();
  const cancelSeries = useCancelSeries();
  const collect = useCollectPayment();
  const [part, setPart] = useState<string | null>(null);
  // One key per cash collection, kept across retries until the server answers for sure: a retry
  // after a lost answer gets that receipt back instead of recording the money twice.
  /** The key for a collection whose answer hasn't come back, and what it asked for. */
  const collectKey = useRef<{ key: string; ask: string } | null>(null);
  const staff = useIsStaff();
  const page = useRef<ScrollViewInstance>(null);
  const [confirm, setConfirm] = useState(false);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ tone: 'lime' | 'orange'; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  if (!b) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Booking details" />
        <View style={{ padding: 20 }}>{q.error ? <ErrorNote error={q.error} onRetry={() => void q.refetch()} /> : <Loading />}</View>
      </View>
    );
  }

  const app = b.source !== 'walkin';
  const partial = app && b.payment?.mode === 'partial' && b.payment.dueAtVenue > 0;
  const canCheckIn = b.status === 'confirmed' || b.status === 'completed';
  // The answer shows near the top, and most buttons are further down: go up to it.
  const say = (tone: 'lime' | 'orange', text: string) => {
    setMsg({ tone, text });
    page.current?.scrollTo({ y: 0, animated: true });
  };
  const done = (text: string) => say('lime', text);
  const fail = (e: Error) => say('orange', e.message);
  const collectNow = (a: { amount?: number; due?: number }, ok: (r: Booking) => void) => {
    // A retry of the same collection keeps its key; a different amount is a new collection (the
    // balance it sends then stops it if the first one did go through).
    const ask = JSON.stringify([a.amount ?? null, a.due ?? null]);
    if (collectKey.current?.ask !== ask) collectKey.current = { key: newIdempotencyKey(), ask };
    collect.mutate(
      { id: b.id, ...a, key: collectKey.current.key },
      {
        onSuccess: (r) => {
          collectKey.current = null;
          ok(r);
        },
        onError: (e) => {
          // A clear refusal (balance changed, nothing due…) ends this attempt; a lost answer doesn't.
          if (e instanceof ApiError && e.code !== 'network' && e.code !== 'internal') collectKey.current = null;
          fail(e);
        },
      },
    );
  };

  return (
    <KeyboardScreen style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Booking details" />
      <ScrollView
        ref={page}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 14 }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}>
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <T size={22} weight="bold" selectable>
              {b.code}
            </T>
            <Badge label={statusLabel[b.status]} tone={statusTone(b.status)} />
          </View>
          <T size={13} color={c.dim}>
            {b.source === 'web' ? 'Booked on the website' : app ? 'Booked in the app' : 'Walk-in or phone booking'} · {dhakaDateTime(b.createdAt)}
          </T>
        </View>

        <Card tone={app ? undefined : 'lime'} style={{ gap: 8 }}>
          <T size={13} color={c.dim}>
            {b.venue.name}
          </T>
          <TimesList b={b} />
        </Card>

        {msg ? (
          <Card tone={msg.tone}>
            <T size={13} color={msg.tone === 'lime' ? c.limeText : c.orange}>
              {msg.text}
            </T>
          </Card>
        ) : null}

        {!app && b.balance && b.balance.due > 0 && b.status !== 'cancelled' ? (
          <Card tone="orange" style={{ gap: 10 }}>
            <T size={13} color={c.orange}>
              {b.customer.name} still owes {taka(b.balance.due)}.
            </T>
            {part != null ? (
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
                <View style={{ flex: 1 }}>
                  <Field label="Amount paid" value={part} onChangeText={setPart} keyboardType="number-pad" placeholder="500" autoFocus />
                </View>
                <Button
                  small
                  label="Save"
                  loading={collect.isPending}
                  disabled={!(Number(part) > 0)}
                  onPress={() =>
                    collectNow({ amount: Number(part), due: b.balance?.due }, (r) => {
                      setPart(null);
                      done(r.balance?.due ? `Saved. ${taka(r.balance.due)} still due.` : 'Paid in full.');
                    })
                  }
                />
              </View>
            ) : (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button
                  small
                  kind="lime"
                  label={`Paid ${taka(b.balance.due)}`}
                  style={{ flex: 1 }}
                  loading={collect.isPending}
                  onPress={() => collectNow({ due: b.balance?.due }, () => done('Paid in full.'))}
                />
                <Button small kind="outline" label="Part of it" style={{ flex: 1 }} onPress={() => setPart('')} />
              </View>
            )}
          </Card>
        ) : null}

        {canCheckIn && isUpcoming(b) ? (
          <Button
            kind="lime"
            label="Check in"
            loading={checkIn.isPending}
            onPress={() => checkIn.mutate(b.id, { onSuccess: () => done('Checked in.'), onError: fail })}
          />
        ) : null}

        <Card style={{ gap: 12 }}>
          <Line
            label="Customer"
            value={b.customer.name}
            sub={b.customer.guest ? 'Not on the app' : app ? undefined : 'Also in their TurfSides app'}
            action={
              !staff && localPhone(b.customer.phone) ? (
                <Button
                  small
                  kind="ghost"
                  label="History"
                  onPress={() => router.push({ pathname: '/customer/[key]', params: { key: localPhone(b.customer.phone).slice(1) } })}
                />
              ) : undefined
            }
          />
          {b.customer.phone ? (
            <Line
              label="Phone"
              value={b.customer.phone}
              action={
                <IconButton label={`Call ${b.customer.phone}`} onPress={() => void Linking.openURL(`tel:${b.customer.phone}`)}>
                  <Phone size={16} color={c.text} />
                </IconButton>
              }
            />
          ) : null}
          {b.customer.email ? (
            <Line
              label="Email"
              value={b.customer.email}
              action={
                <IconButton label={`Email ${b.customer.email}`} onPress={() => void Linking.openURL(`mailto:${b.customer.email}`)}>
                  <Mail size={16} color={c.text} />
                </IconButton>
              }
            />
          ) : null}
          <Line label={app ? 'Paid (bKash)' : 'Charged'} value={taka(partial ? b.payment!.paidOnline : (b.balance?.total ?? b.amount))} />
          {!app && b.balance && b.balance.due > 0 ? (
            <Line label="Due at the turf" value={taka(b.balance.due)} sub={`${taka(b.balance.paid)} paid so far`} strong />
          ) : null}
          {partial ? <Line label="Collect at the turf" value={taka(b.payment!.dueAtVenue)} strong /> : null}
          {b.earning && partial && b.earning.status !== 'refunded' ? (
            // Part paid in the app: the payout is what TurfSides received, less its fee on the full
            // price. The rest is the cash collected at the turf, not paid out.
            <Line
              label={b.earning.status === 'paid' ? 'Paid out to you' : 'Paid out to you tonight'}
              value={taka(b.payment!.paidOnline - b.earning.commission)}
              sub={
                b.earning.status === 'paid' && b.earning.paidAt
                  ? `Paid ${dhakaDateTime(b.earning.paidAt)} · ${taka(b.payment!.paidOnline)} paid online less the ${b.earning.commissionPercent}% fee (${taka(b.earning.commission)}) on the full price`
                  : `${taka(b.payment!.paidOnline)} paid online less the ${b.earning.commissionPercent}% TurfSides fee (${taka(b.earning.commission)}) on the full price · at 12:00 AM`
              }
            />
          ) : b.earning ? (
            <Line
              label="You get"
              value={taka(b.earning.youGet)}
              strike={b.earning.status === 'refunded'}
              sub={
                b.earning.status === 'refunded'
                  ? 'Refunded to the player'
                  : b.earning.status === 'paid' && b.earning.paidAt
                    ? `Paid ${dhakaDateTime(b.earning.paidAt)}`
                    : `After the ${b.earning.commissionPercent}% TurfSides fee · in your next payout`
              }
            />
          ) : null}
          {b.checkedInAt ? <Line label="Checked in" value={dhakaDateTime(b.checkedInAt)} /> : null}
          {b.cancelledAt ? <Line label="Cancelled" value={dhakaDateTime(b.cancelledAt)} /> : null}
          {b.addons?.length ? (
            <Line
              label="Extras"
              value={b.addons.map((a) => (a.qty > 1 ? `${a.name} × ${a.qty}` : a.name)).join(', ')}
              sub={taka(b.addons.reduce((n, a) => n + a.price, 0))}
            />
          ) : null}
          {b.offer ? <Line label="Offer" value={`${b.offer.percent}% off`} sub={`${taka(b.offer.discount)} off your price`} /> : null}
          {b.promo ? <Line label="Promo code" value={b.promo.code} sub={`${taka(b.promo.discount)} off your price`} /> : null}
          {b.note ? <Line label="Note" value={b.note} /> : null}
          {b.series ? (
            <Line
              label="Weekly booking"
              value={`Week ${b.series.week} of ${b.series.weeks}`}
              sub="Same time every week; each week has its own ticket"
            />
          ) : null}
        </Card>

        {hasTicket && b.status !== 'completed' ? (
          <Card style={{ alignItems: 'center', gap: 12 }}>
            {t.data?.qrSvg ? (
              <View style={{ backgroundColor: '#ffffff', padding: 12, borderRadius: 14 }}>
                <SvgXml xml={t.data.qrSvg} width={180} height={180} />
              </View>
            ) : t.isPending ? (
              <Loading />
            ) : null}
            <T size={12} color={c.dim} align="center">
              {app
                ? 'The player shows this QR from their ticket. Scan it to check them in.'
                : b.customer.email
                  ? 'This QR is on the ticket we emailed the customer.'
                  : 'No email for this customer. Send them the ticket link instead.'}
            </T>
            {t.data ? (
              <View style={{ flexDirection: 'row', gap: 8, alignSelf: 'stretch' }}>
                <Button
                  small
                  kind="outline"
                  label="Open ticket"
                  icon={(fg) => <ExternalLink size={16} color={fg} />}
                  style={{ flex: 1 }}
                  onPress={() => void Linking.openURL(t.data!.url)}
                />
                <Button
                  small
                  kind="outline"
                  label={copied ? 'Copied' : 'Copy link'}
                  icon={(fg) => <Copy size={16} color={fg} />}
                  style={{ flex: 1 }}
                  onPress={() => void Clipboard.setStringAsync(t.data!.url).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2500);
                  })}
                />
              </View>
            ) : null}
            {!app ? (
              b.customer.email ? (
                <Button
                  small
                  kind="ghost"
                  label="Email ticket again"
                  loading={resend.isPending}
                  onPress={() => resend.mutate(b.id, { onSuccess: (r) => done(`Ticket emailed to ${r.to}.`), onError: fail })}
                />
              ) : (
                <T size={12} color={c.dim} align="center">
                  {staff
                    ? 'To email it instead, ask the owner to add their email.'
                    : 'To email it instead, tap Edit below and add their email.'}
                </T>
              )
            ) : null}
          </Card>
        ) : null}

        {app ? (
          <T size={12} color={c.dim}>
            Cancelling an app booking refunds the player in full and tells them in the app. App bookings can’t be edited: the player paid
            for this time.
          </T>
        ) : null}

        {!app && b.status !== 'cancelled' && !staff ? (
          <Button kind="outline" label="Edit" onPress={() => router.push({ pathname: '/walkin-edit', params: { id: b.id } })} />
        ) : null}
        {isUpcoming(b) && b.status !== 'checked_in' && !staff ? (
          <Button kind="danger" label={b.series ? 'Cancel this week' : 'Cancel booking'} onPress={() => setConfirm(true)} />
        ) : null}
        {b.series && !staff && isUpcoming(b) ? (
          <Button
            kind="outline"
            label="Cancel this and every later week"
            loading={cancelSeries.isPending}
            onPress={() =>
              Alert.alert(
                'Stop the weekly booking?',
                `Cancels this week and every later week for ${b.customer.name}. Weeks already played stay.`,
                [
                  { text: 'Keep it', style: 'cancel' },
                  {
                    text: 'Cancel weeks',
                    style: 'destructive',
                    onPress: () =>
                      cancelSeries.mutate(
                        { id: b.series!.id },
                        { onSuccess: (r) => done(`Cancelled ${r.cancelled} week${r.cancelled === 1 ? '' : 's'}.`), onError: fail },
                      ),
                  },
                ],
              )
            }
          />
        ) : null}
      </ScrollView>

      <Sheet visible={confirm} onClose={() => setConfirm(false)} title="Cancel this booking?">
        <T color={c.dim}>
          {app
            ? b.refundIfCancelled
              ? `${b.customer.name} gets a message in the app and ${b.refundIfCancelled.whole ? 'a full refund' : 'a refund for the times not yet played'} of ${taka(b.refundIfCancelled.amount)}. TurfSides sends the refund to their bKash.`
              : `${b.customer.name} gets a message in the app.`
            : 'The session opens for booking again.'}
        </T>
        <Field label="Reason (optional)" value={reason} onChangeText={setReason} placeholder="Field flooded after rain" maxLength={200} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button kind="outline" label="Keep it" style={{ flex: 1 }} onPress={() => setConfirm(false)} />
          <Button
            kind="danger"
            label="Cancel booking"
            style={{ flex: 1 }}
            loading={cancel.isPending}
            onPress={() =>
              cancel.mutate(
                { id: b.id, reason: reason.trim() },
                {
                  onSuccess: () => {
                    setConfirm(false);
                    done(
                      app && b.refundIfCancelled
                        ? `Cancelled. A refund of ${taka(b.refundIfCancelled.amount)} is on its way to the player.`
                        : 'Cancelled.',
                    );
                  },
                  onError: (e) => {
                    setConfirm(false);
                    fail(e);
                  },
                },
              )
            }
          />
        </View>
      </Sheet>
    </KeyboardScreen>
  );
}

function Line({
  label,
  value,
  sub,
  action,
  strike,
  strong,
}: {
  label: string;
  value: string;
  sub?: string;
  action?: React.ReactNode;
  strike?: boolean;
  strong?: boolean;
}) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={{ flex: 1 }}>
        <T size={12} color={c.dim}>
          {label}
        </T>
        <T
          weight={strong ? 'bold' : 'semibold'}
          selectable
          style={strike ? { textDecorationLine: 'line-through', color: c.dim } : undefined}>
          {value}
        </T>
        {sub ? (
          <T size={12} color={c.dim}>
            {sub}
          </T>
        ) : null}
      </View>
      {action}
    </View>
  );
}

function IconButton({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center' }}>
      {children}
    </Pressable>
  );
}
