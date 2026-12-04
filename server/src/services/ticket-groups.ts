/**
 * One booking = one ticket = one QR code, however many slots it has and whatever gaps lie between
 * them. Slots booked together share an order (app checkout or a walk-in), and every live slot of
 * that order is on the same ticket. Cancelled slots of the order make a ticket of their own.
 *
 * For showing and admitting, a ticket's slots fall into time blocks: back-to-back slots on the same
 * day are one block ("8:00–10:00 AM"); a gap starts the next one ("11:00 AM–12:00 PM").
 * At the gate the pass admits one block at a time (see blockToAdmit), so the same QR works again
 * for the later times.
 */
import { one, q } from '../db';
import { instant } from '../lib/time';

type Timed = { day: string; start: number; end: number };
export type TicketSlot = Timed & { id: string; status: string };

/**
 * What's still owed on a walk-in at the turf (poisha): the order's price less what the turf took
 * (orders.paid_amount; null = paid in full). 0 for app bookings and older walk-ins without an order.
 */
export async function walkinDue(orderId: string | null | undefined, source: string | null | undefined) {
  if (source !== 'walkin' || !orderId) return 0;
  const o = await one<{ due: string }>('select greatest(0, total - coalesce(paid_amount, total)) due from orders where id = $1', [orderId]);
  return Number(o?.due ?? 0);
}

const SHOWN = "status in ('confirmed','checked_in','completed','cancelled')";
const isCancelled = (s: { status: string }) => s.status === 'cancelled';

/** Same ticket: the same order, and both cancelled or both not. */
export const sameTicket = (a: { status: string }, b: { status: string }) => isCancelled(a) === isCancelled(b);

/** Back-to-back slots on the same day make one block; a gap or another day starts the next. */
export function blocksOf<S extends Timed>(slots: S[]): S[][] {
  const sorted = [...slots].sort((a, b) => (a.day === b.day ? a.start - b.start : a.day < b.day ? -1 : 1));
  const out: S[][] = [];
  for (const s of sorted) {
    const last = out.at(-1)?.at(-1);
    if (last && last.day === s.day && last.end === s.start) out.at(-1)!.push(s);
    else out.push([s]);
  }
  return out;
}

/** The times a ticket covers, one entry per block: what tickets, passes and emails list. */
export const timesOf = (slots: Timed[]) => blocksOf(slots).map((b) => ({ day: b[0]!.day, start: b[0]!.start, end: b.at(-1)!.end }));

/** All slots on the same ticket as this booking (itself included), in time order. */
export async function ticketSlots(bookingId: string): Promise<TicketSlot[]> {
  const b = await one<TicketSlot & { order_id: string | null }>(
    'select id, order_id, day::text, start_min as start, end_min as "end", status from bookings where id = $1',
    [bookingId],
  );
  if (!b) return [];
  if (!b.order_id) return [b];
  const all = await q<TicketSlot>(
    `select id, day::text, start_min as start, end_min as "end", status from bookings
      where order_id = $1 and ${SHOWN} order by day, start_min`,
    [b.order_id],
  );
  const mine = all.filter((x) => sameTicket(x, b));
  return mine.length ? mine : [b];
}

/**
 * What the gate admits now: the earliest block that isn't over yet.
 *  ok   — it has slots still to check in (check those in)
 *  used — it was already checked in
 *  over — every time on the ticket has passed
 */
export function blockToAdmit(slots: TicketSlot[], now = Date.now()) {
  const live = slots.filter((s) => !isCancelled(s));
  for (const block of blocksOf(live)) {
    const last = block.at(-1)!;
    if (instant(last.day, last.end).getTime() <= now) continue;
    const open = block.filter((s) => s.status === 'confirmed');
    return { state: open.length ? ('ok' as const) : ('used' as const), block, ids: open.map((s) => s.id) };
  }
  return { state: 'over' as const, block: [] as TicketSlot[], ids: [] as string[] };
}

/**
 * A ticket's status from its slots: confirmed while any time is still to come and not yet
 * checked in (so a ticket stays upcoming after its first time is used), then checked in or
 * completed. A cancelled ticket is cancelled.
 */
export function ticketStatus(slots: { status: string; day: string; end: number }[], now = Date.now()) {
  const live = slots.filter((s) => !isCancelled(s));
  if (!live.length) return 'cancelled';
  if (live.some((s) => s.status === 'confirmed' && instant(s.day, s.end).getTime() >= now)) return 'confirmed';
  if (live.some((s) => s.status === 'checked_in')) return 'checked_in';
  return 'completed';
}

/** The gate opens a time block this long before it starts (players arrive early to warm up). */
export const CHECK_IN_EARLY_MS = 60 * 60_000;

/**
 * Too early to check this block in: null when it's fine, else what to tell the gate, e.g.
 * "This ticket is for Sat 12 Dec, 8:00 PM. Check-in opens an hour before." Without it a pass for next
 * week could be checked in today, and on the day the gate would say it was already used.
 */
export function tooEarly(block: Timed[], now = Date.now()) {
  const first = block[0];
  if (!first) return null;
  const at = instant(first.day, first.start);
  if (at.getTime() - now <= CHECK_IN_EARLY_MS) return null;
  const local = new Date(at.getTime() + 6 * 3600_000); // Dhaka is UTC+6, no daylight saving
  const day = local.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const h = local.getUTCHours();
  const time = `${h % 12 || 12}:${String(local.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  return { opensAt: new Date(at.getTime() - CHECK_IN_EARLY_MS).toISOString(), message: `This ticket is for ${day}, ${time}. Check-in opens an hour before.` };
}
