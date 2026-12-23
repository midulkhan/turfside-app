import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Check, CircleCheck, Lock, LockOpen, Moon, Plus, Store, Sun, Sunrise, Sunset } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Alert, Pressable, View, type ViewInstance } from 'react-native';

import { useRemoveBlock } from '@/api/queries';
import type { DaySession } from '@/api/types';
import { addDays, clock, longDay, period, taka, timeRange, toHHMM, todayDhaka, weekdayShort } from '@/lib/format';
import { lengthLabel } from '@/lib/pricing';
import { ActionSheet, T } from '@/ui/kit';
import { payLine } from '@/ui/parts';
import { Rows, useTicketGrid } from '@/ui/page';
import { useTheme } from '@/ui/theme';
import { TicketDivider, TicketSurface } from '@/ui/ticket';

const KIND: Record<string, string> = {
  closed: 'Closed',
  maintenance: 'Maintenance',
  event: 'Event',
  private: 'Private / corporate',
  tournament: 'Tournament',
};

/** A closure a tournament made: it opens again when the tournament's dates change, not here. */
export const tournamentClosure = (tournamentId: string) =>
  Alert.alert('Closed for a tournament', 'This time is closed for a tournament. Change the tournament’s dates or cancel it to open the time again.', [
    { text: 'Not now', style: 'cancel' },
    { text: 'Open tournament', onPress: () => router.push({ pathname: '/tournament/[id]', params: { id: tournamentId } }) },
  ]);

/** Open a closed time again (after asking) or close an open one: shared by the home page and the day sheet. */
export function useSessionActions(day: string) {
  const remove = useRemoveBlock();
  const reopen = (s: DaySession) => {
    if (!s.block) return;
    if (s.block.tournamentId) return tournamentClosure(s.block.tournamentId);
    Alert.alert('Open this time again?', `${timeRange(s.start, s.end)} becomes bookable in the app at once.`, [
      { text: 'Keep closed', style: 'cancel' },
      { text: 'Open again', onPress: () => remove.mutate(s.block!.id, { onError: (e) => Alert.alert('Couldn’t open it', e.message) }) },
    ]);
  };
  const closeOne = (s: DaySession) => router.push({ pathname: '/close-time', params: { day, start: toHHMM(s.start), end: toHHMM(s.end) } });
  /** Open a closed time again without asking (the action sheet already asked). */
  const reopenNow = (s: DaySession) => {
    if (!s.block) return;
    if (s.block.tournamentId) return tournamentClosure(s.block.tournamentId);
    remove.mutate(s.block.id, { onError: (e) => Alert.alert('Couldn’t open it', e.message) });
  };
  return { reopen, closeOne, reopenNow };
}

/** One session of a day: booked, closed, being paid, past or open (tap to add a walk-in). */
export function SessionRow({
  s,
  day,
  onReopen,
  onClose,
}: {
  s: DaySession;
  day: string;
  onReopen: (s: DaySession) => void;
  onClose: (s: DaySession) => void;
}) {
  const { c } = useTheme();
  const b = s.booking;
  const walkin = b?.source === 'walkin';
  const time = (
    <View style={{ width: 56 }}>
      <T size={13} weight="semibold" color={s.past ? c.dim : c.text}>
        {clock(s.start, false)}
      </T>
      <T size={11} weight="medium" color={c.dim}>
        {period(s.start)}
      </T>
    </View>
  );
  const box = (bg: string, line: string, dashed = false) => ({
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    backgroundColor: bg,
    borderWidth: dashed ? 1.5 : 1,
    borderStyle: dashed ? ('dashed' as const) : ('solid' as const),
    borderColor: line,
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 14,
    opacity: s.past && s.status === 'available' ? 0.55 : 1,
  });

  if ((s.status === 'booked' || s.status === 'checked_in') && b) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push({ pathname: '/booking/[id]', params: { id: b.id } })}
        style={box(walkin ? c.limeSoft : c.card, walkin ? c.limeLine : c.line)}>
        {time}
        <View style={{ flex: 1, minWidth: 0 }}>
          <T weight="semibold" numberOfLines={1}>
            {b.customer.name}
          </T>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {walkin ? <Store size={13} color={c.limeText} /> : null}
            <T size={12} color={walkin ? c.limeText : c.dim} numberOfLines={1}>
              {payLine(b)}
              {s.bookedFor ? ` · from ${weekdayShort(s.bookedFor)}` : ''}
              {s.waiting ? ` · ${s.waiting} waiting` : ''}
              {b.start !== s.start || b.end !== s.end ? ` · ${timeRange(b.start, b.end)}` : ''}
            </T>
          </View>
        </View>
        <T weight="semibold">{taka(s.price)}</T>
      </Pressable>
    );
  }
  if (s.status === 'blocked') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityHint="Opens this time again"
        onPress={() => onReopen(s)}
        style={box(c.muted, c.line)}>
        {time}
        <View style={{ flex: 1, minWidth: 0 }}>
          <T weight="semibold">Closed · {KIND[s.block?.tournamentId ? 'tournament' : (s.block?.kind ?? 'closed')] ?? 'Closed'}</T>
          {s.block?.reason ? (
            <T size={12} color={c.dim} numberOfLines={1}>
              {s.block.reason}
            </T>
          ) : null}
        </View>
        <LockOpen size={18} color={c.dim} />
      </Pressable>
    );
  }
  if (s.status === 'held') {
    return (
      <View style={box(c.infoSoft, c.infoLine)}>
        {time}
        <View style={{ flex: 1 }}>
          <T weight="semibold">Being paid now</T>
          <T size={12} color={c.info}>
            {s.heldUntil ? <HoldLeft until={s.heldUntil} /> : 'A player is paying in the app'}
          </T>
        </View>
        <T weight="semibold">{taka(s.price)}</T>
      </View>
    );
  }
  if (s.past) {
    return (
      <View style={box(c.card, c.line)}>
        {time}
        <View style={{ flex: 1 }}>
          <T weight="semibold" color={c.dim}>
            Not booked
          </T>
        </View>
        <T weight="semibold" color={c.dim}>
          {taka(s.price)}
        </T>
      </View>
    );
  }
  return (
    <View style={box(c.card, c.dash, true)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${clock(s.start)}, open, ${taka(s.price)}. Add a walk-in`}
        onPress={() => router.push({ pathname: '/walkin', params: { day, start: String(s.start) } })}
        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        {time}
        <View style={{ flex: 1 }}>
          <T weight="semibold" color={c.limeText}>
            Open
          </T>
          <T size={12} color={c.dim}>
            Tap to add a walk-in
          </T>
        </View>
        <T weight="semibold">{taka(s.price)}</T>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Close ${clock(s.start)}`}
        hitSlop={6}
        onPress={() => onClose(s)}
        style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center' }}>
        <Lock size={15} color={c.dim} />
      </Pressable>
    </View>
  );
}

/** "Free in 3:05 if they don't pay" — counts down each second. */
function HoldLeft({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  const sec = Math.max(0, Math.ceil((until - now) / 1000));
  return sec > 0 ? `Free in ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} if they don’t pay` : 'Freeing up…';
}

// ── Tickets: the player app's slot design (time · tear line · status), for the owner ─────────────

type Part = 'early' | 'morning' | 'afternoon' | 'evening' | 'night';
const PARTS: { key: Part; label: string; Icon: typeof Sun }[] = [
  { key: 'early', label: 'Early', Icon: Moon },
  { key: 'morning', label: 'Morning', Icon: Sunrise },
  { key: 'afternoon', label: 'Afternoon', Icon: Sun },
  { key: 'evening', label: 'Evening', Icon: Sunset },
  { key: 'night', label: 'Night', Icon: Moon },
];
/** Same split as the player app: Morning 6–12 · Afternoon 12–5 PM · Evening 5–9 PM · Night 9 PM–6 AM. */
function partOf(start: number): Part {
  // Before 6 AM on this date itself (last night's late session): first on the page. The turf's own late
  // sessions run past 1440 and stay at the end, under Night.
  if (start < 6 * 60) return 'early';
  const m = ((start % 1440) + 1440) % 1440;
  if (m < 6 * 60 || m >= 21 * 60) return 'night';
  if (m < 12 * 60) return 'morning';
  if (m < 17 * 60) return 'afternoon';
  return 'evening';
}
/** "Last night", or "Late Wed" on another day's sheet. */
const lateLabel = (bookedFor?: string | null) => (!bookedFor ? 'Early' : bookedFor === addDays(todayDhaka(), -1) ? 'Last night' : `Late ${weekdayShort(bookedFor)}`);
const spaced = (s: number, e: number) => timeRange(s, e).replace('–', ' – ');

/** One session as a ticket. Tap: open → add a walk-in or close it; booked → the booking; closed → open again. */
export function SessionTicket({ s, onPick, readOnly }: { s: DaySession; onPick: (s: DaySession) => void; readOnly?: boolean }) {
  const { c } = useTheme();
  const b = s.booking;
  const booked = (s.status === 'booked' || s.status === 'checked_in') && !!b;
  const walkin = b?.source === 'walkin';
  const kind = booked
    ? walkin
      ? 'walkin'
      : 'app'
    : s.status === 'blocked'
      ? 'closed'
      : s.status === 'held'
        ? 'held'
        : s.past
          ? 'past'
          : 'open';
  const tone = {
    open: { fill: c.card, stroke: c.dash, fg: c.text, sub: c.limeText, dash: c.line },
    // Booked (app or walk-in) looks like the player app: grey with hatching, "Booked".
    app: { fill: c.chip, stroke: c.line, fg: c.dim, sub: c.dim, dash: c.dash },
    walkin: { fill: c.chip, stroke: c.line, fg: c.dim, sub: c.dim, dash: c.dash },
    held: { fill: c.infoSoft, stroke: c.infoLine, fg: c.text, sub: c.info, dash: c.infoLine },
    closed: { fill: c.chip, stroke: c.line, fg: c.dim, sub: c.dim, dash: c.dash },
    past: { fill: c.muted, stroke: c.line, fg: c.subtle, sub: c.subtle, dash: c.dash },
  }[kind];
  const due = !b ? 0 : walkin ? (b.balance?.due ?? 0) : b.payment?.mode === 'partial' ? b.payment.dueAtVenue : 0;
  const range = spaced(s.start, s.end);
  const size = range.length <= 15 ? 13.5 : range.length <= 17 ? 12.5 : 11.5;

  const press = () => {
    if (booked) return router.push({ pathname: '/booking/[id]', params: { id: b.id } });
    if (kind === 'open' || kind === 'closed') onPick(s);
  };

  const status =
    kind === 'open' ? (
      <T size={13} weight="semibold" color={tone.sub} numberOfLines={1}>
        {taka(s.price)} · Open
      </T>
    ) : booked && !readOnly ? (
      // Who's coming, and what to collect from them: what the owner needs at the gate.
      <View style={{ alignItems: 'center', maxWidth: '100%' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' }}>
          {s.status === 'checked_in' ? <CircleCheck size={12} color={c.limeText} /> : walkin ? <Store size={12} color={tone.sub} /> : null}
          <T size={13} weight="semibold" color={c.text} numberOfLines={1} style={{ flexShrink: 1 }}>
            {b!.customer.name}
          </T>
        </View>
        <T size={12} weight={due ? 'semibold' : 'regular'} color={due ? c.orange : tone.sub} numberOfLines={1}>
          {due ? `${taka(due)} due` : s.status === 'checked_in' ? 'Checked in' : walkin ? 'Walk-in' : b!.source === 'web' ? 'Website' : 'App'}
        </T>
      </View>
    ) : kind === 'app' || kind === 'walkin' ? (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' }}>
        {walkin ? <Store size={12} color={tone.sub} /> : <CircleCheck size={12} color={tone.sub} />}
        <T size={13} weight="semibold" color={tone.sub} numberOfLines={1} style={{ flexShrink: 1 }}>
          {s.status === 'checked_in' ? 'Checked in' : 'Booked'}
          {walkin ? ' · Walk-in' : ''}
        </T>
      </View>
    ) : kind === 'held' ? (
      <T size={12} weight="semibold" color={tone.sub} numberOfLines={1}>
        {s.heldUntil ? <HoldShort until={s.heldUntil} /> : 'Being paid'}
      </T>
    ) : (
      <T size={13} color={tone.sub} numberOfLines={1}>
        {kind === 'closed' ? <Lock size={11} color={tone.sub} /> : null}
        {kind === 'closed'
          ? ` ${KIND[s.block?.tournamentId ? 'tournament' : (s.block?.kind ?? 'closed')] ?? 'Closed'}`
          : readOnly
            ? 'Time over'
            : 'Not booked'}
      </T>
    );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${range}, ${kind === 'open' ? `open, ${taka(s.price)}` : booked ? `booked by ${b!.customer.name}${due ? `, ${taka(due)} due` : ''}` : kind === 'closed' ? 'closed' : kind === 'held' ? 'being paid' : 'not booked'}`}
      disabled={readOnly || kind === 'past' || kind === 'held'}
      onPress={press}
      style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.97 : 1 }], opacity: s.past && booked ? 0.75 : 1 })}>
      <TicketSurface
        fill={tone.fill}
        stroke={tone.stroke}
        radius={14}
        notch={8}
        hatch={kind === 'app' || kind === 'walkin' || kind === 'closed'}
        hatchColor={c.dash}
        style={{ paddingVertical: 12, paddingHorizontal: 6 }}>
        <T size={size} weight="bold" color={tone.fg} align="center" numberOfLines={1} adjustsFontSizeToFit style={{ letterSpacing: -0.2 }}>
          {range}
        </T>
        <TicketDivider inset={14} gap={7} dashColor={tone.dash} />
        <View style={{ alignItems: 'center', paddingHorizontal: 6 }}>{status}</View>
      </TicketSurface>
    </Pressable>
  );
}

/** A ticket you pick (walk-in form): white with the price, lime with a ✓ once picked. */
function PickTicket({ s, on, error, onPress }: { s: DaySession; on: boolean; error?: boolean; onPress: () => void }) {
  const { c } = useTheme();
  const range = spaced(s.start, s.end);
  const size = range.length <= 15 ? 13.5 : range.length <= 17 ? 12.5 : 11.5;
  const tone = on
    ? { fill: c.lime, stroke: c.lime, fg: c.onLime, sub: c.onLime, dash: 'rgba(18,23,26,0.28)' }
    : { fill: c.card, stroke: error ? c.danger : c.dash, fg: c.text, sub: c.limeText, dash: c.line };
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`${range}, ${taka(s.price)}`}
      onPress={() => {
        void Haptics.selectionAsync().catch(() => {});
        onPress();
      }}
      style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.97 : 1 }] })}>
      <TicketSurface
        fill={tone.fill}
        stroke={tone.stroke}
        strokeWidth={on ? 1.5 : 1}
        radius={14}
        notch={8}
        style={{ paddingVertical: 12, paddingHorizontal: 6 }}>
        <T size={size} weight="bold" color={tone.fg} align="center" numberOfLines={1} adjustsFontSizeToFit style={{ letterSpacing: -0.2 }}>
          {range}
        </T>
        <TicketDivider inset={14} gap={7} dashColor={tone.dash} />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          {on ? (
            <View
              style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: c.onLime, alignItems: 'center', justifyContent: 'center' }}>
              <Check size={11} color={c.lime} strokeWidth={3.5} />
            </View>
          ) : null}
          <T size={13} weight="semibold" color={tone.sub} numberOfLines={1}>
            {on ? 'Selected' : taka(s.price)}
          </T>
        </View>
      </TicketSurface>
    </Pressable>
  );
}

/** "Paying · 3:05" — counts down each second while a player pays. */
function HoldShort({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  const sec = Math.max(0, Math.ceil((until - now) / 1000));
  return sec > 0 ? `Paying · ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : 'Freeing up…';
}

/**
 * The day's sessions as tickets, grouped Morning / Afternoon / Evening / Night with a timeline on
 * the left (the player app's "Choose a time"). `mark` puts a ref + onLayout on one session (the
 * first that hasn't ended) so the page can scroll to it.
 */
export function SessionTimeline({
  sessions,
  day,
  onReopen,
  onClose,
  mark,
  select,
  grouped = true,
}: {
  sessions: DaySession[];
  day: string;
  onReopen?: (s: DaySession) => void;
  onClose?: (s: DaySession) => void;
  mark?: { index: number; ref: React.Ref<ViewInstance>; onLayout?: () => void };
  /** Pick mode (the walk-in form): tickets toggle on and off instead of opening actions. */
  select?: { picked: number[]; onToggle: (s: DaySession) => void; error?: boolean };
  /** false: one grid of tickets, no Morning / Afternoon / Evening / Night rail. */
  grouped?: boolean;
}) {
  const { c } = useTheme();
  const cols = useTicketGrid();
  // The session tapped (open or closed): its actions show in a bottom sheet.
  const [picked, setPicked] = useState<DaySession | null>(null);
  const closed = picked?.status === 'blocked';
  const reason = picked?.block ? (KIND[picked.block.tournamentId ? 'tournament' : picked.block.kind] ?? 'Closed') : 'Closed';
  const groups = !grouped
    ? [{ ...PARTS[1]!, items: sessions.map((s, i) => ({ s, i })) }]
    : PARTS.map((p) => ({ ...p, items: sessions.map((s, i) => ({ s, i })).filter(({ s }) => partOf(s.start) === p.key) })).filter(
        (g) => g.items.length,
      );
  return (
    <View>
      {groups.map((g, gi) => {
        const now = g.items.some(({ s }) => !s.past) && !groups.slice(0, gi).some((x) => x.items.some(({ s }) => !s.past));
        return (
          <View key={g.key} style={{ flexDirection: 'row' }}>
            {/* One continuous line; the part's icon and name sit on it. */}
            {grouped ? (
              <View style={{ width: 64, alignItems: 'center', justifyContent: 'center', marginRight: 6, paddingBottom: 8 }}>
                <View
                  style={{
                    position: 'absolute',
                    top: gi === 0 ? 8 : 0,
                    bottom: gi === groups.length - 1 ? 16 : 0,
                    width: 2,
                    backgroundColor: c.line,
                  }}
                />
                <View style={{ alignItems: 'center', gap: 4, paddingVertical: 8, backgroundColor: c.bg }}>
                  <g.Icon size={20} color={now ? c.limeText : c.text} strokeWidth={1.6} />
                  <T size={11.5} color={now ? c.limeText : c.dim} weight={now ? 'semibold' : 'regular'} numberOfLines={1}>
                    {g.key === 'early' ? lateLabel(g.items.find(({ s }) => s.bookedFor)?.s.bookedFor) : g.label}
                  </T>
                </View>
              </View>
            ) : null}
            <Rows cols={cols} gap={8} style={{ flex: 1, paddingBottom: 8 }}>
              {g.items.map(({ s, i }) => (
                <View
                  key={`${s.kind ?? 's'}-${s.start}-${s.booking?.id ?? i}`}
                  ref={mark && i === mark.index ? mark.ref : undefined}
                  onLayout={mark && i === mark.index ? mark.onLayout : undefined}>
                  {select ? (
                    s.status === 'available' && !s.past ? (
                      <PickTicket s={s} on={select.picked.includes(s.start)} error={select.error} onPress={() => select.onToggle(s)} />
                    ) : (
                      <SessionTicket s={s} onPick={setPicked} readOnly />
                    )
                  ) : (
                    <SessionTicket s={s} onPick={setPicked} />
                  )}
                </View>
              ))}
            </Rows>
          </View>
        );
      })}
      <ActionSheet
        visible={!!picked}
        onClose={() => setPicked(null)}
        title={picked ? spaced(picked.start, picked.end) : ''}
        sub={
          picked
            ? `${longDay(day)} · ${lengthLabel(picked.end - picked.start)}${closed && picked.block?.reason ? ` · ${picked.block.reason}` : ''}`
            : undefined
        }
        badge={
          picked ? (
            <View style={{ backgroundColor: closed ? c.muted : c.limeSoft, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 }}>
              <T size={13} weight="bold" color={closed ? c.dim : c.limeText}>
                {closed ? reason : taka(picked.price)}
              </T>
            </View>
          ) : null
        }
        actions={
          !picked
            ? []
            : closed
              ? (onReopen ? [
                  {
                    label: 'Open again',
                    sub: 'Players can book this time in the app at once.',
                    tone: 'lime',
                    icon: <LockOpen size={20} color={c.onLime} />,
                    onPress: () => onReopen(picked),
                  } as const,
                ] : [])
              : [
                  {
                    label: 'Add a walk-in',
                    sub: 'Book it for someone at the counter.',
                    tone: 'lime',
                    icon: <Plus size={20} color={c.onLime} />,
                    onPress: () => router.push({ pathname: '/walkin', params: { day, start: String(picked.start) } }),
                  },
                  // Owners only (staff get no onClose).
                  ...(onClose
                    ? [
                        {
                          label: 'Close this time',
                          sub: 'Players can’t book it (maintenance, event, rain…).',
                          tone: 'danger' as const,
                          icon: <Lock size={19} color={c.danger} />,
                          onPress: () => onClose(picked),
                        },
                      ]
                    : []),
                ]
        }
      />
    </View>
  );
}
