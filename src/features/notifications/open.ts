import { router } from 'expo-router';

/** What a notification carries (in-app list item `data`, or a push's `data`). */
export type NotificationData = { type?: string; matchId?: string; kind?: string; venueId?: string; day?: string };

/**
 * Where a notification leads (same for a tap in the list and a tap on a push):
 * a freed slot you waited for → that turf on that day; accepted → the game (no payment in the
 * app: the host accepting confirms you); a request → manage; other squad news → find a squad;
 * anything else → the notifications list.
 */
export function notificationTarget(d: NotificationData | undefined): (() => void) | null {
  const venueId = d?.kind === 'waitlist' ? d.venueId : undefined;
  if (venueId) {
    const day = d?.day;
    return () => router.push({ pathname: '/venue/[id]', params: day ? { id: venueId, day } : { id: venueId } });
  }
  const id = d?.matchId;
  if (!id) return null;
  switch (d?.type) {
    case 'match_accepted':
    case 'match_more_declined':
      return () => router.push({ pathname: '/game/[id]', params: { id } });
    case 'match_request':
    case 'match_member_paid':
      return () => router.push({ pathname: '/match/[id]', params: { id } });
    default:
      return () => router.push('/join');
  }
}
