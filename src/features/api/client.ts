/**
 * TurfSides API client — every call goes to the live server (see http.ts).
 *
 * Security contract (enforced by the server, respected here):
 *  - Prices, fees and totals are computed by the server. The app sends ids only.
 *  - A booking is confirmed only after the server verifies the bKash payment.
 *    Redirects, deep links, screenshots or typed transaction IDs never confirm one.
 *  - Booking/payment requests carry an idempotency key, so retries are harmless.
 *  - Auth tokens live in SecureStore (Keychain/Keystore), never AsyncStorage.
 */
import type { DayKey } from '@/lib/time';

import { request } from './http';
import type {
  PlayAgainItem,
  VenueDeals,
  MatchType,
  AppConfig,
  AuthResult,
  Booking,
  BookingFilter,
  BookingPage,
  CodeSent,
  DaySlots,
  ExploreParams,
  ExploreResult,
  Hold,
  CodeTicket,
  MyReview,
  Match,
  Challenge,
  ChallengeAnswer,
  MatchLevel,
  MatchManage,
  MyMatches,
  MatchPosition,
  NotificationItem,
  Page,
  PlayerRequest,
  SavedPlace,
  SavedPlaceInput,
  UploadTicket,
  ReportReason,
  ReviewSummary,
  User,
  VenueDetail,
  VenueSummary,
} from './types';
import type { Sport } from './types';

const enc = encodeURIComponent;

// ---- config -----------------------------------------------------------------
export const getConfig = (signal?: AbortSignal) => request<AppConfig>('GET', '/v1/config', { signal });

// ---- auth -------------------------------------------------------------------
// Passwordless: every sign-in and sign-up is a 6-digit code emailed to the player, bound to a
// ticket held by this device. The phone number is contact details only, never a way to sign in.

/** Sign in, step 1. A 404 with field 'email' means there is no account with this email. */
export const emailStart = (email: string) => request<CodeTicket>('POST', '/v1/auth/email/start', { body: { email } });
/** Sign in, step 2. */
export const emailVerify = (ticket: string, code: string) => request<AuthResult>('POST', '/v1/auth/email/verify', { body: { ticket, code } });

/** Create an account, step 1. A 409 with field 'email' or 'phone' means that one is already registered. */
export const signupStart = (b: { name: string; phone: string; email: string }) => request<CodeTicket>('POST', '/v1/auth/signup/start', { body: b });
/** Create an account, step 2: the account exists only once the email is proven. */
export const signupVerify = (ticket: string, code: string) => request<AuthResult>('POST', '/v1/auth/signup/verify', { body: { ticket, code } });

/** A new code on the same ticket (sign-in or sign-up). */
export const resendCode = (ticket: string) => request<CodeSent>('POST', '/v1/auth/code/resend', { body: { ticket } });

/** This phone's Expo push token (server sends booking/squad news to it). */
export const registerPushToken = (token: string, platform: 'ios' | 'android') =>
  request<{ ok: true }>('PUT', '/v1/me/push-token', { auth: 'required', body: { token, platform } });

export const logout = () => request<{ ok: true }>('POST', '/v1/auth/logout', { auth: 'required', timeoutMs: 5000 });

export const me = (signal?: AbortSignal) => request<User>('GET', '/v1/me', { auth: 'required', signal });

// ---- venues -----------------------------------------------------------------
/** `page`: 10 at a time from `cursor` (omit for the old single response). */
export const explore = (p: ExploreParams, signal?: AbortSignal, page?: { cursor: number; limit: number }) =>
  request<ExploreResult>('GET', '/v1/venues/explore', {
    auth: 'optional',
    signal,
    query: {
      lat: p.lat,
      lng: p.lng,
      day: p.day,
      format: p.format,
      sport: p.sport && p.sport !== 'any' ? p.sport : undefined,
      floodlit: p.floodlitOnly ? 'true' : undefined,
      q: p.query?.trim(),
      radius: p.radiusKm,
      located: p.located === false ? 'false' : undefined,
      suggest: 'true',
      cursor: page?.cursor,
      limit: page?.limit,
    },
  });

/** Turfs you've played at, with their next free times. 404 on older servers. */
export const getPlayAgain = (signal?: AbortSignal) => request<{ items: PlayAgainItem[] }>('GET', '/v1/me/play-again', { auth: 'required', signal });

/** The turf's promo codes (to copy at checkout) and extras. Live on the server; 404 on older servers. */
export const getVenueDeals = (id: string, signal?: AbortSignal) => request<VenueDeals>('GET', `/v1/venues/${enc(id)}/deals`, { signal });
export const getVenue = (id: string, signal?: AbortSignal) =>
  request<VenueDetail>('GET', `/v1/venues/${enc(id)}`, { auth: 'optional', signal });

/** A share link's code (turfsides.com/FDJV346) → the turf it points to. */
export const getVenueByCode = (code: string, signal?: AbortSignal) =>
  request<{ id: string; name: string }>('GET', `/v1/venues/code/${enc(code)}`, { auth: 'optional', signal });

/** Any share link's code: a turf or a player/opponent request. */
export const getLink = (code: string, signal?: AbortSignal) =>
  request<{ kind: 'turf' | 'match'; id: string }>('GET', `/v1/links/${enc(code)}`, { auth: 'optional', signal });

/**
 * `after`: the database transaction a realtime event reported. The server answers from its
 * cache only if that cache already includes the change, otherwise straight from the database.
 * `true` (no transaction id known) always skips the cache.
 */
export const getSlots = (venueId: string, day: DayKey, signal?: AbortSignal, after?: string | true) =>
  request<DaySlots>('GET', `/v1/venues/${enc(venueId)}/slots`, {
    auth: 'optional',
    query: after === true ? { day, fresh: '1' } : after ? { day, v: after } : { day },
    signal,
  });

export const getReviews = (venueId: string, signal?: AbortSignal) =>
  request<ReviewSummary>('GET', `/v1/venues/${enc(venueId)}/reviews`, { auth: 'optional', signal });
/** Post your review, once (only after you've played there). */
export const saveReview = (venueId: string, b: { rating: number; text: string }) =>
  request<{ canReview: boolean; mine: MyReview | null }>('PUT', `/v1/venues/${enc(venueId)}/reviews/mine`, { auth: 'required', body: b });

/** Report someone's review to TurfSides. It's no longer shown to you; the team decides about the rest. */
export const reportReview = (venueId: string, reviewId: string, reason: ReportReason) =>
  request<{ ok: true }>('POST', `/v1/venues/${enc(venueId)}/reviews/${enc(reviewId)}/report`, { auth: 'required', body: { reason } });

export const getSaved = (signal?: AbortSignal) => request<VenueSummary[]>('GET', '/v1/me/saved', { auth: 'required', signal });

export const setSaved = (venueId: string, value: boolean) =>
  request<{ venueId: string; isSaved: boolean }>(value ? 'PUT' : 'DELETE', `/v1/me/saved/${enc(venueId)}`, { auth: 'required' });

// ---- checkout ---------------------------------------------------------------
/** Reserve slots for 5 minutes. The server re-checks availability atomically. */
/** Put slots (one turf) in the cart. Replaces any previous cart; its slots are freed at once. */
export const createHold = (slotIds: string | string[], idempotencyKey: string) =>
  request<Hold>('POST', '/v1/holds', { auth: 'required', body: { slotIds: Array.isArray(slotIds) ? slotIds : [slotIds] }, idempotencyKey });

export const getHold = (holdId: string, signal?: AbortSignal) =>
  request<Hold>('GET', `/v1/holds/${enc(holdId)}`, { auth: 'required', signal });

/** Give the slot back (leaving checkout without paying). Holds with a payment in progress are kept. */
export const releaseHold = (holdId: string) =>
  request<{ released: boolean }>('DELETE', `/v1/holds/${enc(holdId)}`, { auth: 'required', timeoutMs: 8000 });

/** Take one slot out of the cart. Removing the last one empties it (`released: true`). */
export const removeHoldSlot = (holdId: string, slotId: string) =>
  request<{ released: boolean; hold: Hold | null }>('DELETE', `/v1/holds/${enc(holdId)}/slots/${enc(slotId)}`, {
    auth: 'required',
    timeoutMs: 8000,
  });

/** Put a turf's promo code on the cart (replaces any other); the reply is the re-priced cart. */
export const applyPromo = (holdId: string, code: string) =>
  request<Hold>('PUT', `/v1/holds/${enc(holdId)}/promo`, { auth: 'required', body: { code }, timeoutMs: 8000 });
export const removePromo = (holdId: string) => request<Hold>('DELETE', `/v1/holds/${enc(holdId)}/promo`, { auth: 'required', timeoutMs: 8000 });

/** Waitlist: hear when a booked time frees up. */
export type WaitItem = { venueId: string; day: DayKey; start: number };
export const myWaitlist = (venueId?: string, signal?: AbortSignal) =>
  request<{ items: WaitItem[] }>('GET', '/v1/me/waitlist', { auth: 'required', query: venueId ? { venueId } : undefined, signal });
export const joinWaitlist = (venueId: string, day: DayKey, start: number) =>
  request<{ items: WaitItem[] }>('PUT', `/v1/venues/${enc(venueId)}/waitlist`, { auth: 'required', body: { day, start } });
export const leaveWaitlist = (venueId: string, day: DayKey, start: number) =>
  request<{ items: WaitItem[] }>('DELETE', `/v1/venues/${enc(venueId)}/waitlist`, { auth: 'required', query: { day, start: String(start) } });
/** Extras on the cart (the whole pick each time); the reply is the re-priced cart. */
export const setHoldAddons = (holdId: string, items: { id: string; qty: number }[]) =>
  request<Hold>('PUT', `/v1/holds/${enc(holdId)}/addons`, { auth: 'required', body: { items }, timeoutMs: 8000 });

/** Active holds: the cart. */
export const getMyHolds = (signal?: AbortSignal) => request<Hold[]>('GET', '/v1/me/holds', { auth: 'required', signal });

/**
 * Start a bKash payment for a hold. The server calls bKash "create payment" and
 * returns its checkout URL; the app opens it and then polls getPaymentStatus.
 * `returnUrl` is where the server sends the browser back to (validated server-side).
 */
/** `note`: the customer's note to the turf (up to 300 characters); the owner sees it with the booking. */
/** `mode`: 'partial' pays the turf's amount per slot now and the rest at the turf. */
/** `expectedAmount`: what the pay button showed (poisha); the server refuses if the cart now costs something else. */
export const startPayment = (
  holdId: string,
  idempotencyKey: string,
  returnUrl?: string,
  note?: string,
  mode: 'full' | 'partial' = 'full',
  expectedAmount?: number,
) =>
  request<{ paymentId: string; checkoutUrl: string | null }>('POST', '/v1/payments', {
    auth: 'required',
    body: { holdId, returnUrl, mode, ...(note ? { note } : {}), ...(expectedAmount ? { expectedAmount } : {}) },
    idempotencyKey,
    timeoutMs: 30_000,
  });

/** Ask the server to verify the payment with bKash. Idempotent; safe to poll. */
export const getPaymentStatus = (paymentId: string) =>
  request<{
    status: 'pending' | 'confirmed' | 'failed';
    /** With `failed`: bKash took the money but the slot or spot was gone, so it goes back (done = sent). */
    refund?: 'pending' | 'done';
    bookingId?: string;
    kind?: 'share';
    matchId?: string;
  }>('GET', `/v1/payments/${enc(paymentId)}`, {
    auth: 'required',
    timeoutMs: 30_000,
  });

// ---- bookings ---------------------------------------------------------------
export const getBookings = (signal?: AbortSignal) => request<Booking[]>('GET', '/v1/me/bookings', { auth: 'required', signal });
export const getBookingPage = (filter: BookingFilter, cursor: number, signal?: AbortSignal) =>
  request<BookingPage>('GET', '/v1/me/bookings', { auth: 'required', signal, query: { filter, cursor, limit: PAGE } });

// ---- find players -----------------------------------------------------------
export const PAGE = 10;
/** Public: guests get the list too, without names or photos. 20 is the most a page can hold. */
export const getMatches = (p: { type: MatchType; day?: DayKey; lat?: number; lng?: number }, cursor: number, signal?: AbortSignal) =>
  request<Page<Match>>('GET', '/v1/matches', {
    auth: 'optional',
    signal,
    query: { lat: p.lat, lng: p.lng, nearby: p.lat !== undefined ? 'true' : undefined, day: p.day, type: p.type, cursor, limit: 20 },
  });
export const getMatch = (id: string, signal?: AbortSignal) => request<Match>('GET', `/v1/matches/${enc(id)}`, { auth: 'optional', signal });
/** The UI only allows this after the organiser agrees to share their number (sharePhone). */
export type CreateMatchInput = {
  bookingId: string;
  title?: string;
  level: MatchLevel;
  contactPhone?: string;
  /** Default 'players' (needs openSpots). 'opponent' needs teamName; opponentPercent defaults to 50. */
  type?: MatchType;
  openSpots?: number;
  teamName?: string;
  opponentPercent?: 50 | 40 | 30;
};
export const createMatch = (b: CreateMatchInput, idempotencyKey?: string) =>
  request<Match>('POST', '/v1/matches', { auth: 'required', body: { ...b, sharePhone: true }, idempotencyKey });
export const getMatchManage = (id: string, signal?: AbortSignal) =>
  request<MatchManage>('GET', `/v1/matches/${enc(id)}/manage`, { auth: 'required', signal });
export const updateMatch = (id: string, patch: { title?: string; paused?: boolean }) =>
  request<MatchManage>('PATCH', `/v1/matches/${enc(id)}`, { auth: 'required', body: patch });
export const decideRequest = (id: string, userId: string, accept: boolean) =>
  request<MatchManage>('POST', `/v1/matches/${enc(id)}/requests/${enc(userId)}/${accept ? 'accept' : 'decline'}`, { auth: 'required' });
export const getJoinedMatches = (signal?: AbortSignal) => request<Match[]>('GET', '/v1/matches/joined', { auth: 'required', signal });
export const getMyMatches = (signal?: AbortSignal) => request<MyMatches>('GET', '/v1/matches/mine', { auth: 'required', signal });
/** The UI only allows this after the player agrees to share their number (sharePhone). */
/** Opponent posts: send `teamName` and `teamSize` (spots is always 1, the team). */
export type JoinMatchInput = { position: MatchPosition; level: MatchLevel; spots: number; contactPhone?: string; teamName?: string; teamSize?: number };
export const joinMatch = (id: string, b: JoinMatchInput, idempotencyKey?: string) =>
  request<Match>('POST', `/v1/matches/${enc(id)}/join`, { auth: 'required', body: { ...b, sharePhone: true }, idempotencyKey });
export const leaveMatch = (id: string) => request<Match>('DELETE', `/v1/matches/${enc(id)}/join`, { auth: 'required' });
/** Already in the squad: ask the organiser for `spots` more (they accept or decline like a new request). */
export const askMoreSpots = (id: string, spots: number) => request<Match>('POST', `/v1/matches/${enc(id)}/more`, { auth: 'required', body: { spots } });
export const cancelMoreSpots = (id: string) => request<Match>('DELETE', `/v1/matches/${enc(id)}/more`, { auth: 'required' });
/** Pay your share of a match you were accepted into (bKash, like a booking). */
export const startSharePayment = (id: string, idempotencyKey: string, returnUrl?: string) =>
  request<{ paymentId: string; checkoutUrl: string | null }>('POST', `/v1/matches/${enc(id)}/pay`, {
    auth: 'required',
    body: { returnUrl },
    idempotencyKey,
    timeoutMs: 30_000,
  });

// ---- requests without a booking (open challenges) ------------------------------
export const getChallenges = (p: { day?: DayKey; lat?: number; lng?: number }, cursor: number, signal?: AbortSignal) =>
  request<Page<Challenge>>('GET', '/v1/challenges', {
    auth: 'optional',
    signal,
    query: { lat: p.lat, lng: p.lng, nearby: p.lat !== undefined ? 'true' : undefined, day: p.day, cursor, limit: 20 },
  });
export const getChallenge = (id: string, signal?: AbortSignal) => request<Challenge>('GET', `/v1/challenges/${enc(id)}`, { auth: 'optional', signal });
export const getMyChallenges = (signal?: AbortSignal) => request<Challenge[]>('GET', '/v1/challenges/mine', { auth: 'required', signal });
export const getAnsweredChallenges = (signal?: AbortSignal) => request<Challenge[]>('GET', '/v1/challenges/answered', { auth: 'required', signal });
/** The host's list of teams that challenged. */
export const getChallengeAnswers = (id: string, signal?: AbortSignal) =>
  request<Challenge & { answers: ChallengeAnswer[] }>('GET', `/v1/challenges/${enc(id)}/answers`, { auth: 'required', signal });
/** The UI only sends these after the person agrees to share their number (sharePhone). */
export type OpenChallengeInput = {
  venueId: string;
  day: DayKey;
  from: number;
  to: number;
  sport: Sport;
  format: string;
  level: MatchLevel;
  teamName: string;
  opponentPercent: 50 | 0;
  contactPhone?: string;
};
export const openChallenge = (b: OpenChallengeInput, idempotencyKey: string) =>
  request<Challenge>('POST', '/v1/challenges', { auth: 'required', body: { ...b, sharePhone: true }, idempotencyKey });
export const cancelChallenge = (id: string) => request<Challenge>('DELETE', `/v1/challenges/${enc(id)}`, { auth: 'required' });
export type ChallengeInput = { teamName: string; teamSize: number; level: MatchLevel; contactPhone?: string };
export const answerChallenge = (id: string, b: ChallengeInput, idempotencyKey: string) =>
  request<Challenge>('POST', `/v1/challenges/${enc(id)}/answer`, { auth: 'required', body: { ...b, sharePhone: true }, idempotencyKey });
/** Take your challenge back; once accepted it means your team can't play any more. */
export const withdrawChallenge = (id: string) => request<Challenge>('DELETE', `/v1/challenges/${enc(id)}/answer`, { auth: 'required' });
export const decideChallenge = (id: string, userId: string, accept: boolean) =>
  request<Challenge & { answers: ChallengeAnswer[] }>('POST', `/v1/challenges/${enc(id)}/answers/${enc(userId)}/${accept ? 'accept' : 'decline'}`, {
    auth: 'required',
  });
/** Link the session the host booked: the request becomes a booked opponent game. */
export const linkChallenge = (id: string, bookingId: string) =>
  request<{ challenge: Challenge; matchId: string }>('POST', `/v1/challenges/${enc(id)}/booking`, { auth: 'required', body: { bookingId } });

/** Host a game: find a turf by name, area or turf ID (never the whole list; suggestions aren't wanted here). */
export const searchTurfs = (p: { lat: number; lng: number; q: string }, signal?: AbortSignal) =>
  request<ExploreResult>('GET', '/v1/venues/explore', { auth: 'optional', signal, query: { lat: p.lat, lng: p.lng, q: p.q, radius: 50, limit: 8 } });

export const getBooking = (id: string, signal?: AbortSignal) =>
  request<Booking>('GET', `/v1/bookings/${enc(id)}`, { auth: 'required', signal });

export const cancelBooking = (id: string) => request<{ ok: true }>('POST', `/v1/bookings/${enc(id)}/cancel`, { auth: 'required' });

export const getNotifications = (signal?: AbortSignal) =>
  request<NotificationItem[]>('GET', '/v1/me/notifications', { auth: 'required', signal });
/** Marks every notification read (when the list is opened). */
export const markNotificationsRead = () => request<{ ok: true; marked: number }>('POST', '/v1/me/notifications/read', { auth: 'required', body: {} });

/** Notifications a page at a time, newest first. `before`: the last item's cursor from the previous page. */
export const NOTIFICATION_PAGE = 10;
export const getNotificationPage = (before: string | undefined, signal?: AbortSignal) =>
  request<NotificationItem[]>(
    'GET',
    `/v1/me/notifications?limit=${NOTIFICATION_PAGE}${before ? `&before=${encodeURIComponent(before)}` : ''}`,
    { auth: 'required', signal },
  );

export const getRequests = (signal?: AbortSignal) => request<PlayerRequest[]>('GET', '/v1/me/requests', { auth: 'required', signal });

// ---- photos (Cloudflare R2) ---------------------------------------------------
export const requestUpload = (b: { purpose: 'avatar'; contentType: 'image/webp' | 'image/jpeg' | 'image/png'; size: number }) =>
  request<UploadTicket>('POST', '/v1/uploads', { auth: 'required', body: b });
export const setAvatar = (key: string) => request<User>('PUT', '/v1/me/avatar', { auth: 'required', body: { key } });
export const removeAvatar = () => request<User>('DELETE', '/v1/me/avatar', { auth: 'required' });

// ---- saved locations --------------------------------------------------------
export const getPlaces = (signal?: AbortSignal) => request<SavedPlace[]>('GET', '/v1/me/places', { auth: 'required', signal });
export const createPlace = (p: SavedPlaceInput) => request<SavedPlace>('POST', '/v1/me/places', { auth: 'required', body: p });
export const updatePlace = (id: string, p: SavedPlaceInput) =>
  request<SavedPlace>('PUT', `/v1/me/places/${enc(id)}`, { auth: 'required', body: p });
export const deletePlace = (id: string) => request<{ ok: true }>('DELETE', `/v1/me/places/${enc(id)}`, { auth: 'required' });

export type ExploreLike = ExploreResult;

// ── Account: settings, devices, deletion ────────────────────────────────
export type Settings = { notifications: boolean };
export type DeviceSession = { id: string; device: string; lastActive: number; current: boolean };
export const getSettings = (signal?: AbortSignal) => request<Settings>('GET', '/v1/me/settings', { auth: 'required', signal });
export const updateSettings = (patch: Partial<Settings>) => request<Settings>('PUT', '/v1/me/settings', { auth: 'required', body: patch });
export const getSessions = (signal?: AbortSignal) => request<DeviceSession[]>('GET', '/v1/me/sessions', { auth: 'required', signal });
export const revokeSession = (id: string) => request<{ ok: true }>('DELETE', `/v1/me/sessions/${enc(id)}`, { auth: 'required' });
export const revokeOtherSessions = () => request<{ signedOut: number }>('POST', '/v1/me/sessions/revoke-others', { auth: 'required', body: {} });
/** Name and (players) mobile number, saved together. */
export const updateProfile = (b: { name: string; phone?: string }) => request<User>('PATCH', '/v1/me', { auth: 'required', body: b });

/** Sensitive changes (phone number, deleting the account) need a fresh code from the account email. */
export const confirmStart = () => request<CodeTicket>('POST', '/v1/me/confirm/start', { auth: 'required', body: {} });
export const confirmResend = (ticket: string) => request<CodeSent>('POST', '/v1/me/confirm/resend', { auth: 'required', body: { ticket } });
export const changePhone = (phone: string, ticket: string, code: string) =>
  request<User>('POST', '/v1/me/phone', { auth: 'required', body: { phone, ticket, code } });
export const deleteAccount = (ticket: string, code: string) => request<{ deleted: true }>('POST', '/v1/me/delete', { auth: 'required', body: { ticket, code } });
