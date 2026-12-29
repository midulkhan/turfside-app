import type { Poisha, StartingPrice } from '@/lib/money';
import type { DayKey } from '@/lib/time';

/**
 * API contracts — these mirror the TurfSides server responses (server/src).
 * The app never sends prices or totals to the server — only ids — and never
 * treats anything other than a server-verified payment as a confirmed booking.
 */
export type PitchFormat = '5-a-side' | '6-a-side' | '7-a-side';
/** What a turf can be booked for. Older servers don't send `sports`: treat that as ['football']. */
export type Sport = 'football' | 'cricket' | 'badminton';

export type VenueSummary = {
  id: string;
  name: string;
  area: string;
  city: string;
  distanceKm: number | null;
  rating: number;
  reviewCount: number;
  formats: PitchFormat[];
  /** Missing on older servers: football only. */
  sports?: Sport[];
  floodlit: boolean;
  /** Per hour. Kept for older builds; use `startingPrice` (via startingPriceOf). */
  hourlyFrom: Poisha;
  /** The cheapest bookable in the next 7 days; per session for custom-session turfs. Older servers omit it. */
  startingPrice?: StartingPrice | null;
  availableToday: boolean;
  photo: string | null; // absolute URL served by the API
  isSaved: boolean;
  /** The owner paused new bookings (missing from older APIs = not paused). */
  bookingPaused?: boolean;
  /** The turf's ID, "TS-5741" (null for turfs without one). */
  ref?: string | null;
};

export type VenueDetail = VenueSummary & {
  /** When the server built this copy; changes whenever the owner saves the turf. */
  version?: number;
  address: string;
  latitude: number;
  longitude: number;
  photos: (string | null)[];
  amenities: string[];
  rules: string[];
  about: string;
  shortAddress: string;
  openingHours: string;
  sessionLengthMin: number;
  cancellationPolicy: string;
  /** Set while the owner has paused bookings: why, in the owner's words. */
  bookingNotice?: string | null;
  /** The owner's Google Maps link for the turf (exact place). Open it for directions when set. */
  mapUrl?: string | null;
  /** "TS-5356": the turf's public reference number. Older servers omit it. */
  ref?: string | null;
  /** turfsides.com/FDJV346: the turf's share link (opens the app when installed). */
  shareUrl?: string | null;
  shortCode?: string | null;
  /** The owner's running offers; slot prices are already after them. Older servers omit it. */
  offers?: TurfOffer[];
  /** Part payment: what a player pays in the app per slot (rest at the turf). Null/absent = full payment only. */
  partPayment?: { perSlot: Poisha } | null;
};

/** `weekdays`: 0 = Sunday … 6 = Saturday, null = every day. `from`/`to`: minutes, null = all day. */
export type TurfOffer = { name: string; percent: number; weekdays: number[] | null; from: number | null; to: number | null; startsOn: DayKey | null; endsOn: DayKey | null };
/** A turf's live promo code. `value`: percent (kind 'percent') or poisha off (kind 'amount'). */
export type TurfPromo = { code: string; kind: 'percent' | 'amount'; value: number; minSpend: Poisha | null; endsOn: DayKey | null; perPlayer: number };
/** Live (never cached): the turf's promo codes and the extras it sells. */
export type VenueDeals = { promos: TurfPromo[]; extras: { name: string; price: Poisha }[] };

/** reply: the turf's answer to the review, if they wrote one. */
export type ReviewReply = { text: string; at: number };
export type Review = { id: string; author: string; rating: number; at: number; text: string; reply?: ReviewReply | null };
export type ReportReason = 'abuse' | 'spam' | 'false' | 'other';
/** `canReview`: signed in, played here, not reviewed yet. `mine`: your own review (final once posted). */
export type MyReview = { id: string; rating: number; text: string; at: number; reply?: ReviewReply | null };
export type ReviewSummary = {
  average: number;
  count: number;
  histogram: Record<1 | 2 | 3 | 4 | 5, number>;
  items: Review[];
  canReview?: boolean;
  mine?: MyReview | null;
};

/** held = another player is checking out (up to 5 min); mine = your own hold, resumable via holdId. */
export type SlotStatus = 'available' | 'booked' | 'blocked' | 'held' | 'mine';
/** A booked slot whose organiser is recruiting players: `spotsLeft` free to request. */
/** `opponent`: the organiser is looking for a whole opposing team (not single players). */
export type SlotSquad = { id: string; spotsLeft: number; host?: boolean; opponent?: boolean };
/** `offer`: the turf's automatic discount on this time (price is already after it; `was` is before). */
export type Slot = { id: string; start: number; end: number; price: Poisha; status: SlotStatus; holdId?: string; squad?: SlotSquad; offer?: { percent: number; was: Poisha } };
/** `turfVersion`: the turf's current details version (see VenueDetail.version). */
export type DaySlots = { venueId: string; day: DayKey; slots: Slot[]; fetchedAt: number; turfVersion?: number };

export type QuoteLine = { label: string; detail?: string; amount: Poisha };
export type Hold = {
  holdId: string;
  expiresAt: number;
  venue: Pick<VenueDetail, 'id' | 'name' | 'area' | 'city' | 'photo' | 'formats' | 'sports'>;
  /** Every slot in this order (one turf, possibly several days). Older servers omit it. */
  slots?: { id: string; day: DayKey; start: number; end: number; price?: Poisha }[];
  /** First slot (kept for older code paths). */
  day: DayKey;
  start: number;
  end: number;
  lines: QuoteLine[];
  total: Poisha;
  /** "Partial payment" at checkout: the turf's amount per slot now (`now`), the rest at the turf. Older servers omit it. */
  partial?: { available: boolean; perSlot: Poisha; now: Poisha; atTurf: Poisha };
  cancellationPolicy: string;
  /** The turf's promo code on the cart and what it takes off. Older servers omit it. */
  promo?: { code: string; discount: Poisha } | null;
  /** Extras the turf sells, and the ones in the cart. Older servers omit it. */
  addons?: { available: { id: string; name: string; price: Poisha }[]; chosen: { id: string; qty: number }[] };
};

export type BookingStatus = 'confirmed' | 'checked_in' | 'completed' | 'cancelled';
/** Another ticket bought in the same payment. */
export type OtherTicket = { id: string; code: string; day: DayKey; start: number; end: number; status: BookingStatus };

export type Booking = {
  id: string;
  code: string; // human code shown at reception
  venue: Pick<VenueDetail, 'id' | 'name' | 'area' | 'city' | 'photo' | 'formats' | 'sports' | 'latitude' | 'longitude'>;
  day: DayKey;
  start: number;
  end: number;
  /** Paid toward the turf's price (no service fee). */
  amountPaid: Poisha;
  /** The service fee paid with it, and everything paid (as on the receipt and email); older servers omit them. */
  serviceFee?: Poisha;
  totalPaid?: Poisha;
  /** The ticket's full price, and what's left to pay at the turf (partial payment; older servers omit them). */
  total?: Poisha;
  dueAtVenue?: Poisha;
  payMode?: 'full' | 'partial';
  method: 'bKash';
  status: BookingStatus;
  /** Opaque signed token issued by the server; the QR encodes this, never raw ids. */
  passToken: string;
  /** Open spots posted on this booking (detail only). */
  matchId?: string | null;
  /** Booked slots this ticket covers: every slot bought together is one ticket (one QR). */
  slotCount?: number;
  /** The ticket's times, one per run of back-to-back slots (day/start/end are the first). Older servers omit it. */
  times?: { day: DayKey; start: number; end: number }[];
  /** Other tickets from the same payment (slots that weren't back to back). */
  otherTickets?: OtherTicket[];
  /** The customer's note to the turf, added at checkout. */
  note?: string | null;
};
export type BookingFilter = 'all' | 'open' | 'closed';
export type BookingPage = { items: Booking[]; next: Booking | null; nextCursor: number | null };

export type ExploreParams = {
  lat: number;
  lng: number;
  day: DayKey;
  format: PitchFormat | 'any';
  /** Only turfs offering this sport. Older servers ignore it. */
  sport?: Sport | 'any';
  floodlitOnly?: boolean;
  query?: string;
  /** Fixed search radius from the distance slider (km). */
  radiusKm?: number;
  /** false = no location chosen yet: popular turfs, no distances. Older servers ignore it. */
  located?: boolean;
};

/** Turfs to show when there are few or no results. more = what was asked for, further away; other = other sports or sizes. */
export type SuggestedGroup = { kind: 'more' | 'other'; items: VenueSummary[] };

/** "Play there again": a turf you've played at and its next free times near your usual hour. */
export type PlayAgainItem = {
  venue: { id: string; name: string; area: string; photo: string | null };
  lastPlayed: { day: DayKey; start: number };
  times: { id: string; day: DayKey; start: number; end: number; price: Poisha; offer?: { percent: number; was: Poisha } }[];
};

export type ExploreResult = {
  radiusKm: number;
  near: VenueSummary[]; // within the first radius step
  further: VenueSummary[];
  /** Paged requests only: where the next page starts (null = no more). */
  nextCursor?: number | null;
  total?: number;
  /** First page only, when there are few or no results. Older servers omit it. */
  suggested?: SuggestedGroup[];
};

export type User = { id: string; name: string; phone: string; email?: string; roles: ('player' | 'owner')[]; avatarUrl?: string | null };

export type NotificationItem = {
  id: string;
  title: string;
  body: string;
  at: number;
  kind: 'booking' | 'payment' | 'promo' | 'match';
  read: boolean;
  /** Where tapping it should go (e.g. { type: 'match_accepted', matchId }). */
  data?: { type?: string; matchId?: string; challengeId?: string; kind?: string; venueId?: string; day?: string };
  /** Paging position: pass the last item's cursor as `before` to get the next page. */
  cursor?: string;
};

// ---- find players -----------------------------------------------------------
export type MatchLevel = 'casual' | 'regular' | 'competitive';
export type MatchPosition = 'any' | 'goalkeeper' | 'defender' | 'midfielder' | 'forward';
/** The viewer's relation to a match. */
export type MatchMine = 'owner' | 'none' | 'pending' | 'accepted' | 'paid' | 'declined' | 'withdrawn' | 'expired';

/** Open spots on a booking the organiser has already paid for. Prices are set by the server. */
export type Match = {
  id: string;
  title: string;
  level: MatchLevel;
  /** football for games posted from a booking (older servers omit it). */
  sport?: Sport;
  format: string;
  status: 'open' | 'paused' | 'full' | 'closed' | 'cancelled';
  venue: { id: string; name: string; area: string; photo: string | null; city?: string; latitude?: number | null; longitude?: number | null };
  /** turfsides.com/K7QM2XP: this request's share link (older servers: absent). */
  shareUrl?: string | null;
  day: DayKey;
  start: number;
  end: number;
  playersTotal: number;
  playersIn: number;
  openSpots: number;
  /** Spots still free for new requests (open minus paid minus reserved). */
  spotsLeft: number;
  /** Price per player (poisha). */
  share: Poisha;
  faces: { name: string; avatar: string | null }[];
  moreCount: number;
  my: MatchMine;
  /** Spots the viewer asked for / holds / paid for (1 = just them). */
  mySpots?: number;
  /** Confirmed players: more spots they asked the organiser for, not answered yet (0 or absent = none). */
  myExtraSpots?: number;
  /** Accepted, not yet paid: pay before this (ms). */
  payBy: number | null;
  /** When the next held (unpaid) spot is released back to everyone (ms). */
  reservedUntil?: number | null;
  /** Paid players only: the organiser's entry pass (same code and QR as their ticket). */
  pass?: { code: string; passToken: string } | null;
  /** Paid players only: the organiser's contact (they agreed when opening spots). */
  host?: { name: string; phone: string };
  /** 'players': open spots for individuals. 'opponent': looking for one whole team. Older servers omit it. */
  type?: MatchType;
  /** Opponent posts: the host's team name. */
  teamName?: string;
  /** Opponent posts: the share of the turf the opposing team pays (percent). */
  opponentPercent?: number;
  /** Opponent posts: the team that paid and will play (null until then). */
  opponent?: { teamName: string; size: number | null } | null;
};
export type MatchType = 'players' | 'opponent';
/** On opponent posts the person is the captain of `teamName` (`teamSize` players). */
export type MatchPerson = {
  userId: string;
  name: string;
  avatar: string | null;
  position: MatchPosition;
  level: MatchLevel;
  games: number;
  spots?: number;
  teamName?: string;
  teamSize?: number | null;
  /** In `requests`: a squad member asking for `spots` MORE (they have `currentSpots` already). */
  more?: boolean;
  currentSpots?: number;
};
export type MatchManage = Match & {
  booking: { id: string; code: string };
  requests: MatchPerson[];
  /** `phone`: only for players who have paid (and agreed to share it); never shown to other players. */
  squad: (MatchPerson & { paid: boolean; payBy: number | null; phone?: string })[];
};
/** Find players (organiser): your matches, and paid bookings that could still take players. */
export type MyMatches = {
  matches: Match[];
  bookings: { id: string; venue: { id: string; name: string; area: string; photo: string | null }; format: string; day: DayKey; start: number; end: number; amountPaid: Poisha }[];
};
/**
 * An opponent request without a booking yet ("open challenge"): a turf, a day and the time the host's
 * team is free. It becomes a booked opponent game (`matchId`) once the host accepts a team and books.
 */
export type Challenge = {
  id: string;
  kind: 'challenge';
  status: 'open' | 'matched' | 'booked' | 'cancelled' | 'expired';
  venue: { id: string; name: string; area: string; city: string; photo: string | null; latitude: number | null; longitude: number | null };
  day: DayKey;
  from: number;
  to: number;
  /** The latest kick-off in the range. */
  lastStart: number;
  sessions: { start: number; end: number }[];
  sport: Sport;
  format: string;
  level: MatchLevel;
  teamName: string;
  /** 50 = the other team pays half the turf, 0 = the host pays it all. */
  opponentPercent: number;
  playersTotal: number;
  teamSizeMax: number;
  /** Guests get "Host" and no photo. `phone`: only once the host has accepted your team. */
  host: { name: string; avatar: string | null; phone?: string };
  /** New challenges close at this time (ms). */
  closesAt: number;
  open: boolean;
  my: 'owner' | 'none' | 'pending' | 'accepted' | 'declined' | 'withdrawn';
  /** Host only. */
  pendingCount?: number;
  /** Host and the accepted captain only. */
  opponent: { teamName: string; size: number | null; captain: string; phone?: string } | null;
  matchId: string | null;
};
export type ChallengeAnswer = {
  userId: string;
  captain: string;
  avatar: string | null;
  teamName: string;
  teamSize: number;
  level: MatchLevel;
  status: 'pending' | 'accepted';
  at: number;
  phone?: string;
};

export type Page<T> = { items: T[]; nextCursor: number | null };

export type ApiErrorCode =
  | 'slot_taken'
  | 'hold_expired'
  | 'payment_failed'
  | 'not_found'
  | 'invalid'
  | 'network'
  | 'unauthorized'
  | 'forbidden'
  | 'conflict'
  | 'rate_limited'
  | 'not_configured'
  | 'upgrade_required'
  | 'internal';

export class ApiError extends Error {
  constructor(
    public code: ApiErrorCode,
    message: string,
    /** The form field it's about (e.g. 'email'), when the server says. */
    public field?: string,
  ) {
    super(message);
  }
}

/** "Find players" request posted on a booking, or one the user asked to join. */
export type PlayerRequest = {
  id: string;
  kind: 'posted' | 'joined';
  venueName: string;
  area: string;
  day: DayKey;
  start: number;
  end: number;
  spotsTotal: number;
  spotsFilled: number;
  sharePerPlayer: Poisha;
  /** The post's own status (posted) or where you stand (joined). */
  status: 'open' | 'paused' | 'full' | 'closed' | 'cancelled' | 'pending' | 'accepted' | 'paid' | 'declined' | 'withdrawn' | 'expired';
};

/** Returned by sign-in and sign-up code verification, and by token refresh. */
export type AuthResult = { user: User; accessToken: string; refreshToken: string };

/** Returned when the server texts a code. `devCode` is only sent by non-production servers. */
/** A code went out: where (email via Sender, SMS) and, for email, the masked address. */
/**
 * A 6-digit code went to an inbox. `email` is masked ("mi****@gmail.com"). `ticket` is the random
 * proof that this device asked for it: kept in memory only, sent back with the code, never stored.
 * `devCode` only ever comes from test servers.
 */
export type CodeSent = { sent: true; email: string; expiresIn: number; resendIn: number; devCode?: string };
export type CodeTicket = CodeSent & { ticket: string };

export type AppConfig = {
  paymentsEnabled: boolean;
  horizonDays: number;
  horizonEnd: DayKey;
  realtime: { url: string; anonKey: string; table: string; matchTable?: string } | null;
};

/** A location the player saved ("Home", "Work", …). Coordinates are rounded to ~100 m. */
export type SavedPlace = {
  id: string;
  label: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  createdAt: number;
};
export type SavedPlaceInput = Omit<SavedPlace, 'id' | 'createdAt'>;

/** A short-lived signed upload to Cloudflare R2. Send exactly these headers with the PUT. */
export type UploadTicket = { key: string; uploadUrl: string; headers: Record<string, string>; expiresAt: number };
