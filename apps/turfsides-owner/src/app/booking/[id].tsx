import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { Copy, ExternalLink, Mail, Phone } from 'lucide-react-native';
import { useState } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SvgXml } from 'react-native-svg';

import { useBooking, useCancelBooking, useCheckIn, useResendTicket, useTicket } from '@/api/queries';
import type { Booking } from '@/api/types';
import { dhakaDateTime, nowMinutesDhaka, shortDay, taka, timeRange, todayDhaka } from '@/lib/format';
import { Badge, Button, Card, ErrorNote, Field, Header, Loading, Sheet, T } from '@/ui/kit';
import { statusLabel, statusTone } from '@/ui/parts';
import { useTheme } from '@/ui/theme';

const isUpcoming = (b: Booking) => (b.status === 'confirmed' || b.status === 'checked_in') && (b.day > todayDhaka() || (b.day === todayDhaka() && b.end > nowMinutesDhaka()));

export default function BookingDetail() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useBooking(id);
  const b = q.data;
  const hasTicket = !!b && (b.status === 'confirmed' || b.status === 'checked_in' || b.status === 'completed');
  const t = useTicket(id, hasTicket);
  const checkIn = useCheckIn();
  const cancel = useCancelBooking();
  const resend = useResendTicket();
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
  const done = (text: string) => setMsg({ tone: 'lime', text });
  const fail = (e: Error) => setMsg({ tone: 'orange', text: e.message });

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Booking details" />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 14 }}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}
      >
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <T size={22} weight="bold" selectable>
              {b.code}
            </T>
            <Badge label={statusLabel[b.status]} tone={statusTone(b.status)} />
          </View>
          <T size={13} color={c.dim}>
            {app ? 'Booked in the app' : 'Walk-in or phone booking'} · {dhakaDateTime(b.createdAt)}
          </T>
        </View>

        <Card tone={app ? undefined : 'orange'} style={{ gap: 4 }}>
          <T size={13} color={c.dim}>
            {b.venue.name}
          </T>
          <T size={18} weight="semibold">
            {shortDay(b.day)}, {timeRange(b.start, b.end)}
          </T>
        </Card>

        {msg ? (
          <Card tone={msg.tone}>
            <T size={13} color={msg.tone === 'lime' ? c.limeText : c.orange}>
              {msg.text}
            </T>
          </Card>
        ) : null}

        {canCheckIn && isUpcoming(b) ? (
          <Button kind="lime" label="Check in" loading={checkIn.isPending} onPress={() => checkIn.mutate(b.id, { onSuccess: () => done('Checked in.'), onError: fail })} />
        ) : null}

        <Card style={{ gap: 12 }}>
          <Line label="Customer" value={b.customer.name} sub={b.customer.guest ? 'Not on the app' : app ? undefined : 'Also in their TurfSides app'} />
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
          <Line label={app ? 'Paid (bKash)' : 'Charged'} value={taka(partial ? b.payment!.paidOnline : b.amount)} />
          {partial ? <Line label="Collect at the turf" value={taka(b.payment!.dueAtVenue)} strong /> : null}
          {b.earning ? (
            <Line
              label="You get"
              value={taka(b.earning.youGet)}
              strike={b.earning.status === 'refunded'}
              sub={
                b.earning.status === 'refunded'
                  ? 'Refunded to the player'
                  : b.earning.status === 'paid' && b.earning.paidAt
                    ? `Paid ${dhakaDateTime(b.earning.paidAt)}`
                    : 'Pending · paid out tonight at 12:00 AM'
              }
            />
          ) : null}
          {b.checkedInAt ? <Line label="Checked in" value={dhakaDateTime(b.checkedInAt)} /> : null}
          {b.cancelledAt ? <Line label="Cancelled" value={dhakaDateTime(b.cancelledAt)} /> : null}
          {b.note ? <Line label="Note" value={b.note} /> : null}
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
              {app ? 'The player shows this QR from their app. Scan it to check them in.' : 'This QR is on the ticket we emailed the customer.'}
            </T>
            {t.data ? (
              <View style={{ flexDirection: 'row', gap: 8, alignSelf: 'stretch' }}>
                <Button small kind="outline" label="Open ticket" icon={(fg) => <ExternalLink size={16} color={fg} />} style={{ flex: 1 }} onPress={() => void Linking.openURL(t.data!.url)} />
                <Button
                  small
                  kind="outline"
                  label={copied ? 'Copied' : 'Copy link'}
                  icon={(fg) => <Copy size={16} color={fg} />}
                  style={{ flex: 1 }}
                  onPress={() => void Clipboard.setStringAsync(t.data!.url).then(() => setCopied(true))}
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
                  Add the customer’s email on the owner dashboard to send them the ticket.
                </T>
              )
            ) : null}
          </Card>
        ) : null}

        {app ? (
          <T size={12} color={c.dim}>
            Cancelling an app booking refunds the player in full and tells them in the app. App bookings can’t be edited: the player paid for this time.
          </T>
        ) : null}

        {!app && b.status !== 'cancelled' ? (
          <Button kind="outline" label="Edit" onPress={() => router.push({ pathname: '/walkin-edit', params: { id: b.id } })} />
        ) : null}
        {isUpcoming(b) && b.status !== 'checked_in' ? <Button kind="danger" label="Cancel booking" onPress={() => setConfirm(true)} /> : null}
      </ScrollView>

      <Sheet visible={confirm} onClose={() => setConfirm(false)} title="Cancel this booking?">
        <T color={c.dim}>
          {app ? `${b.customer.name} gets a full refund of ${taka(partial ? b.payment!.paidOnline : b.amount)} and a message in the app.` : 'The session opens for booking again.'}
        </T>
        <Field label="Reason (optional)" value={reason} onChangeText={setReason} placeholder="Pitch flooded after rain" maxLength={200} />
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
                    done(app ? 'Cancelled. The player is refunded in full.' : 'Cancelled.');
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
    </View>
  );
}

function Line({ label, value, sub, action, strike, strong }: { label: string; value: string; sub?: string; action?: React.ReactNode; strike?: boolean; strong?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={{ flex: 1 }}>
        <T size={12} color={c.dim}>
          {label}
        </T>
        <T weight={strong ? 'bold' : 'semibold'} selectable style={strike ? { textDecorationLine: 'line-through', color: c.dim } : undefined}>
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
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center' }}>
      {children}
    </Pressable>
  );
}
