/**
 * The turf editor's model: sessions, the "What players will pay" preview and the form checks.
 *
 * The session and price rules are ported from the server (server/src/lib/time.ts: generateSessions,
 * sessionsFor, withTimePrices, priceFor) and its save checks (server/src/services/owner.ts: venueInput,
 * customSlots, sessionSetsJson, bandsJson, scheduleMinutes), so the preview shows exactly what players
 * pay. Here money is whole taka (the server works in poisha). The editor shows prices per session.
 * A turf still priced per hour shows them for its session length and is saved per hour again
 * (Draft.perHour), so a save never changes what sessions of another length cost.
 */
import type { CustomSlotIn, Format, PriceBand, SessionSet, Sport, Venue, VenueInput, Weekday } from '@/api/types';

import { clock } from './format';

export const WEEKDAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const DAY_SHORT: Record<Weekday, string> = { sun: 'Sun', mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat' };
export const FORMATS: Format[] = ['5-a-side', '6-a-side', '7-a-side'];
export const SPORTS: Sport[] = ['football', 'cricket', 'badminton'];
export const SPORT_LABEL: Record<Sport, string> = { football: 'Football', cricket: 'Cricket', badminton: 'Badminton' };
/** The turf's sports; football when the server doesn't say. */
export const sportsOf = (v: { sports?: Sport[] }): Sport[] => (v.sports?.length ? v.sports : ['football']);
export const MAX_PHOTOS = 10;
export const MAX_RULES = 12;
export const MAX_ABOUT = 1000;
export const MAX_POLICY = 300;

// ── Time ──────────────────────────────────────────────────────────────────
export const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
export const fromMin = (m: number) => {
  const x = ((m % 1440) + 1440) % 1440;
  return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
};
/** Loose typing → "HH:MM" ("6" → "06:00", "630" → "06:30", "6:3" stays as typed). */
export function normalizeTime(raw: string) {
  const s = raw.trim().replace(/\./g, ':');
  let m = /^(\d{1,2})$/.exec(s);
  if (m) return Number(m[1]) < 24 ? `${m[1]!.padStart(2, '0')}:00` : raw;
  m = /^(\d{1,2}):?(\d{2})$/.exec(s);
  if (m) return `${m[1]!.padStart(2, '0')}:${m[2]}`;
  return raw;
}
/** Minutes after the turf day's midnight: a time earlier than opening is after midnight. */
const dayMin = (t: string, open: number) => (toMin(t) < open ? toMin(t) + 1440 : toMin(t));
/** "6:00 AM – 11:00 PM" */
export const hoursLabel = (opens: string, closes: string) => `${clock(toMin(opens))} – ${clock(toMin(closes))}`;
/** 60 → "1 hour", 90 → "1h 30m", 45 → "45 min". */
export function lengthLabel(min: number) {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h} hour${h === 1 ? '' : 's'}`;
}

// ── Money ─────────────────────────────────────────────────────────────────
export const WHOLE_TAKA = 'Use whole taka only, with no decimals.';
/** Parsed price, or null when it isn't a whole number. */
export function parseTaka(s: string): number | null {
  const t = s.replace(/[,\s৳]/g, '');
  if (!/^\d+$/.test(t)) return null;
  return Number(t);
}
/** What's wrong with a typed price (same rules as the API), or null. */
export function priceProblem(s: string, required = true): string | null {
  const t = s.replace(/[,\s৳]/g, '');
  if (!t) return required ? 'Enter a price in taka.' : null;
  if (/[.]/.test(t)) return WHOLE_TAKA;
  const n = parseTaka(t);
  if (n == null) return 'Enter a price in taka.';
  if (n < 100) return 'Prices must be at least ৳100.';
  if (n > 100_000) return 'Prices can be at most ৳100,000.';
  return null;
}
/** Shown while typing: only the decimal mistake (the rest waits for Save). */
export const typingProblem = (s: string) => (/\./.test(s) ? WHOLE_TAKA : null);

// ── Session engine (ported from server/src/lib/time.ts; minutes, taka) ─────────
export type Slot = { start: number; end: number; price?: number | null };
type Band = { from: number; to: number; price: number; days: number[] };
type SetRow = { id: string; name: string; live: boolean; days: number[]; slots: Slot[] };
export type Rules = {
  openMin: number;
  closeMin: number;
  lengthMin: number;
  breakMin: number;
  mode: 'fixed' | 'custom';
  sets: SetRow[];
  bands: Band[];
  standard: number;
  /** Weekday index (0 = Sunday) → price. */
  weekday: Record<number, number>;
  /** A turf priced per hour: prices above are for a session of this many minutes; others scale. */
  perHourLen?: number | null;
};

export function generateSessions({ openMin, closeMin, lengthMin, breakMin }: Pick<Rules, 'openMin' | 'closeMin' | 'lengthMin' | 'breakMin'>) {
  const out: Slot[] = [];
  if (lengthMin <= 0 || closeMin <= openMin) return out;
  for (let start = openMin; start + lengthMin <= closeMin; start += lengthMin + breakMin) out.push({ start, end: start + lengthMin, price: null });
  return out;
}

const bandsOn = (bands: Band[], dow: number) => bands.filter((b) => !b.days.length || b.days.includes(dow)).sort((a, b) => a.from - b.from);

function withTimePrices(r: Rules, dow: number): Slot[] {
  const own: Slot[] = [];
  for (const b of bandsOn(r.bands, dow)) {
    if (b.to <= b.from || own.some((x) => b.from < x.end && x.start < b.to)) continue;
    own.push({ start: b.from, end: b.to, price: null });
  }
  if (!own.length) return generateSessions(r);
  own.sort((a, b) => a.start - b.start);
  const len = r.lengthMin;
  const brk = r.breakMin;
  const out: Slot[] = [...own];
  let at = r.openMin;
  let afterOwn = false;
  const fill = (from: number, to: number, beforeOwn: boolean) => {
    if (len <= 0) return;
    const end = to - (beforeOwn ? brk : 0);
    for (let s = from + (afterOwn ? brk : 0); s + len <= end; s += len + brk) out.push({ start: s, end: s + len, price: null });
  };
  for (const x of own) {
    if (x.start > at) fill(at, Math.min(x.start, r.closeMin), x.start <= r.closeMin);
    if (x.end > at) {
      at = x.end;
      afterOwn = true;
    }
  }
  if (at < r.closeMin) fill(at, r.closeMin, false);
  return out.sort((a, b) => a.start - b.start);
}

/** Sessions on a weekday (0 = Sunday), the same way the server picks them (prices per slot). */
export function sessionsFor(r: Rules, dow: number): Slot[] {
  const norm = (l: Slot[]) => [...l].sort((a, b) => a.start - b.start).map((s) => ({ start: s.start, end: s.end, price: s.price ?? null }));
  if (r.mode === 'custom') {
    const live = r.sets.filter((x) => x.live);
    if (!live.length) return [];
    const set = live.find((x) => x.days.includes(dow)) ?? live.find((x) => !x.days.length);
    return set ? norm(set.slots) : [];
  }
  // Per hour, time prices don't make sessions of their own (server: per === 'slot' only).
  if (r.bands.length && !r.perHourLen) return withTimePrices(r, dow);
  return generateSessions(r);
}

export type PriceTag = 'std' | 'time' | 'day' | 'set';
/** Price of one session: the slot's own price → a time price covering its start → weekday → standard. */
export function priceFor(r: Rules, dow: number, s: Slot): { price: number; tag: PriceTag } {
  if (s.price != null) return { price: s.price, tag: 'set' };
  // Per hour: the rate covers a session of perHourLen minutes; longer or shorter ones scale.
  const k = r.perHourLen ? (s.end - s.start) / r.perHourLen : 1;
  const at = (n: number) => Math.round(n * k * 100) / 100;
  const band = r.bands.find((b) => s.start >= b.from && s.start < b.to && (!b.days.length || b.days.includes(dow)));
  if (band) return { price: at(band.price), tag: 'time' };
  const w = r.weekday[dow];
  if (w != null) return { price: at(w), tag: 'day' };
  return { price: at(r.standard), tag: 'std' };
}

export type PreviewRow = { start: number; end: number; price: number; tag: PriceTag };
export const preview = (r: Rules, dow: number): PreviewRow[] => sessionsFor(r, dow).map((s) => ({ start: s.start, end: s.end, ...priceFor(r, dow, s) }));

// ── Editor draft ──────────────────────────────────────────────────────────
export type PhotoItem = { id: string; url: string | null; local?: string; busy?: boolean; failed?: string };
export type SlotDraft = { id: string; start: string; end: string; price: string };
export type SetDraft = { id: string; name: string; live: boolean; days: Weekday[]; slots: SlotDraft[] };
export type BandDraft = { id: string; from: string; to: string; price: string; days: Weekday[] };
export type WeekdayDraft = { id: string; days: Weekday[]; price: string };
export type LengthPreset = '60' | '90' | '120' | 'custom';

export type Draft = {
  name: string;
  area: string;
  address: string;
  city: string;
  mapUrl: string;
  lat: number | null;
  lng: number | null;
  sports: Sport[];
  formats: Format[];
  about: string;
  photos: PhotoItem[];
  mode: 'fixed' | 'custom';
  opens: string;
  closes: string;
  lengthPreset: LengthPreset;
  lengthCustom: string;
  breakMin: string;
  sets: SetDraft[];
  standard: string;
  bands: BandDraft[];
  weekday: WeekdayDraft[];
  specialDates: Record<string, number>;
  amenities: string[];
  rules: string[];
  policy: string;
  published: boolean;
  /**
   * Set for a turf priced per hour: prices here are per `len`-minute session. Each price field keeps
   * its own saved hourly rate (and the price it was shown as), so a field left as it was saves exactly
   * as before, even when two rates show as the same session price.
   */
  perHour?: PerHour | null;
};

/** A field's saved hourly rate and the whole-taka session price it was shown as. */
export type OrigRate = { shown: number; hourly: number };
export type PerHour = {
  len: number;
  standard?: OrigRate;
  weekday: Partial<Record<Weekday, OrigRate>>;
  /** By band id. */
  bands: Record<string, OrigRate>;
  /** By date. */
  special: Record<string, OrigRate>;
};
/** The hourly rate to save for a field showing `shown` (its saved rate when unchanged). */
export const hourlyFor = (len: number, o: OrigRate | undefined, shown: number) => (o && o.shown === shown ? o.hourly : Math.round((shown * 60) / len));
/**
 * The session price a field really stands for: the share of the hourly rate that will be saved (its
 * saved rate when unchanged, else the rounded rate), so the preview matches what players are charged.
 * May have poisha.
 */
export const exactSession = (len: number, o: OrigRate | undefined, shown: number) => Math.round((hourlyFor(len, o, shown) * 100 * len) / 60) / 100; // the API rounds to whole poisha

let seq = 0;
export const uid = (p = 'x') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const AMENITIES = [
  'Floodlights',
  'Changing room',
  'Showers',
  'Washroom',
  'Parking',
  'Drinking water',
  'Prayer room',
  'Cafeteria',
  'Seating area',
  'First aid',
  'Wi-Fi',
  'CCTV',
  'Bibs (free)',
  'Ball rental (paid)',
  'Boot rental (paid)',
  'Locker (paid)',
];
export const FLOODLIGHTS = 'Floodlights';

export const emptyDraft = (): Draft => ({
  name: '',
  area: '',
  address: '',
  city: 'Dhaka',
  mapUrl: '',
  lat: null,
  lng: null,
  sports: ['football'],
  formats: ['5-a-side'],
  about: '',
  photos: [],
  mode: 'fixed',
  opens: '06:00',
  closes: '23:00',
  lengthPreset: '60',
  lengthCustom: '',
  breakMin: '0',
  sets: [],
  standard: '',
  bands: [],
  weekday: [],
  specialDates: {},
  amenities: [],
  rules: [],
  policy: '',
  published: false,
  perHour: null,
});

const str = (n: number | null | undefined) => (n == null ? '' : String(n));

/**
 * A loaded turf → the editor's draft. A turf priced per hour shows its rates per session of its
 * length (rate × length / 60) and keeps the hourly rates, so a save sends them back per hour.
 */
export function draftFromVenue(v: Venue): Draft {
  const len = v.schedule.sessionMinutes || 60;
  const perHour = v.pricing.per !== 'slot';
  const conv = (n: number) => (perHour ? Math.round((n * len) / 60) : n);
  const keep = (n: number): OrigRate => ({ shown: conv(n), hourly: n });
  const ph: PerHour = { len, weekday: {}, bands: {}, special: {} };
  const preset: LengthPreset = len === 60 ? '60' : len === 90 ? '90' : len === 120 ? '120' : 'custom';
  const mode = v.slots?.mode === 'custom' ? 'custom' : 'fixed';
  const slotDraft = (s: CustomSlotIn): SlotDraft => ({ id: uid('s'), start: s.start, end: s.end, price: str(s.price) });
  let sets: SetDraft[] = (v.sessionSets ?? []).map((x) => ({ id: x.id, name: x.name, live: x.live, days: [...x.days], slots: x.slots.map(slotDraft) }));
  if (mode === 'custom' && !sets.length && v.slots?.custom.length) sets = [{ id: uid('set'), name: 'Normal', live: true, days: [], slots: v.slots.custom.map(slotDraft) }];
  // Weekday prices: days that share a price become one row.
  const byPrice = new Map<number, Weekday[]>();
  for (const d of WEEKDAYS) {
    const p = v.pricing.byWeekday[d];
    if (p != null) {
      byPrice.set(conv(p), [...(byPrice.get(conv(p)) ?? []), d]);
      ph.weekday[d] = keep(p);
    }
  }
  ph.standard = keep(v.pricing.hourly);
  const bands = (v.priceBands ?? []).map((b) => {
    const id = uid('b');
    ph.bands[id] = keep(b.hourly);
    return { id, from: b.from, to: b.to, price: String(conv(b.hourly)), days: [...b.days] };
  });
  for (const [d, p] of Object.entries(v.pricing.specialDates ?? {})) ph.special[d] = keep(p);
  const amenities = [...v.amenities];
  if (v.floodlit && !amenities.includes(FLOODLIGHTS)) amenities.unshift(FLOODLIGHTS);
  return {
    name: v.name,
    area: v.area,
    address: v.address,
    city: v.city || 'Dhaka',
    mapUrl: v.mapUrl ?? '',
    lat: v.lat,
    lng: v.lng,
    sports: [...sportsOf(v)],
    formats: [...v.formats],
    about: v.about ?? '',
    photos: v.photos.map((url) => ({ id: url, url })),
    mode,
    opens: v.schedule.opens,
    closes: v.schedule.closes,
    lengthPreset: preset,
    lengthCustom: preset === 'custom' ? String(len) : '',
    breakMin: String(v.schedule.breakMinutes ?? 0),
    sets,
    standard: String(conv(v.pricing.hourly)),
    bands,
    weekday: [...byPrice.entries()].map(([price, days]) => ({ id: uid('w'), days, price: String(price) })),
    specialDates: Object.fromEntries(Object.entries(v.pricing.specialDates ?? {}).map(([d, p]) => [d, conv(p)])),
    amenities,
    rules: [...v.rules],
    policy: v.cancellationPolicy ?? '',
    published: v.status === 'published' || v.status === 'pending',
    perHour: perHour ? ph : null,
  };
}

export const sessionMinutes = (d: Draft) => (d.lengthPreset === 'custom' ? Number(d.lengthCustom) : Number(d.lengthPreset));

/** The fixed sessions as a first custom set, so the owner edits instead of retyping. */
export function setFromFixed(d: Draft): SetDraft {
  const r = rulesOf(d);
  const list = isTime(d.opens) && isTime(d.closes) ? sessionsFor({ ...r, mode: 'fixed' }, 0) : [];
  return {
    id: uid('set'),
    name: 'Normal',
    live: true,
    days: [],
    slots: (list.length ? list : [{ start: 18 * 60, end: 19 * 60 }]).map((s) => ({ id: uid('s'), start: fromMin(s.start), end: fromMin(s.end), price: '' })),
  };
}

/** The draft as engine rules (anything not valid yet is left out, so the preview never crashes). */
export function rulesOf(d: Draft): Rules {
  const open = isTime(d.opens) ? toMin(d.opens) : 360;
  let close = isTime(d.closes) ? toMin(d.closes) : open;
  if (close <= open) close += 1440;
  const len = sessionMinutes(d);
  const brk = Number(d.breakMin);
  // Per hour: an unchanged field previews at its exact saved rate (poisha included), not the rounded price.
  const ph = d.perHour;
  const exact = (shown: number, o?: OrigRate) => (ph ? exactSession(ph.len, o, shown) : shown);
  const sets: SetRow[] = d.sets.map((x) => ({
    id: x.id,
    name: x.name,
    live: x.live,
    days: x.days.map((w) => WEEKDAYS.indexOf(w)),
    slots: x.slots
      .filter((s) => isTime(s.start) && isTime(s.end))
      .map((s) => {
        const start = dayMin(s.start, open);
        let end = toMin(s.end);
        while (end <= start) end += 1440;
        return { start, end, price: priceProblem(s.price, false) || !s.price.trim() ? null : parseTaka(s.price) };
      }),
  }));
  const bands: Band[] = d.bands
    .filter((b) => isTime(b.from) && isTime(b.to) && !priceProblem(b.price))
    .map((b) => {
      const from = dayMin(b.from, open);
      let to = toMin(b.to);
      while (to <= from) to += 1440;
      return { from, to, price: exact(parseTaka(b.price)!, ph?.bands[b.id]), days: b.days.map((w) => WEEKDAYS.indexOf(w)) };
    });
  const weekday: Record<number, number> = {};
  for (const w of d.weekday) if (!priceProblem(w.price)) for (const day of w.days) weekday[WEEKDAYS.indexOf(day)] ??= exact(parseTaka(w.price)!, ph?.weekday[day]);
  return {
    openMin: open,
    closeMin: close,
    lengthMin: Number.isInteger(len) && len >= 15 ? len : 0,
    breakMin: Number.isInteger(brk) && brk >= 0 ? brk : 0,
    mode: d.mode,
    sets,
    bands,
    standard: d.standard.trim() && parseTaka(d.standard) != null ? exact(parseTaka(d.standard)!, ph?.standard) : 0,
    weekday,
    perHourLen: d.perHour?.len ?? null,
  };
}

// ── Form checks (mirror the API's) ──────────────────────────────────────────
export const isMapsLink = (s: string) => {
  const t = s.trim();
  if (!/^https:\/\//i.test(t)) return false;
  try {
    const h = new URL(t).hostname.toLowerCase();
    return h === 'maps.app.goo.gl' || h === 'goo.gl' || h === 'g.co' || /(^|\.)google\.[a-z.]+$/.test(h) || h.startsWith('maps.google.');
  } catch {
    return false;
  }
};

/** Field keys the editor can mark (and scroll to). */
export type FieldKey =
  | 'name'
  | 'area'
  | 'address'
  | 'city'
  | 'mapUrl'
  | 'sports'
  | 'formats'
  | 'about'
  | 'photos'
  | 'opens'
  | 'closes'
  | 'length'
  | 'break'
  | 'sets'
  | 'standard'
  | 'bands'
  | 'weekday'
  | 'amenities'
  | 'rules'
  | 'policy';
export type Section = 'basics' | 'photos' | 'sessions' | 'prices' | 'facilities' | 'policy' | 'listing';
export const SECTION_OF: Record<FieldKey, Section> = {
  name: 'basics',
  area: 'basics',
  address: 'basics',
  city: 'basics',
  mapUrl: 'basics',
  sports: 'basics',
  formats: 'basics',
  about: 'basics',
  photos: 'photos',
  opens: 'sessions',
  closes: 'sessions',
  length: 'sessions',
  break: 'sessions',
  sets: 'sessions',
  standard: 'prices',
  bands: 'prices',
  weekday: 'prices',
  amenities: 'facilities',
  rules: 'facilities',
  policy: 'policy',
};
/** Order on the page, for "scroll to the first problem". */
export const FIELD_ORDER = Object.keys(SECTION_OF) as FieldKey[];

/** API error field (e.g. "pricing.hourly", "priceBands.0.to", "mapUrl") → editor field. */
export function fieldFromApi(f: string | undefined): FieldKey | null {
  if (!f) return null;
  const head = f.split('.')[0]!;
  const map: Record<string, FieldKey> = {
    name: 'name',
    area: 'area',
    address: 'address',
    city: 'city',
    mapUrl: 'mapUrl',
    lat: 'mapUrl',
    lng: 'mapUrl',
    sports: 'sports',
    formats: 'formats',
    about: 'about',
    photos: 'photos',
    amenities: 'amenities',
    floodlit: 'amenities',
    rules: 'rules',
    cancellationPolicy: 'policy',
    slots: 'sets',
    sessionSets: 'sets',
    priceBands: 'bands',
  };
  if (head === 'schedule') {
    const sub = f.split('.')[1];
    return sub === 'opens' ? 'opens' : sub === 'closes' ? 'closes' : sub === 'breakMinutes' ? 'break' : 'length';
  }
  if (head === 'pricing') return f.split('.')[1] === 'byWeekday' ? 'weekday' : 'standard';
  return map[head] ?? null;
}

const span = (a: number, b: number) => `${fromMin(a)}–${fromMin(b)}`;
const cap = (w: Weekday) => DAY_SHORT[w];

/** Problems with the custom session sets (listed under the Sessions section). */
export function setProblems(d: Draft): string[] {
  const out: string[] = [];
  if (!d.sets.length) return ['Add a session set.'];
  if (d.sets.length > 8) out.push('You can have at most 8 session sets.');
  const open = isTime(d.opens) ? toMin(d.opens) : null;
  if (open == null) out.push('Set "Day starts at" to a time like 06:00.');
  const live = d.sets.filter((x) => x.live);
  if (!live.length) out.push('Turn on at least one set so players can book.');
  if (live.filter((x) => !x.days.length).length > 1) out.push('Only one live session set can run on all other days. Pick days for the others.');
  const seen = new Map<Weekday, string>();
  for (const x of live)
    for (const day of x.days) {
      const other = seen.get(day);
      if (other) out.push(`"${x.name || 'Unnamed'}" and "${other}" are both live on ${cap(day)}. Each day can have one live set.`);
      else seen.set(day, x.name || 'Unnamed');
    }
  for (const x of d.sets) {
    const label = x.name.trim() ? `"${x.name.trim()}"` : 'A set';
    if (!x.name.trim()) out.push('Give every session set a name.');
    if (!x.slots.length) {
      out.push(`${label}: Add at least one session.`);
      continue;
    }
    if (x.slots.length > 48) out.push(`${label}: At most 48 sessions.`);
    const bad = x.slots.filter((s) => !isTime(s.start) || !isTime(s.end));
    if (bad.length) out.push(`${label}: Use 24-hour times like "06:00" or "23:30".`);
    for (const s of x.slots) {
      const p = priceProblem(s.price, false);
      if (p) out.push(`${label} ${s.start}–${s.end}: ${p}`);
    }
    if (open == null || bad.length) continue;
    const list = x.slots
      .map((s) => {
        const start = dayMin(s.start, open);
        let end = toMin(s.end);
        while (end <= start) end += 1440;
        return { start, end, priced: !!s.price.trim() };
      })
      .sort((a, b) => a.start - b.start);
    for (const [i, s] of list.entries()) {
      if (s.end - s.start < 15 || s.end - s.start > 360) out.push(`${label}: Sessions must be 15 minutes to 6 hours (${span(s.start, s.end)}).`);
      if (s.end > 2880) out.push(`${label}: Sessions can run at most until the next day.`);
      const prev = list[i - 1];
      if (prev && s.start < prev.end) out.push(`${label}: ${span(prev.start, prev.end)} overlaps ${span(s.start, s.end)}.`);
    }
    if (list[0]!.start >= 1440) out.push(`${label}: The first session must start on the day itself (set "Day starts at" to it).`);
    if (!d.standard.trim() && list.some((s) => !s.priced)) out.push(`${label}: Some sessions have no price. Give them one or set a standard price.`);
  }
  return [...new Set(out)];
}

/** Problems with the time-of-day prices (each one is a session of its own per slot). */
export function bandProblems(d: Draft): string[] {
  const out: string[] = [];
  if (d.bands.length > 24) out.push('At most 24 time-of-day prices.');
  const open = isTime(d.opens) ? toMin(d.opens) : 0;
  const rows: { from: number; to: number; days: Weekday[] }[] = [];
  for (const b of d.bands) {
    if (!isTime(b.from) || !isTime(b.to)) {
      out.push('Time-of-day prices: use 24-hour times like "19:30".');
      continue;
    }
    const p = priceProblem(b.price);
    if (p) out.push(`Time-of-day price ${b.from}–${b.to}: ${p}`);
    const from = dayMin(b.from, open);
    let to = toMin(b.to);
    while (to <= from) to += 1440;
    // Per session, each time price is a session of its own (the API checks these only then).
    if (d.perHour) continue;
    if (to - from < 15 || to - from > 360) out.push(`Time-of-day price ${span(from, to)}: a session must be 15 minutes to 6 hours long.`);
    for (const y of rows) {
      const sameDay = !b.days.length || !y.days.length || b.days.some((x) => y.days.includes(x));
      if (sameDay && from < y.to && y.from < to) out.push(`Time-of-day prices ${span(y.from, y.to)} and ${span(from, to)} overlap on the same day. Change the times or the days.`);
    }
    rows.push({ from, to, days: b.days });
  }
  return [...new Set(out)];
}

export function weekdayProblems(d: Draft): string[] {
  const out: string[] = [];
  const seen = new Set<Weekday>();
  for (const w of d.weekday) {
    if (!w.days.length) out.push('Pick the days for each weekday price.');
    const p = priceProblem(w.price);
    if (p) out.push(`Weekday price: ${p}`);
    for (const day of w.days) {
      if (seen.has(day)) out.push(`${cap(day)} has two weekday prices. Keep one.`);
      seen.add(day);
    }
  }
  return [...new Set(out)];
}

export type Problems = Partial<Record<FieldKey, string>>;

/** Every check the API makes, as messages per field. `isNew` turfs need a Google Maps link. */
export function checkDraft(d: Draft, isNew: boolean): Problems {
  const p: Problems = {};
  if (d.name.trim().length < 3) p.name = 'At least 3 letters.';
  else if (d.name.trim().length > 80) p.name = 'At most 80 letters.';
  if (d.area.trim().length < 2) p.area = 'Enter the area, like Mohammadpur.';
  if (d.address.trim().length < 5) p.address = 'Enter the street address.';
  if (d.city.trim().length < 2) p.city = 'Enter the city.';
  if (d.mapUrl.trim() && !isMapsLink(d.mapUrl)) p.mapUrl = 'Use a Google Maps link (Share → Copy link in Google Maps).';
  else if (isNew && !d.mapUrl.trim()) p.mapUrl = 'Paste the turf’s Google Maps link so players can find it.';
  if (!d.sports.length) p.sports = 'Pick at least one sport.';
  if (!d.formats.length) p.formats = 'Pick at least one pitch size.';
  if (d.about.trim().length > MAX_ABOUT) p.about = `At most ${MAX_ABOUT} characters.`;
  if (d.photos.some((x) => x.busy)) p.photos = 'Wait for the photos to finish uploading.';
  else if (d.photos.some((x) => x.failed || !x.url)) p.photos = 'A photo didn’t upload. Try it again or remove it.';
  else if (d.photos.length > MAX_PHOTOS) p.photos = `Up to ${MAX_PHOTOS} photos.`;

  // Sessions
  if (d.mode === 'fixed') {
    if (!isTime(d.opens)) p.opens = 'Use 24-hour time like "06:00".';
    if (!isTime(d.closes)) p.closes = 'Use 24-hour time like "23:00".';
    const len = sessionMinutes(d);
    const brk = Number(d.breakMin);
    if (!Number.isInteger(len) || len < 30 || len > 240) p.length = 'A session is 30 to 240 minutes.';
    if (!/^\d+$/.test(d.breakMin.trim()) || brk > 60) p.break = 'A break is 0 to 60 minutes.';
    if (!p.opens && !p.closes && !p.length) {
      const open = toMin(d.opens);
      let close = toMin(d.closes);
      if (close <= open) close += 1440;
      if (close - open < len) p.closes = 'Opening hours are shorter than one session.';
    }
    // Saved sets are checked by the API too; they're only sent when they're valid (see toInput).
  } else {
    if (!isTime(d.opens)) p.opens = 'Use 24-hour time like "06:00".';
    const sp = setProblems(d);
    if (sp.length) p.sets = sp[0];
  }

  // Prices
  const sp = priceProblem(d.standard);
  if (sp) p.standard = sp;
  const bp = bandProblems(d);
  if (bp.length) p.bands = bp[0];
  const wp = weekdayProblems(d);
  if (wp.length) p.weekday = wp[0];

  // Facilities and rules
  if (d.amenities.length > 20) p.amenities = 'At most 20 facilities.';
  else if (d.amenities.some((a) => a.trim().length < 2 || a.trim().length > 40)) p.amenities = 'Each facility is 2 to 40 letters.';
  if (d.rules.length > MAX_RULES) p.rules = `At most ${MAX_RULES} rules.`;
  else if (d.rules.some((r) => r.trim().length < 2 || r.trim().length > 120)) p.rules = 'Each rule is 2 to 120 letters. Remove empty ones.';
  if (d.policy.trim().length > MAX_POLICY) p.policy = `At most ${MAX_POLICY} characters.`;
  return p;
}

/** Fallback point (central Dhaka) while the API reads the coordinates from the link. */
const DHAKA = { lat: 23.8103, lng: 90.4125 };

/** The draft as the body the API saves: per session, or per hour again for a turf priced per hour. */
export function toInput(d: Draft): VenueInput {
  const ph = d.perHour;
  // A per-session price → its hourly rate (each unchanged field exactly as saved).
  const rate = (n: number, o?: OrigRate) => (ph ? hourlyFor(ph.len, o, n) : n);
  const slotOut = (s: SlotDraft): CustomSlotIn => ({ start: s.start, end: s.end, price: s.price.trim() ? parseTaka(s.price) : null });
  const sets: SessionSet[] = d.sets.map((x) => ({ id: x.id, name: x.name.trim(), live: x.live, days: x.days, slots: x.slots.map(slotOut) }));
  const custom = d.mode === 'custom';
  const liveSet = sets.find((x) => x.live && !x.days.length) ?? sets.find((x) => x.live) ?? sets[0];
  const len = sessionMinutes(d);
  const byWeekday: Partial<Record<Weekday, number>> = {};
  for (const w of d.weekday) for (const day of w.days) byWeekday[day] ??= rate(parseTaka(w.price)!, ph?.weekday[day]);
  const bands: PriceBand[] = d.bands.map((b) => ({ from: b.from, to: b.to, hourly: rate(parseTaka(b.price)!, ph?.bands[b.id]), days: b.days }));
  const amenities = [...new Set(d.amenities.map((a) => a.trim()).filter(Boolean))];
  // Sets are validated on every save; in fixed mode send them only when they pass (left out = unchanged).
  const sendSets = custom || (sets.length > 0 && setProblems(d).length === 0);
  const body: Omit<VenueInput, 'sessionSets'> & { sessionSets?: SessionSet[] } = {
    name: d.name.trim(),
    area: d.area.trim(),
    city: d.city.trim() || 'Dhaka',
    address: d.address.trim(),
    lat: d.lat ?? DHAKA.lat,
    lng: d.lng ?? DHAKA.lng,
    mapUrl: d.mapUrl.trim(),
    sports: d.sports,
    formats: d.formats,
    floodlit: amenities.includes(FLOODLIGHTS),
    amenities,
    rules: d.rules.map((r) => r.trim()).filter(Boolean),
    about: d.about.trim(),
    cancellationPolicy: d.policy.trim() || undefined,
    // Custom mode: the API takes opening hours from the sessions. "Day starts at" is `opens`;
    // closes = opens keeps its "hours ≥ one session" check out of the way (24 hours).
    schedule: custom
      ? { opens: d.opens, closes: d.opens, sessionMinutes: Math.min(240, Math.max(30, Number.isInteger(len) ? len : 60)), breakMinutes: 0 }
      : { opens: d.opens, closes: d.closes, sessionMinutes: len, breakMinutes: Number(d.breakMin) || 0 },
    pricing: {
      hourly: rate(parseTaka(d.standard)!, ph?.standard),
      per: ph ? 'hour' : 'slot',
      byWeekday,
      specialDates: Object.fromEntries(Object.entries(d.specialDates).map(([day, p]) => [day, rate(p, ph?.special[day])])),
    },
    photos: d.photos.map((x) => x.url).filter((u): u is string => !!u),
    status: d.published ? 'published' : 'draft',
    slots: { mode: d.mode, custom: custom ? (liveSet?.slots ?? []) : [] },
    priceBands: bands,
    ...(sendSets ? { sessionSets: sets } : {}),
  };
  // The API reads a missing `sessionSets` as "unchanged" (owner.ts venueInput: optional).
  return body as VenueInput;
}

/** What counts for "unsaved changes" (photos by their URLs; an upload in progress counts). */
export function snapshot(d: Draft) {
  return JSON.stringify({
    ...d,
    photos: d.photos.map((x) => x.url ?? x.id),
    sets: d.sets.map((x) => ({ ...x, slots: x.slots.map(({ start, end, price }) => ({ start, end, price })) })),
    bands: d.bands.map(({ from, to, price, days }) => ({ from, to, price, days })),
    weekday: d.weekday.map(({ days, price }) => ({ days, price })),
  });
}

// ── Turf list helpers ─────────────────────────────────────────────────────
/** Lowest standard / time-of-day price per slot (per-hour turfs converted). */
export function fromPrice(v: Venue) {
  const len = v.schedule.sessionMinutes || 60;
  const conv = (n: number) => (v.pricing.per === 'slot' ? n : Math.round((n * len) / 60));
  return Math.min(conv(v.pricing.hourly), ...(v.priceBands ?? []).map((b) => conv(b.hourly)));
}
/** "1 hour sessions" or "N custom sessions". */
export function sessionsLabel(v: Venue) {
  if (v.slots?.mode === 'custom') {
    const live = (v.sessionSets ?? []).find((x) => x.live && !x.days.length) ?? (v.sessionSets ?? []).find((x) => x.live);
    const n = live?.slots.length ?? v.slots.custom.length;
    return `${n} custom session${n === 1 ? '' : 's'}`;
  }
  return `${lengthLabel(v.schedule.sessionMinutes)} sessions`;
}
