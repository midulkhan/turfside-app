import type { Href } from 'expo-router';

import type { Tournament, TournamentStatus } from '@/api/types';
import { shortDay, timeRange } from '@/lib/format';

type Tone = 'neutral' | 'lime' | 'success' | 'warning' | 'danger' | 'info' | 'orange';

/** Status labels and badge tones, the same words as the owner website. */
export const STATUS: Record<TournamentStatus, { label: string; tone: Tone; hint: string }> = {
  draft: { label: 'Draft', tone: 'neutral', hint: 'Only you can see it.' },
  published: { label: 'Open for entries', tone: 'lime', hint: 'Listed for players; the turf is closed during its hours.' },
  closed: { label: 'Entries closed', tone: 'info', hint: 'Still listed and the turf stays closed during its hours.' },
  completed: { label: 'Finished', tone: 'neutral', hint: 'Kept in your history.' },
  cancelled: { label: 'Cancelled', tone: 'danger', hint: 'The turf opens again for bookings.' },
};
export const STATUS_ORDER: TournamentStatus[] = ['draft', 'published', 'closed', 'completed', 'cancelled'];

export const DEFAULT_TERMS =
  '1. Each team must arrive 30 minutes before its first match.\n2. Squad lists are final once the tournament starts.\n3. Entry fees are non-refundable after registration closes.\n4. Turf boots or flat trainers only. No metal studs.\n5. The organiser’s decision on disputes is final.';

/** Routes added by this feature (typed routes regenerate on the next `expo start`). */
export const tournamentHref = (id: string) => `/tournament/${encodeURIComponent(id)}` as Href;
export const editTournamentHref = (id?: string) => (id ? `/tournament/edit?id=${encodeURIComponent(id)}` : '/tournament/edit') as Href;

export const isDay = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
export const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** "Sat 12 Dec – Sun 13 Dec" or one day. */
export const dayRange = (t: Pick<Tournament, 'startsOn' | 'endsOn'>) =>
  t.endsOn !== t.startsOn ? `${shortDay(t.startsOn)} – ${shortDay(t.endsOn)}` : shortDay(t.startsOn);
/** "3:00–10:00 PM" */
export const hours = (t: Pick<Tournament, 'startTime' | 'endTime'>) =>
  isTime(t.startTime) && isTime(t.endTime) ? timeRange(minutesOf(t.startTime), minutesOf(t.endTime)) : `${t.startTime}–${t.endTime}`;

export const sportLabel = (s: Tournament['sport']) => (s === 'cricket' ? 'Cricket' : 'Football');
