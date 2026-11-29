import { router } from 'expo-router';
import { Bell, Check, ChevronDown, Footprints, Search } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { useInbox } from '@/api/queries';
import { useLive } from '@/api/realtime';
import type { Booking, BookingStatus, EarningEntry } from '@/api/types';
import { useVenue } from '@/api/venue';
import { fromPoisha, relDay, shortDay, taka, timeRange } from '@/lib/format';

import { Sheet, T } from './kit';
import { useTheme } from './theme';

/** "All turfs ▾" / "Mohammadpur Football Hub ▾": opens a sheet to pick a turf. */
export function TurfPicker({ onDark, allowAll = true, label }: { onDark?: boolean; allowAll?: boolean; label?: string }) {
  const { c } = useTheme();
  const { venues, selected, select, venue } = useVenue();
  const [open, setOpen] = useState(false);
  if (venues.length === 0) return null;
  const current = allowAll && selected === 'all' ? 'All turfs' : (venue?.name ?? 'Pick a turf');
  const single = venues.length === 1;
  const fg = onDark ? '#ffffff' : c.text;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Turf: ${current}${single ? '' : '. Change'}`}
        disabled={single}
        onPress={() => setOpen(true)}
        style={{
          minHeight: 44,
          paddingHorizontal: onDark ? 0 : 12,
          borderRadius: 12,
          borderWidth: onDark ? 0 : 1,
          borderColor: c.line,
          backgroundColor: onDark ? 'transparent' : c.card,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          flexShrink: 1,
        }}
      >
        <View style={{ flexShrink: 1 }}>
          {label ? (
            <T size={12} color={onDark ? c.heroDim : c.dim}>
              {label}
            </T>
          ) : null}
          <T size={onDark ? 15 : 13} weight="semibold" color={fg} numberOfLines={1}>
            {current}
          </T>
        </View>
        {single ? null : <ChevronDown size={14} color={fg} strokeWidth={2.2} />}
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)} title="Show">
        <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 8 }}>
          {(allowAll ? [{ id: 'all', name: 'All turfs', area: `${venues.length} turfs` }] : []).concat(venues.map((v) => ({ id: v.id, name: v.name, area: v.area }))).map((v) => {
            const on = (allowAll ? selected : venue?.id) === v.id;
            return (
              <Pressable
                key={v.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => {
                  select(v.id);
                  setOpen(false);
                }}
                style={{ minHeight: 56, borderRadius: 14, borderWidth: 1, borderColor: on ? c.limeLine : c.line, backgroundColor: on ? c.limeSoft : c.card, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}
              >
                <View style={{ flex: 1 }}>
                  <T weight="semibold">{v.name}</T>
                  <T size={12} color={c.dim}>
                    {v.area}
                  </T>
                </View>
                {on ? <Check size={18} color={c.limeText} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </Sheet>
    </>
  );
}

/** Bell with an orange dot when something is unread. */
export function BellButton({ onDark }: { onDark?: boolean }) {
  const { c } = useTheme();
  const unread = useInbox().data?.unread ?? 0;
  const bg = onDark ? c.heroRaised : c.card;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={unread ? `Notifications, ${unread} new` : 'Notifications'}
      onPress={() => router.push('/notifications')}
      style={{ width: 44, height: 44, borderRadius: 12, borderWidth: onDark ? 0 : 1, borderColor: c.line, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}
    >
      <Bell size={20} color={onDark ? '#ffffff' : c.text} strokeWidth={2} />
      {unread ? <View style={{ position: 'absolute', top: 9, right: 10, width: 9, height: 9, borderRadius: 5, backgroundColor: c.orangeDot, borderWidth: 2, borderColor: bg }} /> : null}
    </Pressable>
  );
}

/** Opens search (the website's "Search bookings, turfs…"). */
export function SearchButton() {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Search bookings, turfs and tournaments"
      onPress={() => router.push('/search')}
      style={{ width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: c.line, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center' }}
    >
      <Search size={19} color={c.text} strokeWidth={2} />
    </Pressable>
  );
}

/** "● Live" (socket joined), "Connecting", or "Auto-refresh" (polling every 20 s). */
export function LiveChip({ onDark }: { onDark?: boolean }) {
  const { c } = useTheme();
  const state = useLive();
  const color = state === 'live' ? (onDark ? c.lime : c.limeText) : onDark ? c.heroDim : c.dim;
  const label = state === 'live' ? 'Live' : state === 'connecting' ? 'Connecting' : 'Auto-refresh';
  return (
    <View
      accessibilityLabel={state === 'live' ? 'Live: bookings from the app appear here instantly' : state === 'polling' ? 'Refreshing every 20 seconds' : 'Connecting to live updates'}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: onDark ? c.heroRaised : c.chip, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 }}
    >
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />
      <T size={12} weight="semibold" color={color}>
        {label}
      </T>
    </View>
  );
}

export const statusLabel: Record<BookingStatus, string> = {
  confirmed: 'Confirmed',
  checked_in: 'Checked in',
  completed: 'Completed',
  cancelled: 'Cancelled',
  held: 'Being paid',
  pending: 'Being paid',
  expired: 'Expired',
};
export const statusTone = (s: BookingStatus) =>
  s === 'confirmed' ? 'lime' : s === 'checked_in' ? 'success' : s === 'cancelled' || s === 'expired' ? 'danger' : s === 'completed' ? 'neutral' : 'info';

/** One line about how a booking was paid: "App · Paid ৳500, ৳1,500 at turf". */
export function payLine(b: Booking) {
  const src = b.source === 'walkin' ? 'Walk-in' : 'App';
  if (b.status === 'cancelled') return `${src} · Cancelled${b.source !== 'walkin' ? ', refunded' : ''}`;
  if (b.source !== 'walkin' && b.payment?.mode === 'partial' && b.payment.dueAtVenue > 0)
    return `${src} · Paid ${taka(b.payment.paidOnline)}, ${taka(b.payment.dueAtVenue)} at turf`;
  return `${src} · ${statusLabel[b.status]}`;
}

/** A booking in a list: initials or walk-in icon, name, time and how it was paid, amount. */
export function BookingRow({ b, showDay, showVenue }: { b: Booking; showDay?: boolean; showVenue?: boolean }) {
  const { c } = useTheme();
  const walkin = b.source === 'walkin';
  const cancelled = b.status === 'cancelled';
  const sub = [showDay ? relDay(b.day) : null, timeRange(b.start, b.end), showVenue ? b.venue.name : null].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/booking/[id]', params: { id: b.id } })}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        backgroundColor: walkin && !cancelled ? c.orangeSoft : c.card,
        borderColor: walkin && !cancelled ? c.orangeLine : c.line,
        borderWidth: 1,
        borderRadius: 16,
        paddingVertical: 12,
        paddingHorizontal: 14,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: walkin ? c.card : c.chip, alignItems: 'center', justifyContent: 'center' }}>
        {walkin ? (
          <Footprints size={16} color={c.orange} />
        ) : (
          <T size={13} weight="semibold">
            {b.customer.name
              .split(/\s+/)
              .slice(0, 2)
              .map((w) => w[0]?.toUpperCase() ?? '')
              .join('')}
          </T>
        )}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <T weight="semibold" numberOfLines={1}>
          {b.customer.name}
        </T>
        <T size={12} color={c.dim} numberOfLines={1}>
          {sub}
        </T>
        <T size={12} color={walkin && !cancelled ? c.orange : cancelled ? c.danger : c.dim} numberOfLines={1}>
          {payLine(b)}
        </T>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <T weight="semibold" color={cancelled ? c.dim : c.text} style={cancelled ? { textDecorationLine: 'line-through' } : undefined}>
          {taka(b.amount)}
        </T>
        {b.earning && !cancelled && b.earning.status !== 'refunded' ? (
          <T size={11} color={c.dim}>
            you get {taka(b.earning.youGet)}
          </T>
        ) : null}
      </View>
    </Pressable>
  );
}

/** A line of a payout: booking code, when, customer, what the owner gets (poisha). */
export function EntryLine({ x, last }: { x: EarningEntry; last?: boolean }) {
  const { c } = useTheme();
  const reversal = x.kind === 'reversal';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/booking/[id]', params: { id: x.booking.id } })}
      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: c.muted, gap: 10 }}
    >
      <View style={{ flex: 1 }}>
        <T size={13} weight="semibold" tabular>
          {x.booking.code}
        </T>
        <T size={12} color={c.dim} numberOfLines={1}>
          {shortDay(x.booking.day)}, {timeRange(x.booking.start, x.booking.end)}
          {x.booking.customer ? ` · ${x.booking.customer}` : ''}
          {reversal ? ' · Cancelled · refunded' : ''}
        </T>
      </View>
      <T weight="semibold" color={reversal ? c.danger : c.text}>
        {fromPoisha(x.net)}
      </T>
    </Pressable>
  );
}
