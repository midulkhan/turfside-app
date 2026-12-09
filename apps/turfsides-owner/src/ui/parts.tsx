import { router } from 'expo-router';
import { Bell, Check, ChevronDown, ChevronLeft, Search, Store } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { useInbox } from '@/api/queries';
import { useLive } from '@/api/realtime';
import type { Booking, BookingStatus, EarningEntry } from '@/api/types';
import { useVenue } from '@/api/venue';
import { fromPoisha, onCalendar, relDay, shortDay, taka, takaShort, timeRange, timesLabel } from '@/lib/format';
import { lengthLabel } from '@/lib/pricing';

import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Card, goBack, Sheet, T } from './kit';
import { useTheme } from './theme';

/** "All turfs ▾" / "Mohammadpur Football Hub ▾": opens a sheet to switch turf (owners with more than one). */
export function TurfPicker({ onDark, allowAll = true, label, big, pill }: { onDark?: boolean; allowAll?: boolean; label?: string; big?: boolean; pill?: boolean }) {
  const { c } = useTheme();
  const { venues, selected, select, venue } = useVenue();
  const [open, setOpen] = useState(false);
  if (venues.length === 0) return null;
  const current = allowAll && selected === 'all' ? 'All turfs' : (venue?.name ?? 'Pick a turf');
  const single = venues.length === 1;
  const fg = onDark ? '#ffffff' : c.text;
  const sheet = (
    <Sheet visible={open} onClose={() => setOpen(false)} title={allowAll ? 'Show' : 'Switch turf'} scrolls={false}>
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
  );
  // The header's turf switcher (like Revolut's account pill): initials, name, ▾ when there's a choice.
  if (pill) {
    const mark = current === 'All turfs' ? 'All' : current.split(/\s+/).filter((w) => /^[A-Za-z0-9]/.test(w)).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
    return (
      <>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Turf: ${current}${single ? '' : '. Switch turf'}`}
          disabled={single}
          onPress={() => setOpen(true)}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, borderRadius: 20, paddingLeft: 4, paddingRight: single ? 14 : 10, backgroundColor: c.card, borderWidth: 1, borderColor: c.line, flexShrink: 1, opacity: pressed ? 0.8 : 1 })}
        >
          <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: c.lime, alignItems: 'center', justifyContent: 'center' }}>
            <T size={11} weight="bold" color={c.onLime}>
              {mark}
            </T>
          </View>
          <T size={14} weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
            {current}
          </T>
          {single ? null : <ChevronDown size={16} color={c.dim} strokeWidth={2.2} />}
        </Pressable>
        {sheet}
      </>
    );
  }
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
          <T size={big ? 20 : onDark ? 15 : 13} weight="semibold" color={fg} numberOfLines={1}>
            {current}
          </T>
        </View>
        {single ? null : <ChevronDown size={big ? 18 : 14} color={fg} strokeWidth={2.2} style={big && label ? { marginTop: 16 } : undefined} />}
      </Pressable>
      {sheet}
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
      style={{ width: 40, height: 40, borderRadius: 20, borderWidth: onDark ? 0 : 1, borderColor: c.line, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}
    >
      <Bell size={20} color={onDark ? '#ffffff' : c.text} strokeWidth={2} />
      {unread ? <View style={{ position: 'absolute', top: 8, right: 9, width: 9, height: 9, borderRadius: 5, backgroundColor: c.orangeDot, borderWidth: 2, borderColor: bg }} /> : null}
    </Pressable>
  );
}

/** Opens search (the website's "Search bookings, turfs…"). */
export function SearchButton({ onDark }: { onDark?: boolean }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Search bookings, turfs and tournaments"
      onPress={() => router.push('/search')}
      style={{ width: 40, height: 40, borderRadius: 20, borderWidth: onDark ? 0 : 1, borderColor: c.line, backgroundColor: onDark ? c.heroRaised : c.card, alignItems: 'center', justifyContent: 'center' }}
    >
      <Search size={19} color={onDark ? '#ffffff' : c.text} strokeWidth={2} />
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

/** Where a booking came from, in a word: Walk-in, Website or App. */
export const sourceLabel = (b: Pick<Booking, 'source'>) => (b.source === 'walkin' ? 'Walk-in' : b.source === 'web' ? 'Website' : 'App');

/** One line about how a booking was paid: "App · Paid ৳500, ৳1,500 at turf". */
export function payLine(b: Booking) {
  const src = b.source === 'walkin' && b.series ? `Weekly ${b.series.week}/${b.series.weeks}` : sourceLabel(b);
  if (b.status === 'cancelled') return `${src} · Cancelled${b.source !== 'walkin' ? ', refunded' : ''}`;
  if (b.source === 'walkin' && b.balance && b.balance.due > 0) return `${src} · ${taka(b.balance.due)} due`;
  if (b.source !== 'walkin' && b.payment?.mode === 'partial' && b.payment.dueAtVenue > 0)
    return `${src} · Paid ${taka(b.payment.paidOnline)}, ${taka(b.payment.dueAtVenue)} at turf`;
  return `${src} · ${statusLabel[b.status]}`;
}

/** A booking in a list: initials or walk-in icon, name, time and how it was paid, amount. */
export function BookingRow({ b, showDay, showVenue }: { b: Booking; showDay?: boolean; showVenue?: boolean }) {
  const { c } = useTheme();
  const walkin = b.source === 'walkin';
  const cancelled = b.status === 'cancelled';
  // Every time on the ticket; the day is left out when the list is already grouped by day.
  const times = b.times?.length ? b.times : [b];
  const when = !showDay && times.every((t) => t.day === b.day) ? times.map((t) => timeRange(t.start, t.end)).join(', ') : timesLabel(b, relDay);
  const sub = [when, showVenue ? b.venue.name : null].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/booking/[id]', params: { id: b.id } })}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        backgroundColor: walkin && !cancelled ? c.limeSoft : c.card,
        borderColor: walkin && !cancelled ? c.limeLine : c.line,
        borderWidth: 1,
        borderRadius: 16,
        paddingVertical: 12,
        paddingHorizontal: 14,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: walkin ? c.card : c.chip, alignItems: 'center', justifyContent: 'center' }}>
        {walkin ? (
          <Store size={16} color={c.limeText} />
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
        <T size={12} color={c.dim} numberOfLines={2}>
          {sub}
        </T>
        <T size={12} color={walkin && !cancelled ? c.limeText : cancelled ? c.danger : c.dim} numberOfLines={1}>
          {payLine(b)}
        </T>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <T weight="semibold" color={cancelled ? c.dim : c.text} style={cancelled ? { textDecorationLine: 'line-through' } : undefined}>
          {taka(b.amount)}
        </T>
        {b.earning && !cancelled && b.earning.status !== 'refunded' ? (
          <T size={11} color={c.dim}>
            {taka(b.earning.youGet)} to you after fee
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
  // Part payments: the player paid the rest at the turf, so the payout carries only the advance less the fee.
  const atTurf = !reversal && x.collected != null ? x.gross - x.collected : 0;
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
          {(() => {
            const t = onCalendar({ day: x.booking.day, start: x.booking.start, end: x.booking.end });
            return `${shortDay(t.day)}, ${timeRange(t.start, t.end)}`;
          })()}
          {x.booking.customer ? ` · ${x.booking.customer}` : ''}
          {reversal ? ' · Cancelled · refunded' : ''}
        </T>
        {atTurf > 0 ? (
          <T size={12} color={c.dim} numberOfLines={1}>
            Part paid: {fromPoisha(atTurf)} paid to you at the turf
          </T>
        ) : null}
      </View>
      <T weight="semibold" color={reversal ? c.danger : c.text}>
        {fromPoisha(x.payable ?? x.net)}
      </T>
    </Pressable>
  );
}

/**
 * The header on the tabs and the day sheet (light, like Revolut / Apple's large titles): the turf
 * pill (or `lead`, e.g. a back button) with round search and bell buttons, then a small line, the
 * big title and the page's main action. `inset={false}` when a status-bar band is drawn above it.
 */
export function AppHeader({
  title,
  eyebrow,
  right,
  lead,
  allTurfs = true,
  search = true,
  inset = true,
}: {
  title: string;
  eyebrow?: string;
  right?: ReactNode;
  lead?: ReactNode;
  allTurfs?: boolean;
  search?: boolean;
  inset?: boolean;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: (inset ? insets.top : 0) + 8, paddingHorizontal: 16, paddingBottom: 12, gap: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>{lead ?? <TurfPicker pill allowAll={allTurfs} />}</View>
        {search ? <SearchButton /> : null}
        <BellButton />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          {eyebrow ? (
            <T size={13} color={c.dim} numberOfLines={1}>
              {eyebrow}
            </T>
          ) : null}
          <T size={30} weight="semibold" numberOfLines={1} style={{ letterSpacing: -0.6 }}>
            {title}
          </T>
        </View>
        {right}
      </View>
    </View>
  );
}

/** A round back button for headers. */
export function BackButton({ onPress }: { onPress?: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      hitSlop={6}
      onPress={onPress ?? goBack}
      style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: c.line, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}
    >
      <ChevronLeft size={22} color={c.text} />
    </Pressable>
  );
}

/** A white card of 2–4 numbers side by side (the header's key figures). `accent` tints a money figure. */
export function StatCard({ items }: { items: { label: string; value: string; accent?: boolean }[] }) {
  const { c } = useTheme();
  return (
    <Card style={{ flexDirection: 'row', paddingVertical: 14, paddingHorizontal: 4, borderRadius: 20 }}>
      {items.map((it, i) => (
        <View key={it.label} style={{ flex: 1, alignItems: 'center', paddingHorizontal: 6, borderLeftWidth: i ? 1 : 0, borderLeftColor: c.line }}>
          <T size={12} color={c.dim} numberOfLines={1} align="center">
            {it.label}
          </T>
          <T size={20} weight="bold" color={it.accent ? c.limeText : c.text} numberOfLines={1} adjustsFontSizeToFit align="center" style={{ marginTop: 2 }}>
            {it.value}
          </T>
        </View>
      ))}
    </Card>
  );
}

/**
 * "Where the money came from" (Revolut-style): a ring splitting the day's takings into app
 * bookings and walk-ins (paid at the turf), with counts and amounts beside it, and what's open.
 */
export function MoneySplit({ sheet, label = 'today' }: { sheet?: import('@/api/types').DaySheet; label?: string }) {
  const { c, dark } = useTheme();
  const appColor = dark ? '#f2f4f1' : c.hero;
  // Each booking once (a booking can cover more than one session).
  const seen = new Set<string>();
  let app = 0;
  let walk = 0;
  let appN = 0;
  let walkN = 0;
  for (const s of sheet?.sessions ?? []) {
    const b = s.booking;
    if (!b || seen.has(b.id) || !(s.status === 'booked' || s.status === 'checked_in')) continue;
    seen.add(b.id);
    if (b.source === 'walkin') {
      walk += b.amount;
      walkN += 1;
    } else {
      app += b.amount;
      appN += 1;
    }
  }
  const total = sheet?.summary.revenue ?? app + walk;
  const sum = app + walk;
  const R = 38;
  const C = 2 * Math.PI * R;
  const appLen = sum ? (app / sum) * C : 0;
  const walkLen = sum ? (walk / sum) * C : 0;
  const rows = [
    { key: 'app', label: 'App', n: appN, value: taka(app), color: appColor, ring: false },
    { key: 'walk', label: 'Walk-in', n: walkN, value: taka(walk), color: c.lime, ring: false },
    { key: 'open', label: 'Open', n: null, value: String(sheet?.summary.available ?? 0), color: c.card, ring: true },
    ...(sheet?.summary.blocked ? [{ key: 'closed', label: 'Closed', n: null, value: String(sheet.summary.blocked), color: c.bar, ring: false }] : []),
  ];
  return (
    <Card style={{ borderRadius: 22, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 16 }}>
      <View accessibilityRole="image" accessibilityLabel={`${taka(total)} ${label}: app ${taka(app)}, walk-in ${taka(walk)}`} style={{ width: 96, height: 96, alignItems: 'center', justifyContent: 'center' }}>
        <Svg width={96} height={96} viewBox="0 0 96 96" style={{ position: 'absolute' }}>
          <Circle cx={48} cy={48} r={R} fill="none" stroke={c.chip} strokeWidth={12} />
          {appLen ? <Circle cx={48} cy={48} r={R} fill="none" stroke={appColor} strokeWidth={12} strokeDasharray={`${appLen} ${C}`} transform="rotate(-90 48 48)" /> : null}
          {walkLen ? <Circle cx={48} cy={48} r={R} fill="none" stroke={c.lime} strokeWidth={12} strokeDasharray={`${walkLen} ${C}`} strokeDashoffset={-appLen} transform="rotate(-90 48 48)" /> : null}
        </Svg>
        <T size={11} color={c.dim}>
          {label}
        </T>
        <T size={16} weight="bold" numberOfLines={1} adjustsFontSizeToFit style={{ maxWidth: 66 }}>
          {sheet ? takaShort(total) : '–'}
        </T>
      </View>
      <View style={{ flex: 1, gap: 9 }}>
        {rows.map((r) => (
          <View key={r.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: r.color, borderWidth: r.ring ? 1.5 : 0, borderColor: c.dash }} />
            <T size={13} color={c.dim} style={{ flex: 1 }} numberOfLines={1}>
              {r.label}
              {r.n != null ? ` · ${r.n}` : ''}
            </T>
            <T size={14} weight="semibold">
              {r.value}
            </T>
          </View>
        ))}
      </View>
    </Card>
  );
}

/**
 * A summary like the day card's: one lead figure (money) and a row of small coloured chips.
 */
export function SummaryCard({ label, value, side, chips }: { label: string; value: string; side?: { value: string; label: string }; chips: { label: string; tone?: 'dark' | 'lime' | 'grey' }[] }) {
  const { c, dark } = useTheme();
  return (
    <Card style={{ borderRadius: 22, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T size={12} color={c.dim}>
            {label}
          </T>
          <T size={28} weight="bold" numberOfLines={1} adjustsFontSizeToFit style={{ letterSpacing: -0.6 }}>
            {value}
          </T>
        </View>
        {side ? (
          <View style={{ alignItems: 'flex-end' }}>
            <T size={22} weight="bold">
              {side.value}
            </T>
            <T size={12} color={c.dim}>
              {side.label}
            </T>
          </View>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {chips.map((ch) => {
          const t = ch.tone === 'lime' ? { bg: c.limeSoft, fg: c.limeText, dot: c.limeText } : ch.tone === 'grey' ? { bg: c.muted, fg: c.dim, dot: c.subtle } : { bg: c.chip, fg: c.text, dot: dark ? '#f4f5f0' : c.hero };
          return (
            <View key={ch.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: t.bg, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6 }}>
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: t.dot }} />
              <T size={12.5} weight="semibold" color={t.fg}>
                {ch.label}
              </T>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

type Times = { day: string; start: number; end: number; times?: { day: string; start: number; end: number }[] };

/**
 * A ticket's times, listed one under another: the date, then each time with its length. A ticket
 * over several days gets a date line per day. One time reads as one big line.
 */
export function TimesList({ b, dayLabel = shortDay }: { b: Times; dayLabel?: (day: string) => string }) {
  const { c } = useTheme();
  // Dated on the calendar: Friday's 1:00 AM session is on Saturday.
  const times = (b.times?.length ? b.times : [b]).map(onCalendar);
  const total = times.reduce((n, t) => n + (t.end - t.start), 0);
  const days = [...new Set(times.map((t) => t.day))];
  if (times.length === 1)
    return (
      <View style={{ gap: 2 }}>
        <T size={18} weight="semibold">
          {dayLabel(times[0]!.day)}, {timeRange(times[0]!.start, times[0]!.end)}
        </T>
        <T size={13} color={c.dim}>
          {lengthLabel(total)}
        </T>
      </View>
    );
  return (
    <View style={{ gap: 10 }}>
      <T size={13} color={c.dim}>
        {times.length} times · {lengthLabel(total)} in all
      </T>
      {days.map((d) => (
        <View key={d} style={{ gap: 6 }}>
          <T size={17} weight="semibold">
            {dayLabel(d)}
          </T>
          {times
            .filter((t) => t.day === d)
            .map((t, i) => (
              <View
                key={t.start}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: i ? 6 : 0, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}
              >
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.limeText }} />
                <T size={16} weight="medium" tabular style={{ flex: 1 }}>
                  {timeRange(t.start, t.end)}
                </T>
                <T size={13} color={c.dim} tabular>
                  {lengthLabel(t.end - t.start)}
                </T>
              </View>
            ))}
        </View>
      ))}
    </View>
  );
}
