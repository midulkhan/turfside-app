import { useEffect, useRef } from 'react';

import { Alert } from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';
import { useLinkChallenge } from '@/features/api/queries';
import type { Booking } from '@/features/api/types';
import { clearPendingLink, fitsRequest, readPendingLink } from '@/lib/games';
import { haptic } from '@/lib/haptics';

/**
 * Right after paying for a session booked from an accepted request ("Book your time"), link the booking
 * to the request: it becomes the game, and `open` takes the host there. Only a booking at that turf, on
 * that day, that starts inside the range; once.
 */
export function useChallengeAutoLink(b: Booking | undefined, open: (matchId: string) => void) {
  const tried = useRef<string | null>(null);
  const go = useRef(open);
  useEffect(() => {
    go.current = open;
  }, [open]);
  const { mutateAsync: link } = useLinkChallenge();

  const id = b?.id;
  const ready = b?.status === 'confirmed' && !b.matchId;
  const venueId = b?.venue.id;
  const day = b?.day;
  const start = b?.start;
  useEffect(() => {
    if (!id || !ready || !venueId || !day || start === undefined || tried.current === id) return;
    tried.current = id;
    void (async () => {
      const l = await readPendingLink();
      if (!l || !fitsRequest(l, { venueId, day, start })) return;
      await clearPendingLink();
      try {
        const r = await link({ id: l.id, bookingId: id });
        haptic.success();
        toast('Game on. Your booking is linked.');
        go.current(r.matchId);
      } catch (e) {
        Alert.alert(
          'Your booking is confirmed',
          `It couldn’t be linked to your request${e instanceof Error ? `: ${e.message}` : '.'} Open the request in My games and tap “Use this booking”.`,
        );
      }
    })();
  }, [id, ready, venueId, day, start, link]);
}
