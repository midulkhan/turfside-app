import type { PitchFormat, Sport } from '@/features/api/types';

export const SPORT_LABEL: Record<Sport, string> = { football: 'Football', cricket: 'Cricket', badminton: 'Badminton' };
export const SPORT_EMOJI: Record<Sport, string> = { football: '⚽', cricket: '🏏', badminton: '🏸' };

type HasSports = { sports?: Sport[]; formats: PitchFormat[] };

/** The turf's sports in the owner's order. Older servers don't send them: football only. */
export const sportsOf = (v: { sports?: Sport[] }): Sport[] => (v.sports?.length ? v.sports : ['football']);

/** Pitch sizes only describe football: none for a turf without it. */
export const footballFormats = (v: HasSports): PitchFormat[] => (sportsOf(v).includes('football') ? v.formats : []);

/** Turf cards: "Football 5-a-side · Cricket" (the first pitch size only). */
export function sportsLine(v: HasSports): string {
  const first = footballFormats(v)[0];
  return sportsOf(v)
    .map((s) => (s === 'football' && first ? `${SPORT_LABEL[s]} ${first}` : SPORT_LABEL[s]))
    .join(' · ');
}

/** Tickets and checkout: the pitch size ("5-a-side"), or the sports at a turf without football. */
export const playsLabel = (v: HasSports): string => footballFormats(v)[0] ?? sportsOf(v).map((s) => SPORT_LABEL[s]).join(' · ');

/** Turf page kicker: "FOOTBALL · 5-A-SIDE / 7-A-SIDE · CRICKET". */
export function sportsKicker(v: HasSports): string {
  const sizes = footballFormats(v);
  return sportsOf(v)
    .map((s) => (s === 'football' && sizes.length ? `${SPORT_LABEL[s]} · ${sizes.join(' / ')}` : SPORT_LABEL[s]))
    .join(' · ')
    .toUpperCase();
}
