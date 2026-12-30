/**
 * What to show when a list would otherwise be empty or very short, and where a player has played.
 *
 * Suggestions are never random. In order: how far the turf is (in 5 km steps), whether it can still
 * be booked today, how well it is rated, then exact distance. Without a chosen location, distance
 * means nothing, so the order is popularity. Turfs the owner has paused are never suggested.
 */
import { q } from '../db';
import { addDays, dhakaToday } from '../lib/time';
import { allVenueRows, freeTimes, haversineKm, venueSports, type SlotOut, type VenueRow } from './venues';

/**
 * Rating weighed by how many people gave it (one 5-star review doesn't beat fifty at 4.8), and a turf
 * with photos ahead of one without.
 */
export const popularity = (v: Pick<VenueRow, 'rating' | 'review_count' | 'photos'>) => {
  const n = Number(v.review_count) || 0;
  return (Number(v.rating) * n + 4 * 5) / (n + 5) + Math.log10(1 + n) * 0.2 + (v.photos?.length ? 0.5 : 0);
};
export const byPopularity = (a: VenueRow, b: VenueRow) => popularity(b) - popularity(a) || a.id.localeCompare(b.id);

type Filters = { sport: string; format: string; floodlit: boolean };
export type SuggestFrom = { lat: number; lng: number } | null;
/** more = the same thing they asked for, further away; other = nearby turfs for other sports or sizes. */
export type SuggestGroup = { kind: 'more' | 'other'; venues: VenueRow[] };

const POOL = 24; // how many of each kind are considered (and checked for free times)
const SHOW = 6;
const ENOUGH = 3; // fewer than this of the same kind: other sports are added below
const BAND_KM = 5;

/** The turfs worth considering, before anyone checks what is free today. */
export function suggestCandidates(all: VenueRow[], shown: Set<string>, from: SuggestFrom, f: Filters) {
  const dist = (v: VenueRow) => (from ? haversineKm(from.lat, from.lng, v.lat, v.lng) : 0);
  const pool = all.filter((v) => !shown.has(v.id) && !v.booking_paused).sort((a, b) => dist(a) - dist(b) || byPopularity(a, b));
  const fits = (v: VenueRow) =>
    (f.sport === 'any' || (venueSports(v) as string[]).includes(f.sport)) &&
    (f.format === 'any' || (v.formats as string[]).includes(f.format)) &&
    (!f.floodlit || v.floodlit);
  return { more: pool.filter(fits).slice(0, POOL), other: pool.filter((v) => !fits(v)).slice(0, POOL) };
}

export function rankSuggestions(c: { more: VenueRow[]; other: VenueRow[] }, from: SuggestFrom, freeToday: Map<string, boolean>): SuggestGroup[] {
  const dist = (v: VenueRow) => (from ? haversineKm(from.lat, from.lng, v.lat, v.lng) : 0);
  const rank = (list: VenueRow[]) =>
    [...list].sort(
      (a, b) =>
        Math.floor(dist(a) / BAND_KM) - Math.floor(dist(b) / BAND_KM) ||
        Number(freeToday.get(b.id) ?? false) - Number(freeToday.get(a.id) ?? false) ||
        popularity(b) - popularity(a) ||
        dist(a) - dist(b) ||
        a.id.localeCompare(b.id),
    );
  const more = rank(c.more).slice(0, SHOW);
  const other = more.length < ENOUGH ? rank(c.other).slice(0, SHOW - more.length) : [];
  return [
    ...(more.length ? [{ kind: 'more' as const, venues: more }] : []),
    ...(other.length ? [{ kind: 'other' as const, venues: other }] : []),
  ];
}

// ── Play there again ─────────────────────────────────────────────────────────────────────
const AGAIN_TURFS = 4;
const AGAIN_TIMES = 2;
const AGAIN_DAYS = 7;
const NEAR_USUAL_MIN = 120;

/** Of a day's free times, the one closest to when they usually play (within 2 hours), if any. */
export function closestTo(usual: number, slots: SlotOut[]) {
  return slots
    .filter((s) => Math.abs(s.start - usual) <= NEAR_USUAL_MIN)
    .sort((a, b) => Math.abs(a.start - usual) - Math.abs(b.start - usual) || a.start - b.start)[0];
}

/**
 * The turfs this player has played at, latest first, each with the next free times near the hour
 * they last played (one a day, over the coming week); if none is close, simply the next free ones.
 * Only games that have ended count, not cancelled ones or ones they didn't show up for.
 */
export async function playAgain(userId: string) {
  const played = await q<{ venue_id: string; day: string; start_min: number }>(
    `select venue_id, day::text, start_min from (
       select distinct on (venue_id) venue_id, day, start_min
         from bookings
        where user_id = $1 and status in ('confirmed','checked_in','completed') and no_show_at is null and upper(during) < now()
        order by venue_id, day desc, start_min
     ) t order by day desc, start_min desc limit 20`,
    [userId],
  );
  if (!played.length) return [];
  const live = new Map((await allVenueRows()).map((v) => [v.id, v]));
  const turfs = played.flatMap((p) => {
    const v = live.get(p.venue_id);
    return v && !v.booking_paused ? [{ v, day: p.day, usual: p.start_min }] : [];
  }).slice(0, AGAIN_TURFS);

  type Time = SlotOut & { day: string };
  const near = new Map<string, Time[]>(turfs.map((t) => [t.v.id, []]));
  const any = new Map<string, Time[]>(turfs.map((t) => [t.v.id, []]));
  const today = dhakaToday();
  for (let i = 0; i < AGAIN_DAYS; i++) {
    const open = turfs.filter((t) => near.get(t.v.id)!.length < AGAIN_TIMES);
    if (!open.length) break;
    const day = addDays(today, i);
    const free = await freeTimes(open.map((t) => t.v), day);
    for (const t of open) {
      const slots = free.get(t.v.id) ?? [];
      const best = closestTo(t.usual, slots);
      if (best) near.get(t.v.id)!.push({ ...best, day });
      const list = any.get(t.v.id)!;
      if (list.length < AGAIN_TIMES) list.push(...slots.slice(0, AGAIN_TIMES - list.length).map((s) => ({ ...s, day })));
    }
  }
  return turfs.map((t) => {
    const times = near.get(t.v.id)!;
    return { v: t.v, lastPlayed: { day: t.day, start: t.usual }, times: times.length ? times : any.get(t.v.id)! };
  });
}
