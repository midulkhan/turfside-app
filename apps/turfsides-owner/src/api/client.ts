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
  LoginResult,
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
} from './types';

type S = AbortSignal | undefined;
const enc = encodeURIComponent;

// ── Auth (public) ─────────────────────────────────────────────────────────
export const login = (identifier: string, password: string) =>
  request<LoginResult>('POST', '/v1/owner/auth/login', { body: { identifier, password }, auth: false });
export const loginVerify = (challenge: string, code: string) =>
  request<Session>('POST', '/v1/owner/auth/login/verify', { body: { challenge, code }, auth: false });
export const loginResend = (challenge: string) => request<LoginResult>('POST', '/v1/owner/auth/login/resend', { body: { challenge }, auth: false });
export const resetStart = (email: string) =>
  request<{ sent?: boolean; devCode?: string }>('POST', '/v1/owner/auth/password/reset/start', { body: { email }, auth: false });
/** Confirms the emailed code without using it up, so the new-password step only shows after a right code. */
export const resetCheck = (email: string, code: string) =>
  request<{ ok: boolean }>('POST', '/v1/owner/auth/password/reset/check', { body: { email, code }, auth: false });
export const resetVerify = (email: string, code: string, newPassword: string) =>
  request<Session>('POST', '/v1/owner/auth/password/reset/verify', { body: { email, code, newPassword }, auth: false });
export const signupStart = (body: { name: string; email: string; phone: string; password: string }) =>
  request<{ devCode?: string }>('POST', '/v1/owner/auth/signup/start', { body, auth: false });
export const signupVerify = (phone: string, code: string) => request<Session>('POST', '/v1/owner/auth/signup/verify', { body: { phone, code }, auth: false });
export const logout = () => request<{ ok: boolean }>('POST', '/v1/owner/auth/logout', { body: {} });

// ── Me ────────────────────────────────────────────────────────────────────
export const me = (signal?: S) => request<User>('GET', '/v1/owner/me', { signal });
export const updateName = (name: string) => request<User>('PATCH', '/v1/owner/me', { body: { name } });
export const setAvatar = (key: string) => request<User>('PUT', '/v1/owner/me/avatar', { body: { key } });
export const removeAvatar = () => request<User>('DELETE', '/v1/owner/me/avatar');
export const phoneStart = (phone: string, password: string) => request<{ devCode?: string }>('POST', '/v1/owner/me/phone/start', { body: { phone, password } });
export const phoneVerify = (phone: string, code: string) => request<User>('POST', '/v1/owner/me/phone/verify', { body: { phone, code } });
export const getSettings = (signal?: S) => request<OwnerSettings>('GET', '/v1/owner/me/settings', { signal });
export const putSettings = (body: { twoFactor?: boolean; password?: string }) => request<OwnerSettings>('PUT', '/v1/owner/me/settings', { body });
export const changePassword = (current: string, next: string) =>
  request<{ ok: boolean; signedOut: number }>('POST', '/v1/owner/me/password', { body: { current, next } });
export const getDevices = (signal?: S) => request<DeviceSession[]>('GET', '/v1/owner/me/sessions', { signal });
export const signOutDevice = (id: string) => request<{ ok: boolean }>('DELETE', `/v1/owner/me/sessions/${enc(id)}`);
export const signOutOthers = () => request<{ signedOut: number }>('POST', '/v1/owner/me/sessions/revoke-others', { body: {} });

export const getConfig = (signal?: S) => request<AppConfig>('GET', '/v1/config', { signal, auth: false });

// ── Turfs ─────────────────────────────────────────────────────────────────
export const venues = (signal?: S) => request<Venue[]>('GET', '/v1/owner/venues', { signal });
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
export const geoResolve = (text: string) => request<{ lat?: number; lng?: number; name?: string; query?: string }>('POST', '/v1/owner/geo/resolve', { body: { text } });
export const setBookingPause = (id: string, paused: boolean, notice?: string) =>
  request<Venue>('PUT', `/v1/owner/venues/${enc(id)}/booking-pause`, { body: { paused, notice } });

// ── Day sheet and closures ────────────────────────────────────────────────
export const daySheet = (venueId: string, day: string, signal?: S) =>
  request<DaySheet>('GET', `/v1/owner/venues/${enc(venueId)}/day`, { query: { day }, signal });
export const blocks = (venueId: string, from: string, to: string, signal?: S) =>
  request<Block[]>('GET', `/v1/owner/venues/${enc(venueId)}/blocks`, { query: { from, to }, signal });
export const addBlock = (body: { venueId: string; from: string; to?: string; start?: string; end?: string; kind: BlockKind; reason?: string }) =>
  request<{ ok: boolean; count: number }>('POST', '/v1/owner/blocks', { body });
export const removeBlock = (id: string) => request<{ ok: boolean }>('DELETE', `/v1/owner/blocks/${enc(id)}`);

// ── Stats and money ───────────────────────────────────────────────────────
export const stats = (q: { venueId?: string; from: string; to: string }, signal?: S) => request<Stats>('GET', '/v1/owner/stats', { query: q, signal });
export const earnings = (range: EarningsRange, venueId?: string, signal?: S) =>
  request<Earnings>('GET', '/v1/owner/earnings', { query: { range, venueId }, signal });
export const earningEntries = (q: { status?: 'pending' | 'paid'; payoutId?: string; cursor?: number }, signal?: S) =>
  request<Paged<EarningEntry>>('GET', '/v1/owner/earnings/entries', { query: q, signal });
export const payouts = (cursor?: number, signal?: S) => request<Paged<Payout>>('GET', '/v1/owner/payouts', { query: { cursor }, signal });

// ── Bookings ──────────────────────────────────────────────────────────────
export const bookings = (f: BookingFilter, signal?: S) =>
  request<BookingPage>('GET', '/v1/owner/bookings', { query: { ...f, status: f.status === 'all' ? undefined : f.status, source: f.source === 'all' ? undefined : f.source }, signal });
export const booking = (id: string, signal?: S) => request<Booking>('GET', `/v1/owner/bookings/${enc(id)}`, { signal });
export const createWalkin = (
  body: { venueId: string; day: string; starts: number[]; guestName: string; guestPhone: string; guestEmail: string; amount?: number; note?: string },
  idempotencyKey: string,
) => request<{ bookings: Booking[] }>('POST', '/v1/owner/bookings', { body, idempotencyKey });
export const editWalkin = (id: string, body: { guestName?: string; guestPhone?: string; guestEmail?: string; note?: string; amount?: number; day?: string; start?: number }) =>
  request<Booking>('PATCH', `/v1/owner/bookings/${enc(id)}`, { body });
export const cancelBooking = (id: string, reason: string) => request<Booking>('POST', `/v1/owner/bookings/${enc(id)}/cancel`, { body: { reason } });
export const checkIn = (id: string) => request<Booking>('POST', `/v1/owner/bookings/${enc(id)}/check-in`, { body: {} });
export const ticket = (id: string, signal?: S) => request<BookingTicket>('GET', `/v1/owner/bookings/${enc(id)}/ticket`, { signal });
export const resendTicket = (id: string) => request<{ sent: boolean; to: string }>('POST', `/v1/owner/bookings/${enc(id)}/ticket/send`, { body: {} });

// ── Passes (gate scanner; poisha) ─────────────────────────────────────────
export const verifyPass = (token: string) => request<PassVerify>('POST', '/v1/passes/verify', { body: { token } });
export const checkInPass = (token: string) => request<PassVerify>('POST', '/v1/passes/check-in', { body: { token } });

// ── Other ─────────────────────────────────────────────────────────────────
export const reviews = (venueId?: string, cursor?: number, signal?: S) => request<ReviewPage>('GET', '/v1/owner/reviews', { query: { venueId, cursor }, signal });
export const calendar = (month: string, venueId?: string, signal?: S) => request<CalendarDay[]>('GET', '/v1/owner/calendar', { query: { month, venueId }, signal });
export const tournament = (id: string, signal?: S) => request<Tournament>('GET', `/v1/owner/tournaments/${enc(id)}`, { signal });
export const createTournament = (body: TournamentInput) => request<Tournament>('POST', '/v1/owner/tournaments', { body });
export const saveTournament = (id: string, body: TournamentInput) => request<Tournament>('PUT', `/v1/owner/tournaments/${enc(id)}`, { body });
export const deleteTournament = (id: string) => request<{ ok: boolean }>('DELETE', `/v1/owner/tournaments/${enc(id)}`);
export const addTeam = (id: string, body: TeamInput) => request<Tournament>('POST', `/v1/owner/tournaments/${enc(id)}/teams`, { body });
export const saveTeam = (id: string, teamId: string, body: TeamInput) => request<Tournament>('PUT', `/v1/owner/tournaments/${enc(id)}/teams/${enc(teamId)}`, { body });
export const deleteTeam = (id: string, teamId: string) => request<Tournament>('DELETE', `/v1/owner/tournaments/${enc(id)}/teams/${enc(teamId)}`);
export const tournaments = (venueId?: string, signal?: S) => request<Tournament[]>('GET', '/v1/owner/tournaments', { query: { venueId }, signal });
export const inbox = (signal?: S) => request<Inbox>('GET', '/v1/owner/notifications', { signal });
export const markSeen = () => request<{ ok: boolean }>('POST', '/v1/owner/notifications/seen', { body: {} });
