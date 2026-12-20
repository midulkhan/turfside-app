import { keepPreviousData, useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';

import * as api from './client';
import type {
  BlockKind,
  BookingFilter,
  CustomerFilter,
  CustomerTag,
  EarningsRange,
  PartnerRole,
  PayoutAccountInput,
  OfferInput,
  PromoInput,
  TeamInput,
  TournamentInput,
  VenueInput,
} from './types';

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
  entries: (status: 'pending' | 'paid' | undefined, payoutId?: string) =>
    ['live', 'earnings', 'entries', status ?? 'any', payoutId ?? ''] as const,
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
  role: ['me', 'role'] as const,
  staff: ['me', 'staff'] as const,
  payoutAccount: ['me', 'payout-account'] as const,
  payoutHistory: ['me', 'payout-account', 'history'] as const,
  promos: ['live', 'promos'] as const,
  offers: ['live', 'offers'] as const,
  summary: (venueId: string | undefined, from: string, to: string) => ['live', 'summary', venueId ?? 'all', from, to] as const,
  walkinSettings: ['me', 'walkin-settings'] as const,
  addons: (venueId: string) => ['live', 'addons', venueId] as const,
  customers: (f: object) => ['live', 'customers', f] as const,
  customer: (key: string) => ['live', 'customer', key] as const,
};

export const useConfig = () => useQuery({ queryKey: qk.config, queryFn: ({ signal }) => api.getConfig(signal), staleTime: 5 * 60_000 });
export const useVenues = () => useQuery({ queryKey: qk.venues, queryFn: ({ signal }) => api.venues(signal), staleTime: 60_000 });
// Under 'venues', so deleting a draft refreshes it too. Older servers don't have it: no retries.
export const useArchivedVenues = () =>
  useQuery({ queryKey: [...qk.venues, 'archived'], queryFn: ({ signal }) => api.archivedVenues(signal), staleTime: 60_000, retry: false });

/**
 * A day's sessions and bookings. What's free changes every minute, so a day is never shown from
 * memory: it isn't kept once no screen shows it, and until it has loaded fresh since it came into
 * view (this day, this turf, this screen) `data` is empty, so nothing old can be acted on.
 */
export function useDaySheet(venueId: string | undefined, day: string) {
  const q = useQuery({
    queryKey: qk.day(venueId ?? '', day),
    queryFn: ({ signal }) => api.daySheet(venueId!, day, signal),
    enabled: !!venueId,
    staleTime: 0,
    gcTime: 0,
  });
  // isFetchedAfterMount resets whenever the day or turf (the query key) changes.
  return q.isFetchedAfterMount ? q : { ...q, data: undefined };
}

/** Several days' sheets at once (the walk-in form: every day with sessions picked), kept live like one. */
export const useDaySheets = (venueId: string | undefined, days: string[]) =>
  useQueries({
    queries: days.map((day) => ({
      queryKey: qk.day(venueId ?? '', day),
      queryFn: ({ signal }: { signal: AbortSignal }) => api.daySheet(venueId!, day, signal),
      enabled: !!venueId,
      staleTime: 0,
      gcTime: 0,
    })),
  });

export const useBookings = (f: BookingFilter, enabled = true) =>
  useQuery({
    queryKey: qk.bookings(f),
    queryFn: ({ signal }) => api.bookings(f, signal),
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    enabled,
  });

/** Bookings a page at a time (Show more), e.g. one customer's whole history. */
export const useBookingsPaged = (f: BookingFilter, enabled = true) =>
  useInfiniteQuery({
    queryKey: [...qk.bookings(f), 'paged'],
    queryFn: ({ signal, pageParam }) => api.bookings({ ...f, cursor: pageParam || undefined }, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    select: (d) => ({ items: d.pages.flatMap((p) => p.items) }),
    staleTime: 15_000,
    enabled,
  });

export const useBooking = (id: string | undefined) =>
  useQuery({ queryKey: qk.booking(id ?? ''), queryFn: ({ signal }) => api.booking(id!, signal), enabled: !!id, staleTime: 15_000 });

export const useTicket = (id: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: qk.ticket(id ?? ''),
    queryFn: ({ signal }) => api.ticket(id!, signal),
    enabled: !!id && enabled,
    staleTime: 60_000,
  });

/** Owner or full access (other staff get 403): waits for the role, and never runs for them. */
const useOwnerOnly = () => useCanManage();
export const useStats = (venueId: string | undefined, from: string, to: string) => {
  const owner = useOwnerOnly();
  return useQuery({
    queryKey: qk.stats(venueId, from, to),
    queryFn: ({ signal }) => api.stats({ venueId, from, to }, signal),
    staleTime: 30_000,
    enabled: owner,
  });
};

export const useEarnings = (range: EarningsRange, venueId?: string) =>
  useQuery({ queryKey: qk.earnings(range, venueId), queryFn: ({ signal }) => api.earnings(range, venueId, signal), staleTime: 30_000 });

/** Earning lines, 30 a page: `data.items` is every page loaded so far; `fetchNextPage` loads more. */
export const useEntries = (status: 'pending' | 'paid' | undefined, payoutId?: string, enabled = true) =>
  useInfiniteQuery({
    queryKey: qk.entries(status, payoutId),
    queryFn: ({ signal, pageParam }) => api.earningEntries({ status, payoutId, cursor: pageParam || undefined }, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    select: (d) => ({ items: d.pages.flatMap((p) => p.items) }),
    enabled,
  });

/** Payouts, 30 a page, like useEntries. */
export const usePayouts = (enabled = true) =>
  useInfiniteQuery({
    queryKey: qk.payouts,
    queryFn: ({ signal, pageParam }) => api.payouts(pageParam || undefined, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    select: (d) => ({ items: d.pages.flatMap((p) => p.items) }),
    enabled,
  });

export const useBlocks = (venueId: string | undefined, from: string, to: string) =>
  useQuery({
    queryKey: qk.blocks(venueId ?? '', from, to),
    queryFn: ({ signal }) => api.blocks(venueId!, from, to, signal),
    enabled: !!venueId,
  });

/** Inbox: live, and polled every 45 s too (reviews and team entries don't fire realtime). */
export const useInbox = () =>
  useQuery({
    queryKey: qk.inbox,
    queryFn: ({ signal }) => api.inbox(signal),
    staleTime: 15_000,
    refetchInterval: (q) => (q.state.status === 'error' ? false : 45_000),
  });

/** Reviews, a page at a time (Show more); the star counts come with the first page. */
export const useReviews = (venueId?: string) =>
  useInfiniteQuery({
    queryKey: qk.reviews(venueId),
    queryFn: ({ signal, pageParam }) => api.reviews(venueId, pageParam || undefined, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    select: (d) => ({ items: d.pages.flatMap((p) => p.items), distribution: d.pages[0]?.distribution ?? [] }),
    staleTime: 60_000,
  });
export const useTournaments = (venueId?: string) => {
  const owner = useOwnerOnly();
  return useQuery({
    queryKey: qk.tournaments(venueId),
    queryFn: ({ signal }) => api.tournaments(venueId, signal),
    staleTime: 30_000,
    enabled: owner,
  });
};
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
    // After a refusal too: e.g. "the balance changed" needs the fresh booking on screen.
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['live'] });
      extra.forEach((k) => void qc.invalidateQueries({ queryKey: k }));
    },
  });
}

export const useOffers = () => useQuery({ queryKey: qk.offers, queryFn: ({ signal }) => api.offers(signal), staleTime: 30_000 });
export const useCreateOffer = () => useLiveMutation((b: OfferInput) => api.createOffer(b));
export const useUpdateOffer = () =>
  useLiveMutation((a: { id: string; active?: boolean; endsOn?: string | null }) => api.updateOffer(a.id, a));
export const useDeleteOffer = () => useLiveMutation((id: string) => api.deleteOffer(id));
export const useSummary = (venueId: string | undefined, from: string, to: string, enabled = true) =>
  useQuery({
    queryKey: qk.summary(venueId, from, to),
    queryFn: ({ signal }) => api.summary({ venueId, from, to }, signal),
    staleTime: 30_000,
    enabled,
    placeholderData: keepPreviousData,
  });
export const useCustomers = (f: CustomerFilter) =>
  useQuery({
    queryKey: qk.customers(f),
    queryFn: ({ signal }) => api.customers(f, signal),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
export const useCustomer = (key: string | undefined) =>
  useQuery({ queryKey: qk.customer(key ?? ''), queryFn: ({ signal }) => api.customer(key!, signal), enabled: !!key, staleTime: 30_000 });
export const useSetCustomerNote = () =>
  useLiveMutation((a: { key: string; note: string; tag: CustomerTag | null }) => api.setCustomerNote(a.key, { note: a.note, tag: a.tag }));
export const useReplyToReview = () => useLiveMutation((a: { id: string; text: string }) => api.replyToReview(a.id, a.text), [['reviews']]);
export const usePayoutAccount = (enabled = true) =>
  useQuery({ queryKey: qk.payoutAccount, queryFn: ({ signal }) => api.payoutAccount(signal), enabled });
export const usePayoutHistory = () => useQuery({ queryKey: qk.payoutHistory, queryFn: ({ signal }) => api.payoutHistory(signal) });
export const useSetPayoutAccount = () => useLiveMutation((b: PayoutAccountInput) => api.setPayoutAccount(b), [qk.payoutAccount]);
export const useRemovePayoutAccount = () => useLiveMutation((_: void) => api.removePayoutAccount(), [qk.payoutAccount]);
export const usePromos = () => useQuery({ queryKey: qk.promos, queryFn: ({ signal }) => api.promos(signal), staleTime: 30_000 });
export const useCreatePromo = () => useLiveMutation((b: PromoInput) => api.createPromo(b));
export const useUpdatePromo = () =>
  useLiveMutation((a: { id: string; active?: boolean; endsOn?: string | null; maxUses?: number | null }) => api.updatePromo(a.id, a));
export const useDeletePromo = () => useLiveMutation((id: string) => api.deletePromo(id));
export const useCollectPayment = () =>
  useLiveMutation((a: { id: string; amount?: number; due?: number; key?: string }) => api.collectPayment(a.id, a.amount, a.due, a.key));
export const useWalkinSettings = (enabled = true) =>
  useQuery({ queryKey: qk.walkinSettings, queryFn: ({ signal }) => api.walkinSettings(signal), enabled });
export const useSetWalkinSettings = () => useLiveMutation((on: boolean) => api.setWalkinSettings(on), [qk.walkinSettings]);
export const useAddons = (venueId: string | undefined) =>
  useQuery({ queryKey: qk.addons(venueId ?? ''), queryFn: ({ signal }) => api.addons(venueId!, signal), enabled: !!venueId });
export const useCreateAddon = () =>
  useLiveMutation((a: { venueId: string; name: string; price: number }) => api.createAddon(a.venueId, { name: a.name, price: a.price }));
export const useUpdateAddon = () =>
  useLiveMutation((a: { id: string; name?: string; price?: number; active?: boolean }) => api.updateAddon(a.id, a));
export const useDeleteAddon = () => useLiveMutation((id: string) => api.deleteAddon(id));
export const useCheckIn = () => useLiveMutation((id: string) => api.checkIn(id));
export const useCancelBooking = () => useLiveMutation((a: { id: string; reason: string }) => api.cancelBooking(a.id, a.reason));
export const useCreateWalkin = () =>
  useLiveMutation((a: { body: Parameters<typeof api.createWalkin>[0]; key: string }) => api.createWalkin(a.body, a.key));
export const useCancelSeries = () => useLiveMutation((a: { id: string; reason?: string }) => api.cancelSeries(a.id, a.reason));
export const useAddBlock = () =>
  useLiveMutation((b: { venueId: string; from: string; to?: string; start?: string; end?: string; kind: BlockKind; reason?: string }) =>
    api.addBlock(b),
  );
export const useRemoveBlock = () => useLiveMutation((id: string) => api.removeBlock(id));
export const useBookingPause = () =>
  useLiveMutation((a: { id: string; paused: boolean; notice?: string }) => api.setBookingPause(a.id, a.paused, a.notice), [qk.venues]);
export const useAdvance = () =>
  useLiveMutation((a: { id: string; enabled: boolean; perSlot: number }) => api.setAdvance(a.id, a.enabled, a.perSlot), [qk.venues]);
export const useResendTicket = () => useMutation({ mutationFn: (id: string) => api.resendTicket(id) });
export const useMarkSeen = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: api.markSeen, onSuccess: () => qc.invalidateQueries({ queryKey: qk.inbox }) });
};

// Turfs: a save changes sessions and prices, so everything live refetches too.
export const useSaveVenue = () =>
  useLiveMutation(
    (a: { id?: string; body: VenueInput }) => (a.id ? api.saveVenue(a.id, a.body) : api.createFullVenue(a.body)),
    [qk.venues],
  );
export const useRemoveVenue = () => useLiveMutation((id: string) => api.removeVenue(id), [qk.venues]);
export const useEditWalkin = () =>
  useLiveMutation((a: { id: string; body: Parameters<typeof api.editWalkin>[1] }) => api.editWalkin(a.id, a.body));
// Tournaments: their closures change sessions, so live refetches too.
export const useSaveTournament = () =>
  useLiveMutation(
    (a: { id?: string; body: TournamentInput }) => (a.id ? api.saveTournament(a.id, a.body) : api.createTournament(a.body)),
    [['tournaments']],
  );
export const useDeleteTournament = () => useLiveMutation((id: string) => api.deleteTournament(id), [['tournaments']]);
export const useSaveTeam = () =>
  useLiveMutation(
    (a: { id: string; teamId?: string; body: TeamInput }) => (a.teamId ? api.saveTeam(a.id, a.teamId, a.body) : api.addTeam(a.id, a.body)),
    [['tournaments']],
  );
export const useDeleteTeam = () =>
  useLiveMutation((a: { id: string; teamId: string }) => api.deleteTeam(a.id, a.teamId), [['tournaments']]);

// Staff: am I the owner or staff (and for whom); the owner's staff list.
export const useRole = () => useQuery({ queryKey: qk.role, queryFn: ({ signal }) => api.role(signal), staleTime: 5 * 60_000 });
const isFull = (r?: PartnerRole) => r?.role === 'staff' && r.access === 'full';
/** True for staff without full access (hide money, prices and settings). False while unknown: the server refuses anyway. */
export const useIsStaff = () => {
  const r = useRole().data;
  return r?.role === 'staff' && !isFull(r);
};
/** The owner, or staff with full access. False while unknown. */
export const useCanManage = () => {
  const r = useRole().data;
  return r?.role === 'owner' || isFull(r);
};
/** The owner themselves: the payout account and the staff list are theirs alone. False while unknown. */
export const useIsOwner = () => useRole().data?.role === 'owner';
export const useStaff = () => useQuery({ queryKey: qk.staff, queryFn: ({ signal }) => api.staffList(signal) });
export const useAddStaff = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: api.addStaff, onSuccess: () => qc.invalidateQueries({ queryKey: qk.staff }) });
};
export const useSetStaffAccess = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: api.setStaffAccess, onSettled: () => qc.invalidateQueries({ queryKey: qk.staff }) });
};
export const useRemoveStaff = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: api.removeStaff, onSuccess: () => qc.invalidateQueries({ queryKey: qk.staff }) });
};
