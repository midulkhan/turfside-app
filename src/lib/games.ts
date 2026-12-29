/**
 * Games (Join as a player · Find an opponent · Host a game · My games): the rules and wording every
 * Games screen shares, the same as turfsides.com/games. Everything shown comes from the API;
 * nothing here sets a price.
 *
 * Two kinds of game:
 *  - a booked game (`Match`, /v1/matches): a paid booking posted for players or for an opponent team;
 *  - a request without a booking (`Challenge`, /v1/challenges): a turf, a day and a time range. The host
 *    accepts a team, books a session in the range, and it becomes a booked game.
 */
import type { Challenge, Match, MatchLevel, Sport } from '@/features/api/types';
import { prefs } from '@/lib/storage';
import { SPORT_LABEL } from '@/lib/sports';
import { addDays, calendarDay, dayOfWeekIndex, dhakaInstant, dhakaToday, formatClock, formatDay, formatRangeSpaced, type DayKey } from '@/lib/time';

/** A game closes to new players and teams this long before kick-off (the server's rule). */
export const CLOSE_BEFORE_MS = 30 * 60_000;

export const kickoffMs = (m: Pick<Match, 'day' | 'start'>) => dhakaInstant(m.day, m.start);
export const endMs = (m: Pick<Match, 'day' | 'end'>) => dhakaInstant(m.day, m.end);

// ── Days ───────────────────────────────────────────────────────────────────

export type DayFilter = 'today' | 'tomorrow' | 'weekend' | 'any';
export const DAY_FILTERS: { key: DayFilter; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'tomorrow', label: 'Tomorrow' },
  { key: 'weekend', label: 'This weekend' },
  { key: 'any', label: 'Any day' },
];

/**
 * The days a filter covers, in order (undefined = every day). The weekend in Bangladesh is Friday and
 * Saturday: on a Friday it is today and tomorrow, on a Saturday just today.
 */
export function daysOf(f: DayFilter, today: DayKey): (DayKey | undefined)[] {
  if (f === 'today') return [today];
  if (f === 'tomorrow') return [addDays(today, 1)];
  if (f === 'any') return [undefined];
  const dow = dayOfWeekIndex(today); // 0 Sun … 5 Fri, 6 Sat
  if (dow === 6) return [today];
  const fri = addDays(today, (5 - dow + 7) % 7);
  return [fri, addDays(fri, 1)];
}

/** "Sat 3 Jan". */
export const shortDay = (day: DayKey) => formatDay(day, { year: false }).replace(', ', ' ');

const EVENING = 17 * 60;
/** "Today", "Tonight" (from 5 PM), "Tomorrow", else null. After midnight counts on its own calendar day. */
function nearDay(day: DayKey, start: number, today: DayKey) {
  const cal = calendarDay(day, start);
  if (cal === today) return start % 1440 >= EVENING ? 'Tonight' : 'Today';
  return cal === addDays(today, 1) ? 'Tomorrow' : null;
}

/** "Tonight · 9:00 PM", "Tomorrow · 7:00 AM", "Sat 3 Jan · 6:00 PM"; with `end`, the whole range. */
export function whenText(day: DayKey, start: number, end?: number, today = dhakaToday()) {
  return `${nearDay(day, start, today) ?? shortDay(calendarDay(day, start))} · ${end === undefined ? formatClock(start) : rangeText(start, end)}`;
}

/** "Tonight, Tue 30 Dec", "Sat 3 Jan". */
export function dateText(day: DayKey, start: number, today = dhakaToday()) {
  const near = nearDay(day, start, today);
  const d = shortDay(calendarDay(day, start));
  return near ? `${near}, ${d}` : d;
}

// ── Time ranges (minutes after the day's midnight; past 1440 = after midnight) ──────────────

export const RANGES = [
  { key: 'morning', label: 'Morning', from: 6 * 60, to: 9 * 60 },
  { key: 'afternoon', label: 'Afternoon', from: 14 * 60, to: 18 * 60 },
  { key: 'evening', label: 'Evening', from: 19 * 60, to: 22 * 60 },
  { key: 'late', label: 'Late night', from: 22 * 60, to: 25 * 60 },
] as const;
/** Every half hour from 6:00 AM to 2:00 AM the next morning. */
export const TIME_STEPS = Array.from({ length: 41 }, (_, i) => 360 + i * 30);
/** A game needs at least an hour; the last kick-off is an hour before the range ends. */
export const MIN_RANGE = 60;
/** The last kick-off must be at least this far away when a request is opened. */
export const OPEN_AHEAD_MS = 60 * 60_000;

/** "7:00 – 10:00 PM", marked when it runs past midnight. */
export const rangeText = (from: number, to: number) => `${formatRangeSpaced(from, to)}${to > 1440 && from < 1440 ? ' (after midnight)' : ''}`;

/** "in 2d 4h", "in 2h 10m", "in 12m". */
export function untilText(ms: number) {
  const mins = Math.max(1, Math.floor(ms / 60_000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  return d > 0 ? `in ${d}d ${h}h` : h > 0 ? `in ${h}h ${mins % 60}m` : `in ${mins}m`;
}
export function kickoffText(m: Pick<Match, 'day' | 'start' | 'end'>, now: number) {
  if (now >= endMs(m)) return 'Full time';
  if (now >= kickoffMs(m)) return 'Playing now';
  return `Kick-off ${untilText(kickoffMs(m) - now)}`;
}

// ── Sport, size, level ─────────────────────────────────────────────────────

/** Match sizes a host can ask for (badminton: 1-a-side = singles, 2-a-side = doubles). */
export const SPORT_SIZES: Record<Sport, string[]> = {
  football: ['5-a-side', '6-a-side', '7-a-side', '8-a-side', '9-a-side', '11-a-side'],
  cricket: ['6-a-side', '7-a-side', '8-a-side', '11-a-side'],
  badminton: ['1-a-side', '2-a-side'],
};
/** "5-a-side" → "5 v 5"; badminton's "1-a-side" / "2-a-side" → "Singles" / "Doubles". */
export function sideText(format: string) {
  const n = /^(\d+)-a-side$/.exec(format)?.[1];
  if (n === '1') return 'Singles';
  if (n === '2') return 'Doubles';
  return n ? `${n} v ${n}` : format;
}
/** "Football · 5 v 5", "Badminton · Doubles": a request always names its sport. */
export const gameText = (sport: Sport, format: string) => `${SPORT_LABEL[sport]} · ${sideText(format)}`;
/** A booked game's sport is named only when it isn't football (games posted from a booking are football). */
export const sportNote = (sport?: Sport) => (sport && sport !== 'football' ? SPORT_LABEL[sport] : '');
/** A booked game's size: "5-a-side", an opponent game "5 v 5", badminton "Singles" / "Doubles", with the sport when it isn't football. */
export function matchSize(m: Pick<Match, 'format' | 'type' | 'sport'>) {
  const size = m.type === 'opponent' || m.sport === 'badminton' ? sideText(m.format) : m.format;
  return [sportNote(m.sport), size].filter(Boolean).join(' · ');
}

export const levelText = (l: MatchLevel) => l.charAt(0).toUpperCase() + l.slice(1);
export const firstName = (name?: string | null) => (name ?? '').trim().split(/\s+/)[0] ?? '';
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ── Booking for a request ──────────────────────────────────────────────────

/**
 * The host is paying for a session they booked from an accepted request. The ticket page links that
 * booking to the request once it is confirmed (see features/games/auto-link). Kept for an hour at most.
 */
export type PendingLink = { id: string; venueId: string; day: DayKey; from: number; to: number; at: number };
const LINK_KEY = 'ts.challenge.link';
const LINK_MS = 60 * 60_000;

export const savePendingLink = (c: Challenge) =>
  prefs
    .set(LINK_KEY, JSON.stringify({ id: c.id, venueId: c.venue.id, day: c.day, from: c.from, to: c.to, at: Date.now() } satisfies PendingLink))
    .catch(() => {});
export const clearPendingLink = () => prefs.remove(LINK_KEY).catch(() => {});
export async function readPendingLink(): Promise<PendingLink | null> {
  try {
    const l = JSON.parse((await prefs.get(LINK_KEY)) ?? 'null') as PendingLink | null;
    return l?.id && Date.now() - l.at <= LINK_MS ? l : null;
  } catch {
    return null;
  }
}
/** Only a booking at that turf, on that day, that starts inside the range can be linked. */
export const fitsRequest = (r: { venueId: string; day: DayKey; from: number; to: number }, b: { venueId: string; day: DayKey; start: number }) =>
  b.venueId === r.venueId && b.day === r.day && b.start >= r.from && b.start < r.to;
