import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import * as api from './client';
import type { BlockKind, BookingFilter, EarningsRange, TeamInput, TournamentInput, VenueInput } from './types';

/**
 * Query keys. Everything under 'live' refetches when realtime says a booking, closure or pause
 * changed on one of the owner's turfs (see realtime.ts).
 */
export const qk = {
  config: ['config'] as const,
  venues: ['venues'] as const,
  day: (venueId: string, day: string) => ['live', 'day', venueId, day] as const,
  bookings: (f: BookingFilter) => ['live', 'bookings', f] as const,
  search: (q: string, venueId?: string) => ['live', 'bookings', 'search', q, venueId ?? 'all'] as const,
  booking: (id: string) => ['live', 'booking', id] as const,
  ticket: (id: string) => ['live', 'ticket', id] as const,
  stats: (venueId: string | undefined, from: string, to: string) => ['live', 'stats', venueId ?? 'all', from, to] as const,
  earnings: (range: EarningsRange, venueId?: string) => ['live', 'earnings', range, venueId ?? 'all'] as const,
  entries: (status: 'pending' | 'paid' | undefined, payoutId?: string) => ['live', 'earnings', 'entries', status ?? 'any', payoutId ?? ''] as const,
  payouts: ['live', 'earnings', 'payouts'] as const,
  blocks: (venueId: string, from: string, to: string) => ['live', 'blocks', venueId, from, to] as const,
  inbox: ['live', 'inbox'] as const,
  reviews: (venueId?: string) => ['reviews', venueId ?? 'all'] as const,
  tournaments: (venueId?: string) => ['tournaments', venueId ?? 'all'] as const,
  venue: (id: string) => ['venues', id] as const,
  tournament: (id: string) => ['tournaments', 'one', id] as const,
  calendar: (month: string, venueId?: string) => ['live', 'calendar', month, venueId ?? 'all'] as const,
  settings: ['me', 'settings'] as const,
  devices: ['me', 'devices'] as const,
};

export const useConfig = () => useQuery({ queryKey: qk.config, queryFn: ({ signal }) => api.getConfig(signal), staleTime: 5 * 60_000 });
export const useVenues = () => useQuery({ queryKey: qk.venues, queryFn: ({ signal }) => api.venues(signal), staleTime: 60_000 });
// Under 'venues', so deleting a draft refreshes it too. Older servers don't have it: no retries.
export const useArchivedVenues = () => useQuery({ queryKey: [...qk.venues, 'archived'], queryFn: ({ signal }) => api.archivedVenues(signal), staleTime: 60_000, retry: false });

export const useDaySheet = (venueId: string | undefined, day: string) =>
  useQuery({ queryKey: qk.day(venueId ?? '', day), queryFn: ({ signal }) => api.daySheet(venueId!, day, signal), enabled: !!venueId, staleTime: 0 });

export const useBookings = (f: BookingFilter, enabled = true) =>
  useQuery({ queryKey: qk.bookings(f), queryFn: ({ signal }) => api.bookings(f, signal), staleTime: 15_000, placeholderData: keepPreviousData, enabled });

export const useBooking = (id: string | undefined) =>
  useQuery({ queryKey: qk.booking(id ?? ''), queryFn: ({ signal }) => api.booking(id!, signal), enabled: !!id, staleTime: 15_000 });

export const useTicket = (id: string | undefined, enabled: boolean) =>
  useQuery({ queryKey: qk.ticket(id ?? ''), queryFn: ({ signal }) => api.ticket(id!, signal), enabled: !!id && enabled, staleTime: 60_000 });

export const useStats = (venueId: string | undefined, from: string, to: string) =>
  useQuery({ queryKey: qk.stats(venueId, from, to), queryFn: ({ signal }) => api.stats({ venueId, from, to }, signal), staleTime: 30_000 });

export const useEarnings = (range: EarningsRange, venueId?: string) =>
  useQuery({ queryKey: qk.earnings(range, venueId), queryFn: ({ signal }) => api.earnings(range, venueId, signal), staleTime: 30_000 });

export const useEntries = (status: 'pending' | 'paid' | undefined, payoutId?: string, enabled = true) =>
  useQuery({ queryKey: qk.entries(status, payoutId), queryFn: ({ signal }) => api.earningEntries({ status, payoutId }, signal), enabled });

export const usePayouts = (enabled = true) => useQuery({ queryKey: qk.payouts, queryFn: ({ signal }) => api.payouts(undefined, signal), enabled });

export const useBlocks = (venueId: string | undefined, from: string, to: string) =>
  useQuery({ queryKey: qk.blocks(venueId ?? '', from, to), queryFn: ({ signal }) => api.blocks(venueId!, from, to, signal), enabled: !!venueId });

/** Inbox: live, and polled every 45 s too (reviews and team entries don't fire realtime). */
export const useInbox = () =>
  useQuery({
    queryKey: qk.inbox,
    queryFn: ({ signal }) => api.inbox(signal),
    staleTime: 15_000,
    refetchInterval: (q) => (q.state.status === 'error' ? false : 45_000),
  });

export const useReviews = (venueId?: string) => useQuery({ queryKey: qk.reviews(venueId), queryFn: ({ signal }) => api.reviews(venueId, undefined, signal), staleTime: 60_000 });
export const useTournaments = (venueId?: string) =>
  useQuery({ queryKey: qk.tournaments(venueId), queryFn: ({ signal }) => api.tournaments(venueId, signal), staleTime: 30_000 });
export const useVenueDetail = (id: string | undefined) =>
  useQuery({ queryKey: qk.venue(id ?? ''), queryFn: ({ signal }) => api.venue(id!, signal), enabled: !!id, staleTime: 60_000 });
export const useTournament = (id: string | undefined) =>
  useQuery({ queryKey: qk.tournament(id ?? ''), queryFn: ({ signal }) => api.tournament(id!, signal), enabled: !!id, staleTime: 30_000 });
export const useCalendar = (month: string, venueId?: string) =>
  useQuery({ queryKey: qk.calendar(month, venueId), queryFn: ({ signal }) => api.calendar(month, venueId, signal), staleTime: 60_000 });
export const useSettings = () => useQuery({ queryKey: qk.settings, queryFn: ({ signal }) => api.getSettings(signal) });
export const useDevices = () => useQuery({ queryKey: qk.devices, queryFn: ({ signal }) => api.getDevices(signal) });

// ── Mutations: each refreshes what it changes ───────────────────────────────
function useLiveMutation<A, R>(fn: (a: A) => Promise<R>, extra: readonly (readonly unknown[])[] = []) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['live'] });
      extra.forEach((k) => void qc.invalidateQueries({ queryKey: k }));
    },
  });
}

export const useCheckIn = () => useLiveMutation((id: string) => api.checkIn(id));
export const useCancelBooking = () => useLiveMutation((a: { id: string; reason: string }) => api.cancelBooking(a.id, a.reason));
export const useCreateWalkin = () => useLiveMutation((a: { body: Parameters<typeof api.createWalkin>[0]; key: string }) => api.createWalkin(a.body, a.key));
export const useAddBlock = () =>
  useLiveMutation((b: { venueId: string; from: string; to?: string; start?: string; end?: string; kind: BlockKind; reason?: string }) => api.addBlock(b));
export const useRemoveBlock = () => useLiveMutation((id: string) => api.removeBlock(id));
export const useBookingPause = () => useLiveMutation((a: { id: string; paused: boolean; notice?: string }) => api.setBookingPause(a.id, a.paused, a.notice), [qk.venues]);
export const useResendTicket = () => useMutation({ mutationFn: (id: string) => api.resendTicket(id) });
export const useMarkSeen = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: api.markSeen, onSuccess: () => qc.invalidateQueries({ queryKey: qk.inbox }) });
};

// Turfs: a save changes sessions and prices, so everything live refetches too.
export const useSaveVenue = () => useLiveMutation((a: { id?: string; body: VenueInput }) => (a.id ? api.saveVenue(a.id, a.body) : api.createFullVenue(a.body)), [qk.venues]);
export const useRemoveVenue = () => useLiveMutation((id: string) => api.removeVenue(id), [qk.venues]);
export const useEditWalkin = () => useLiveMutation((a: { id: string; body: Parameters<typeof api.editWalkin>[1] }) => api.editWalkin(a.id, a.body));
// Tournaments: their closures change sessions, so live refetches too.
export const useSaveTournament = () =>
  useLiveMutation((a: { id?: string; body: TournamentInput }) => (a.id ? api.saveTournament(a.id, a.body) : api.createTournament(a.body)), [['tournaments']]);
export const useDeleteTournament = () => useLiveMutation((id: string) => api.deleteTournament(id), [['tournaments']]);
export const useSaveTeam = () =>
  useLiveMutation((a: { id: string; teamId?: string; body: TeamInput }) => (a.teamId ? api.saveTeam(a.id, a.teamId, a.body) : api.addTeam(a.id, a.body)), [['tournaments']]);
export const useDeleteTeam = () => useLiveMutation((a: { id: string; teamId: string }) => api.deleteTeam(a.id, a.teamId), [['tournaments']]);
