import { request } from './http';
import type {
  AppConfig,
  Block,
  BlockKind,
  Booking,
  BookingFilter,
  BookingPage,
  BookingTicket,
  DaySheet,
  DeviceSession,
  EarningEntry,
  Earnings,
  EarningsRange,
  Inbox,
  OwnerSettings,
  Paged,
  PassVerify,
  Payout,
  ReviewPage,
  Session,
  Stats,
  TeamInput,
  Tournament,
  TournamentInput,
  User,
  Venue,
  VenueInput,
  CalendarDay,
  PartnerRole,
  SeriesResult,
  CustomerFilter,
  CustomerPage,
  CustomerSummary,
  CustomerTag,
  PayoutAccount,
  PayoutAccountInput,
  PayoutChange,
  Promo,
  Addon,
  Offer,
  OfferInput,
  MoneySummary,
  PromoInput,
  StaffAccess,
  StaffMember,
} from './types';

type S = AbortSignal | undefined;
const enc = encodeURIComponent;

// ── Auth (public) ─────────────────────────────────────────────────────────
/**
 * Owners sign in and sign up with an emailed 6-digit code, no password. Same ticket flow as the
 * player app (/v1/auth/*): start gets a ticket, verify sends {ticket, code}, resend re-sends it.
 */
export type CodeTicket = { ticket: string; sent: boolean; email: string; expiresIn: number; resendIn: number; devCode?: string };
export const emailStart = (email: string) => request<CodeTicket>('POST', '/v1/owner/auth/email/start', { body: { email }, auth: false });
export const emailVerify = (ticket: string, code: string) =>
  request<Session>('POST', '/v1/owner/auth/email/verify', { body: { ticket, code }, auth: false });
export const signupStart = (body: { name: string; email: string; phone: string }) =>
  request<CodeTicket>('POST', '/v1/owner/auth/signup/start', { body, auth: false });
export const signupVerify = (ticket: string, code: string) =>
  request<Session>('POST', '/v1/owner/auth/signup/verify', { body: { ticket, code }, auth: false });
/** A resend keeps the same ticket: the reply has no new one. */
export type CodeResent = Omit<CodeTicket, 'ticket'>;
export const codeResend = (ticket: string) => request<CodeResent>('POST', '/v1/owner/auth/code/resend', { body: { ticket }, auth: false });
export const logout = () => request<{ ok: boolean }>('POST', '/v1/owner/auth/logout', { body: {} });
export const registerPushToken = (token: string, platform: 'ios' | 'android') =>
  request<{ ok: boolean }>('PUT', '/v1/owner/push-token', { body: { token, platform } });

// Staff (the owner adds people who work the gate; staff act for their owner)
export const role = (signal?: S) => request<PartnerRole>('GET', '/v1/owner/role', { signal });
export const staffList = (signal?: S) => request<StaffMember[]>('GET', '/v1/owner/staff', { signal });
export const addStaff = (body: { name: string; email: string; access: StaffAccess }) => request<StaffMember>('POST', '/v1/owner/staff', { body });
export const setStaffAccess = (v: { id: string; access: StaffAccess }) =>
  request<StaffMember>('PATCH', `/v1/owner/staff/${enc(v.id)}`, { body: { access: v.access } });
export const removeStaff = (id: string) => request<{ ok: boolean }>('DELETE', `/v1/owner/staff/${enc(id)}`);

// ── Me ────────────────────────────────────────────────────────────────────
export const me = (signal?: S) => request<User>('GET', '/v1/owner/me', { signal });
export const updateName = (name: string) => request<User>('PATCH', '/v1/owner/me', { body: { name } });
export const setAvatar = (key: string) => request<User>('PUT', '/v1/owner/me/avatar', { body: { key } });
export const removeAvatar = () => request<User>('DELETE', '/v1/owner/me/avatar');
/** Emails a code to the account's own email, to confirm a change such as a new mobile number. */
export const confirmStart = () => request<CodeTicket>('POST', '/v1/owner/me/confirm/start', { body: {} });
export const confirmResend = (ticket: string) => request<CodeResent>('POST', '/v1/owner/me/confirm/resend', { body: { ticket } });
export const changePhone = (phone: string, ticket: string, code: string) =>
  request<User>('POST', '/v1/owner/me/phone', { body: { phone, ticket, code } });
/** Delete account: confirmed with the code from confirmStart. The server refuses while players or money depend on it. */
export const deleteAccount = (ticket: string, code: string) => request<{ deleted: boolean }>('POST', '/v1/owner/me/delete', { body: { ticket, code } });
export const getSettings = (signal?: S) => request<OwnerSettings>('GET', '/v1/owner/me/settings', { signal });
export const getDevices = (signal?: S) => request<DeviceSession[]>('GET', '/v1/owner/me/sessions', { signal });
export const signOutDevice = (id: string) => request<{ ok: boolean }>('DELETE', `/v1/owner/me/sessions/${enc(id)}`);
export const signOutOthers = () => request<{ signedOut: number }>('POST', '/v1/owner/me/sessions/revoke-others', { body: {} });

export const getConfig = (signal?: S) => request<AppConfig>('GET', '/v1/config', { signal, auth: false });

// ── Turfs ─────────────────────────────────────────────────────────────────
export const venues = (signal?: S) => request<Venue[]>('GET', '/v1/owner/venues', { signal });
/** Turfs the owner deleted: kept with every record, read-only (newer servers). */
export const archivedVenues = (signal?: S) => request<Venue[]>('GET', '/v1/owner/venues/archived', { signal });
export const venue = (id: string, signal?: S) => request<Venue>('GET', `/v1/owner/venues/${enc(id)}`, { signal });
export const saveVenue = (id: string, body: VenueInput) => request<Venue>('PUT', `/v1/owner/venues/${enc(id)}`, { body });
export const createFullVenue = (body: VenueInput) => request<Venue>('POST', '/v1/owner/venues', { body });
export const removeVenue = (id: string) => request<{ ok: boolean }>('DELETE', `/v1/owner/venues/${enc(id)}`);
export const requestUpload = (body: { purpose: 'venue' | 'avatar'; contentType: string; size: number }) =>
  request<{ key: string; uploadUrl: string; headers: Record<string, string>; publicUrl?: string }>('POST', '/v1/uploads', { body });
export type NewVenue = {
  name: string;
  area: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  mapUrl?: string;
  formats: ('5-a-side' | '6-a-side' | '7-a-side')[];
  floodlit: boolean;
  schedule: { opens: string; closes: string; sessionMinutes: number; breakMinutes: number };
  pricing: { hourly: number; per: 'slot'; byWeekday: Record<string, number>; specialDates: Record<string, number> };
  status: 'draft' | 'published';
};
export const createVenue = (body: NewVenue) => request<Venue>('POST', '/v1/owner/venues', { body });
export const geoResolve = (text: string) =>
  request<{ lat?: number; lng?: number; name?: string; query?: string }>('POST', '/v1/owner/geo/resolve', { body: { text } });
export const setAdvance = (id: string, enabled: boolean, perSlot: number) =>
  request<Venue>('PUT', `/v1/owner/venues/${enc(id)}/advance`, { body: { enabled, perSlot } });
export const setBookingPause = (id: string, paused: boolean, notice?: string) =>
  request<Venue>('PUT', `/v1/owner/venues/${enc(id)}/booking-pause`, { body: { paused, notice } });

// ── Day sheet and closures ────────────────────────────────────────────────
export const daySheet = (venueId: string, day: string, signal?: S) =>
  request<DaySheet>('GET', `/v1/owner/venues/${enc(venueId)}/day`, { query: { day }, signal });
export const blocks = (venueId: string, from: string, to: string, signal?: S) =>
  request<Block[]>('GET', `/v1/owner/venues/${enc(venueId)}/blocks`, { query: { from, to }, signal });
export const addBlock = (body: {
  venueId: string;
  from: string;
  to?: string;
  start?: string;
  end?: string;
  kind: BlockKind;
  reason?: string;
}) => request<{ ok: boolean; count: number }>('POST', '/v1/owner/blocks', { body });
export const removeBlock = (id: string) => request<{ ok: boolean }>('DELETE', `/v1/owner/blocks/${enc(id)}`);

// ── Stats and money ───────────────────────────────────────────────────────
export const stats = (q: { venueId?: string; from: string; to: string }, signal?: S) =>
  request<Stats>('GET', '/v1/owner/stats', { query: q, signal });
export const earnings = (range: EarningsRange, venueId?: string, signal?: S) =>
  request<Earnings>('GET', '/v1/owner/earnings', { query: { range, venueId }, signal });
export const earningEntries = (q: { status?: 'pending' | 'paid'; payoutId?: string; cursor?: number }, signal?: S) =>
  request<Paged<EarningEntry>>('GET', '/v1/owner/earnings/entries', { query: q, signal });
export const payouts = (cursor?: number, signal?: S) => request<Paged<Payout>>('GET', '/v1/owner/payouts', { query: { cursor }, signal });

// ── Bookings ──────────────────────────────────────────────────────────────
export const bookings = (f: BookingFilter, signal?: S) =>
  request<BookingPage>('GET', '/v1/owner/bookings', {
    query: { group: 'ticket', ...f, status: f.status === 'all' ? undefined : f.status, source: f.source === 'all' ? undefined : f.source },
    signal,
  });
export const booking = (id: string, signal?: S) => request<Booking>('GET', `/v1/owner/bookings/${enc(id)}`, { signal });
export const createWalkin = (
  body: {
    venueId: string;
    day: string;
    starts: number[];
    /** Sessions on other dates, on the same booking and ticket. */
    moreDays?: { day: string; starts: number[] }[];
    guestName: string;
    guestPhone: string;
    /** Left out: no ticket email; the ticket link can still be shared. */
    guestEmail?: string;
    amount?: number;
    note?: string;
    repeatWeeks?: number;
    paid?: number;
    /** A weekly booking: later weeks paid now, or each paid at the turf. */
    laterWeeks?: 'paid' | 'due';
  },
  idempotencyKey: string,
) => request<{ bookings: Booking[]; series?: SeriesResult }>('POST', '/v1/owner/bookings', { body, idempotencyKey });
export const customers = (f: CustomerFilter, signal?: S) =>
  request<CustomerPage>('GET', '/v1/owner/customers', { query: { ...f, tag: f.tag === 'all' ? undefined : f.tag }, signal });
export const customer = (key: string, signal?: S) => request<CustomerSummary>('GET', `/v1/owner/customers/${enc(key)}`, { signal });
export const setCustomerNote = (key: string, body: { note: string; tag: CustomerTag | null }) =>
  request<CustomerSummary>('PUT', `/v1/owner/customers/${enc(key)}/note`, { body });
/**
 * `due`: what the screen showed as due. `idempotencyKey`: the same key for every retry of one tap, so
 * a retry after a lost answer gets that receipt instead of recording the cash twice.
 */
export const collectPayment = (id: string, amount?: number, due?: number, idempotencyKey?: string) =>
  request<Booking>('POST', `/v1/owner/bookings/${enc(id)}/collect`, {
    body: { ...(amount == null ? {} : { amount }), ...(due == null ? {} : { due }) },
    idempotencyKey,
  });
export const walkinSettings = (signal?: S) => request<{ reminders: boolean; sms: boolean }>('GET', '/v1/owner/walkin-settings', { signal });
export const setWalkinSettings = (reminders: boolean) =>
  request<{ reminders: boolean; sms: boolean }>('PUT', '/v1/owner/walkin-settings', { body: { reminders } });
export const cancelSeries = (id: string, reason?: string) =>
  request<{ cancelled: number }>('POST', `/v1/owner/series/${enc(id)}/cancel`, { body: { reason } });
export const editWalkin = (
  id: string,
  body: { guestName?: string; guestPhone?: string; guestEmail?: string; note?: string; amount?: number; day?: string; start?: number },
) => request<Booking>('PATCH', `/v1/owner/bookings/${enc(id)}`, { body });
export const cancelBooking = (id: string, reason: string) =>
  request<Booking>('POST', `/v1/owner/bookings/${enc(id)}/cancel`, { body: { reason } });
export const checkIn = (id: string) => request<Booking>('POST', `/v1/owner/bookings/${enc(id)}/check-in`, { body: {} });
export const ticket = (id: string, signal?: S) => request<BookingTicket>('GET', `/v1/owner/bookings/${enc(id)}/ticket`, { signal });
export const resendTicket = (id: string) =>
  request<{ sent: boolean; to: string }>('POST', `/v1/owner/bookings/${enc(id)}/ticket/send`, { body: {} });

// ── Passes (gate scanner; poisha) ─────────────────────────────────────────
export const verifyPass = (token: string) => request<PassVerify>('POST', '/v1/passes/verify', { body: { token } });
export const checkInPass = (token: string) => request<PassVerify>('POST', '/v1/passes/check-in', { body: { token } });

// ── Other ─────────────────────────────────────────────────────────────────
export const replyToReview = (id: string, text: string) =>
  request<{ id: string; reply: { text: string; at: string } | null }>('PUT', `/v1/owner/reviews/${enc(id)}/reply`, { body: { text } });
export const payoutAccount = (signal?: S) => request<{ account: PayoutAccount | null }>('GET', '/v1/owner/payout-account', { signal });
export const setPayoutAccount = (body: PayoutAccountInput) =>
  request<{ account: PayoutAccount }>('PUT', '/v1/owner/payout-account', { body });
export const removePayoutAccount = () => request<{ account: null }>('DELETE', '/v1/owner/payout-account');
export const payoutHistory = (signal?: S) => request<{ items: PayoutChange[] }>('GET', '/v1/owner/payout-account/history', { signal });
export const offers = (signal?: S) => request<{ items: Offer[] }>('GET', '/v1/owner/offers', { signal });
export const createOffer = (body: OfferInput) => request<Offer>('POST', '/v1/owner/offers', { body });
export const updateOffer = (id: string, body: { active?: boolean; endsOn?: string | null }) =>
  request<Offer>('PATCH', `/v1/owner/offers/${enc(id)}`, { body });
export const deleteOffer = (id: string) => request<{ ok: boolean; switchedOff: boolean }>('DELETE', `/v1/owner/offers/${enc(id)}`);
type Range = { venueId?: string; from: string; to?: string };
export const summary = (q: Range, signal?: S) => request<MoneySummary>('GET', '/v1/owner/summary', { query: q, signal });
export const promos = (signal?: S) => request<{ items: Promo[] }>('GET', '/v1/owner/promos', { signal });
export const createPromo = (body: PromoInput) => request<Promo>('POST', '/v1/owner/promos', { body });
export const updatePromo = (id: string, body: { active?: boolean; endsOn?: string | null; maxUses?: number | null }) =>
  request<Promo>('PATCH', `/v1/owner/promos/${enc(id)}`, { body });
export const deletePromo = (id: string) => request<{ deleted: boolean; switchedOff: boolean }>('DELETE', `/v1/owner/promos/${enc(id)}`);
export const addons = (venueId: string, signal?: S) =>
  request<{ items: Addon[] }>('GET', `/v1/owner/venues/${enc(venueId)}/addons`, { signal });
export const createAddon = (venueId: string, body: { name: string; price: number }) =>
  request<Addon>('POST', `/v1/owner/venues/${enc(venueId)}/addons`, { body });
export const updateAddon = (id: string, body: { name?: string; price?: number; active?: boolean }) =>
  request<Addon>('PATCH', `/v1/owner/addons/${enc(id)}`, { body });
export const deleteAddon = (id: string) => request<{ ok: boolean }>('DELETE', `/v1/owner/addons/${enc(id)}`);
export const reviews = (venueId?: string, cursor?: number, signal?: S) =>
  request<ReviewPage>('GET', '/v1/owner/reviews', { query: { venueId, cursor }, signal });
export const calendar = (month: string, venueId?: string, signal?: S) =>
  request<CalendarDay[]>('GET', '/v1/owner/calendar', { query: { month, venueId }, signal });
export const tournament = (id: string, signal?: S) => request<Tournament>('GET', `/v1/owner/tournaments/${enc(id)}`, { signal });
export const createTournament = (body: TournamentInput) => request<Tournament>('POST', '/v1/owner/tournaments', { body });
export const saveTournament = (id: string, body: TournamentInput) =>
  request<Tournament>('PUT', `/v1/owner/tournaments/${enc(id)}`, { body });
export const deleteTournament = (id: string) => request<{ ok: boolean }>('DELETE', `/v1/owner/tournaments/${enc(id)}`);
export const addTeam = (id: string, body: TeamInput) => request<Tournament>('POST', `/v1/owner/tournaments/${enc(id)}/teams`, { body });
export const saveTeam = (id: string, teamId: string, body: TeamInput) =>
  request<Tournament>('PUT', `/v1/owner/tournaments/${enc(id)}/teams/${enc(teamId)}`, { body });
export const deleteTeam = (id: string, teamId: string) =>
  request<Tournament>('DELETE', `/v1/owner/tournaments/${enc(id)}/teams/${enc(teamId)}`);
export const tournaments = (venueId?: string, signal?: S) =>
  request<Tournament[]>('GET', '/v1/owner/tournaments', { query: { venueId }, signal });
export const inbox = (signal?: S) => request<Inbox>('GET', '/v1/owner/notifications', { signal });
export const markSeen = () => request<{ ok: boolean }>('POST', '/v1/owner/notifications/seen', { body: {} });
