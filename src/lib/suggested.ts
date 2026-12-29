import type { Sport, SuggestedGroup } from '@/features/api/types';
import { SPORT_LABEL } from '@/lib/sports';

type Why = { sport: Sport | 'any'; km?: number; area: string | null; empty: boolean };

/**
 * The words above suggested turfs. When the list itself is empty, say so plainly and what these are
 * instead; after a short list they are simply more to choose from.
 */
export function suggestedCopy(kind: SuggestedGroup['kind'], { sport, km, area, empty }: Why): { title: string; body: string } {
  const what = sport === 'any' ? 'turfs' : `${SPORT_LABEL[sport].toLowerCase()} turfs`;
  if (kind === 'other')
    return sport === 'any'
      ? { title: 'More turfs to try', body: 'Different pitch sizes, still easy to reach.' }
      : { title: 'Try another sport?', body: empty ? `No ${what} here yet, but these are open to play.` : 'Other turfs close to you.' };
  if (!empty) return { title: 'You may also like', body: area ? `A little further from ${area}.` : 'Popular with other players.' };
  return {
    title: 'You may also like',
    body: km && area ? `No ${what} within ${km} km of ${area} yet. These are the closest.` : `These ${what} are popular with players.`,
  };
}
