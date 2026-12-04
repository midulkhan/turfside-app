/**
 * Dhaka dates, clock times and money. Turf times are Asia/Dhaka (UTC+6, no DST); a day is
 * 'YYYY-MM-DD' in Dhaka and a session time is minutes after that day's midnight (can pass 1440).
 */
const DHAKA_MS = 6 * 3600_000;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const todayDhaka = (now = Date.now()) => new Date(now + DHAKA_MS).toISOString().slice(0, 10);
/** Minutes since Dhaka midnight right now. */
export const nowMinutesDhaka = (now = Date.now()) => {
  const d = new Date(now + DHAKA_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

/**
 * A time as people read it: a session stored on its business day with minutes past midnight
 * ({ day: Fri, start: 1500 }) is Saturday at 1:00 AM. Same as the API's onCalendar.
 */
export function onCalendar<T extends { day: string; start: number; end: number }>(t: T): T {
  if (t.start < 1440) return t;
  return { ...t, day: addDays(t.day, 1), start: t.start - 1440, end: t.end - 1440 };
}
export function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const parts = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  return { dow: d.getUTCDay(), date: d.getUTCDate(), month: d.getUTCMonth(), year: d.getUTCFullYear() };
};
export const weekdayShort = (day: string) => DAYS[parts(day).dow];
export const dayNum = (day: string) => parts(day).date;
/** Monday of the week that holds `day` (weeks start on Monday). */
export const weekStart = (day: string) => addDays(day, -((parts(day).dow + 6) % 7));
/** "Sat 28 Nov" */
export const shortDay = (day: string) => {
  const p = parts(day);
  return `${DAYS[p.dow]} ${p.date} ${MONTHS[p.month]}`;
};
/** "Saturday, 28 November" */
export const longDay = (day: string) => {
  const p = parts(day);
  return `${DAYS_LONG[p.dow]}, ${p.date} ${MONTHS_LONG[p.month]}`;
};
/** "Today", "Tomorrow", "Yesterday" or "Sat 28 Nov". */
export function relDay(day: string, today = todayDhaka()) {
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  if (day === addDays(today, -1)) return 'Yesterday';
  return shortDay(day);
}

/** 420 → "7:00 AM"; 1500 → "1:00 AM". */
export function clock(minutes: number, withPeriod = true) {
  const m = ((minutes % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const s = `${h12}:${String(m % 60).padStart(2, '0')}`;
  return withPeriod ? `${s} ${h24 < 12 ? 'AM' : 'PM'}` : s;
}
export const period = (minutes: number) => (((minutes % 1440) + 1440) % 1440 < 720 ? 'AM' : 'PM');
/** "7:00–8:00 PM", "11:00 PM–12:00 AM". */
export function timeRange(start: number, end: number) {
  const same = period(start) === period(end);
  return `${clock(start, !same)}–${clock(end)}`;
}
/**
 * Every time on a booking, by day: "Today, 7:00–8:00 PM, 9:00–10:00 PM; Sun 22, 7:00–8:00 PM".
 * One booking is one ticket; slots with a gap between them are listed one after another.
 */
export function timesLabel(b: { day: string; start: number; end: number; times?: { day: string; start: number; end: number }[] }, dayLabel: (day: string) => string = shortDay) {
  // Dated on the calendar: Friday's 1:00 AM session reads "Sat, 1:00–2:00 AM".
  const times = (b.times?.length ? b.times : [b]).map(onCalendar);
  const parts: string[] = [];
  let day = '';
  for (const t of times) {
    if (t.day !== day) parts.push(`${dayLabel(t.day)}, ${timeRange(t.start, t.end)}`);
    else parts[parts.length - 1] += `, ${timeRange(t.start, t.end)}`;
    day = t.day;
  }
  return parts.join('; ');
}
export const toHHMM = (m: number) => {
  const x = ((m % 1440) + 1440) % 1440;
  return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
};

/** Date/time of an ISO instant, in Dhaka: "26 Nov, 9:14 PM". */
export function dhakaDateTime(iso: string) {
  const d = new Date(Date.parse(iso) + DHAKA_MS);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${clock(d.getUTCHours() * 60 + d.getUTCMinutes())}`;
}
export const dhakaDayOf = (iso: string) => new Date(Date.parse(iso) + DHAKA_MS).toISOString().slice(0, 10);

const grouping = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const grouping2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Taka with Bangladeshi grouping: 125000 → "৳1,25,000". Paisa shown only when non-zero. */
export function taka(t: number) {
  const neg = t < 0;
  const a = Math.abs(t);
  const s = Number.isInteger(Math.round(a * 100) / 100) ? grouping.format(a) : grouping2.format(a);
  return `${neg ? '−' : ''}৳${s}`;
}
/** Poisha (earnings, payouts, passes): 244625 → "৳2,446.25". */
export const fromPoisha = (p: number) => taka(Math.round(p) / 100);
/** ৳1.2k / ৳1.5L / ৳2Cr. */
export function takaShort(t: number) {
  const a = Math.abs(t);
  const sign = t < 0 ? '−' : '';
  const trim = (n: number) => String(Math.round(n * 10) / 10);
  if (a >= 1e7) return `${sign}৳${trim(a / 1e7)}Cr`;
  if (a >= 1e5) return `${sign}৳${trim(a / 1e5)}L`;
  if (a >= 1e3) return `${sign}৳${trim(a / 1e3)}k`;
  return taka(t);
}

/** "just now", "5 min ago", "3 h ago", "2 d ago", then "28 Nov". */
export function ago(iso: string, now = Date.now()) {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  const d = new Date(Date.parse(iso) + DHAKA_MS);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

/** Bangladesh mobile: strip non-digits, drop 880 and a leading 0, then 1[3-9] + 8 digits. */
export function validBdPhone(raw: string) {
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('880')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return /^1[3-9]\d{8}$/.test(d);
}
export const validEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim());

/** "23 – 29 Nov", "28 Nov – 4 Dec", "28 Dec 2026 – 3 Jan 2027"; one day: "Sun 29 Nov". */
export function rangeLabel(from: string, to: string) {
  if (from === to) return shortDay(from);
  const a = parts(from);
  const b = parts(to);
  if (a.year !== b.year) return `${a.date} ${MONTHS[a.month]} ${a.year} – ${b.date} ${MONTHS[b.month]} ${b.year}`;
  if (a.month !== b.month) return `${a.date} ${MONTHS[a.month]} – ${b.date} ${MONTHS[b.month]}`;
  return `${a.date} – ${b.date} ${MONTHS[b.month]}`;
}
/** Days from `from` to `to`, counting both (23–29 Nov is 7). */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
/** "November 2026" for a 'YYYY-MM' or 'YYYY-MM-DD'. */
export const monthTitle = (day: string) => {
  const p = parts(day.length === 7 ? `${day}-01` : day);
  return `${MONTHS_LONG[p.month]} ${p.year}`;
};
/** "Nov" for a day. */
export const monthShort = (day: string) => MONTHS[parts(day).month];
/** The year of a day, as a number. */
export const yearOf = (day: string) => parts(day).year;
/** First and last day of the month `n` months from the one holding `day`. */
export function monthRange(day: string, n = 0) {
  const p = parts(day);
  const first = new Date(Date.UTC(p.year, p.month + n, 1));
  const last = new Date(Date.UTC(p.year, p.month + n + 1, 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}
