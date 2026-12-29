import { router } from 'expo-router';

import { openGames } from '@/features/games/open-games';

/** What a notification carries (in-app list item `data`, or a push's `data`). */
export type NotificationData = { type?: string; matchId?: string; challengeId?: string; kind?: string; venueId?: string; day?: string };

/**
 * Where a notification leads (same for a tap in the list and a tap on a push):
 *  - a freed slot you waited for → that turf on that day;
 *  - a booked game (`matchId`, which wins over `challengeId`): requests to you → managing it, anything
 *    else → the game (it sends its host on to managing);
 *  - a request without a booking (`challengeId`) → that request;
 *  - other game news without ids (older ones) → My games;
 *  - anything else → the notifications list.
 */
export function notificationTarget(d: NotificationData | undefined): (() => void) | null {
  const venueId = d?.kind === 'waitlist' ? d.venueId : undefined;
  if (venueId) {
    const day = d?.day;
    return () => router.push({ pathname: '/venue/[id]', params: day ? { id: venueId, day } : { id: venueId } });
  }
  const matchId = d?.matchId;
  if (matchId) {
    const host = d.type === 'match_request' || d.type === 'match_member_paid';
    return () => router.push({ pathname: host ? '/match/[id]' : '/game/[id]', params: { id: matchId } });
  }
  const challengeId = d?.challengeId;
  if (challengeId) return () => router.push({ pathname: '/challenge/[id]', params: { id: challengeId } });
  if (d?.kind === 'match' || /^(match|challenge)_/.test(d?.type ?? '')) return () => openGames('mine');
  return null;
}
