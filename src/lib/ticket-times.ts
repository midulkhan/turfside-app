import { dayOfMonth, formatDay, formatRange, onCalendar, weekday, type DayKey } from '@/lib/time';

type Time = { day: DayKey; start: number; end: number };

/** Every time on a ticket (one QR covers them all). Older servers send only day/start/end. */
// On their real dates: a 1:00 AM session listed under Friday shows as Saturday.
export const ticketTimes = (b: Time & { times?: Time[] }): Time[] =>
  (b.times?.length ? b.times : [{ day: b.day, start: b.start, end: b.end }]).map(onCalendar);

/** "Sat 21 · 8:00–9:00 AM, 11:00 AM–12:00 PM; Sun 22 · …": times grouped by day. */
export function timesText(times: Time[]) {
  const parts: string[] = [];
  let day = '';
  for (const t of times) {
    if (t.day !== day) parts.push(`${weekday(t.day)} ${dayOfMonth(t.day)} · ${formatRange(t.start, t.end)}`);
    else parts[parts.length - 1] += `, ${formatRange(t.start, t.end)}`;
    day = t.day;
  }
  return parts.join('; ');
}

/** For lists: "21 Nov · 8:00–9:00 AM, 11:00 AM–12:00 PM" (one day) or "21 Nov · 8:00–9:00 AM +2 more". */
export function listTimes(times: Time[]) {
  const first = times[0]!;
  const sameDay = times.every((t) => t.day === first.day);
  const when = `${formatDay(first.day, { year: false })} · `;
  if (sameDay && times.length <= 2) return when + times.map((t) => formatRange(t.start, t.end)).join(', ');
  return `${when}${formatRange(first.start, first.end)} +${times.length - 1} more`;
}
