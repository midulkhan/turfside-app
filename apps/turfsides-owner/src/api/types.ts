/**
 * Shapes of the TurfSides owner API (copied from the owner dashboard's lib/types.ts).
 * Owner endpoints return taka; earnings, payouts and pass scanning return integer poisha.
 * Session times are minutes after the turf day's Dhaka midnight (can pass 1440).
 */

export type ApiErrorCode =
  | 'invalid'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'slot_taken'
  | 'payment_failed'
  | 'hold_expired'
  | 'rate_limited'
  | 'not_configured'
  | 'internal'
  | 'network';

export class ApiError extends Error {
  constructor(
    public code: ApiErrorCode,
    message: string,
    public field?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export type Weekday = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat';

export type User = { id: string; name: string; phone: string; email?: string; roles: string[]; avatarUrl: string | null };
export type Session = { user: User; accessToken: string; refreshToken: string };
export type LoginResult = Session | { otpRequired: true; challenge: string; channel?: string; to?: string; devCode?: string };

export type Format = '5-a-side' | '6-a-side' | '7-a-side';
/** What a turf can be booked for (one or more). */
export type Sport = 'football' | 'cricket' | 'badminton';

export type CustomSlotIn = { start: string; end: string; price?: number | null };
/** A time-of-day price: its own session on those days (prices per slot). */
export type PriceBand = { from: string; to: string; hourly: number; days: Weekday[] };
/** A named list of custom sessions; live sets are what players book (one per weekday). */
export type SessionSet = { id: string; name: string; live: boolean; days: Weekday[]; slots: CustomSlotIn[] };

/** Everything the turf editor saves (POST/PUT /v1/owner/venues). Prices in taka. */
export type VenueInput = {
  name: string;
  area: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  mapUrl?: string;
  formats: Format[];
  /** Left out = unchanged (football on a new turf). Older servers don't send it. */
  sports?: Sport[];
  floodlit: boolean;
  amenities: string[];
  rules: string[];
  about: string;
  cancellationPolicy?: string;
  schedule: { opens: string; closes: string; sessionMinutes: number; breakMinutes: number };
  pricing: { hourly: number; per?: 'hour' | 'slot'; byWeekday: Partial<Record<Weekday, number>>; specialDates: Record<string, number> };
  photos: string[];
  status: 'draft' | 'published';
  slots: { mode: 'fixed' | 'custom'; custom: CustomSlotIn[] };
  priceBands: PriceBand[];
  /** Left out = unchanged (the server re-checks the sets whenever they are sent). */
  sessionSets?: SessionSet[];
};

export type Venue = Omit<VenueInput, 'status' | 'sessionSets' | 'slots' | 'priceBands'> & {
  id: string;
  locationSource?: 'link' | null;
  status: 'draft' | 'pending' | 'published' | 'suspended';
  /** Has ever been live or taken a booking (newer servers): can be unpublished, never deleted. */
  everPublished?: boolean;
  /** When the owner deleted it (it's archived, with every record kept). */
  archivedAt?: string | null;
  rating: number;
  reviewCount: number;
  cancellationPolicy: string;
  slots?: { mode: 'fixed' | 'custom'; custom: CustomSlotIn[] };
  priceBands?: PriceBand[];
  sessionSets?: SessionSet[];
  bookingPaused?: boolean;
  bookingNotice?: string | null;
  /** Part payment at checkout: players pay `perSlot` taka per slot now, the rest at the turf. Older servers omit it. */
  advance?: { enabled: boolean; perSlot: number };
  ref?: string;
  shortCode?: string;
  shareUrl?: string;
};

export type Customer = { name: string; phone: string | null; email?: string | null; guest: boolean };
export type BookingStatus = 'confirmed' | 'checked_in' | 'completed' | 'cancelled' | 'held' | 'pending' | 'expired';
export type BookingTicket = {
  code: string;
  status: BookingStatus;
  url: string;
  email: string | null;
  pass: string | null;
  qrSvg: string | null;
};

export type Booking = {
  /** One booking only (GET /v1/owner/bookings/:id): what a cancel now refunds (taka); null = nothing paid in the app. */
  refundIfCancelled?: { amount: number; whole: boolean } | null;
  id: string;
  code: string;
  venue: { id: string; name: string };
  day: string;
  start: number;
  end: number;
  status: BookingStatus;
  /** 'web' = booked on the player website; 'app'/'link' = the phone app. */
  source: 'app' | 'link' | 'walkin' | 'web';
  amount: number;
  payment?: { mode: 'full' | 'partial'; paidOnline: number; dueAtVenue: number };
  customer: Customer;
  note: string | null;
  orderId: string | null;
  /** Every time on this booking's ticket (back-to-back slots merged); day/start/end are the first. */
  times?: { day: string; start: number; end: number }[];
  /** Every slot on the ticket. */
  slotIds?: string[];
  createdAt: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
  checkedInAt: string | null;
  /** Set when this is one week of a regular weekly booking. */
  series?: BookingSeries | null;
  /** App bookings: extras bought with it, and the promo code used (taka). */
  addons?: { name: string; qty: number; price: number }[];
  promo?: { code: string; discount: number } | null;
  /** An automatic discount (offer) on it: the percent and the taka it took off. */
  offer?: { percent: number; discount: number } | null;
  /** Walk-ins: the ticket's price, what's been paid at the counter, and what's still due (taka). */
  balance?: { total: number; paid: number; due: number } | null;
  earning?: {
    price: number;
    commission: number;
    youGet: number;
    commissionPercent: number;
    status: 'pending' | 'paid' | 'refunded';
    paidAt: string | null;
  } | null;
};
export type BookingPage = { items: Booking[]; total: number; nextCursor: number | null };

export type BookingFilter = {
  venueId?: string;
  from?: string;
  to?: string;
  status?: 'all' | 'upcoming' | 'confirmed' | 'checked_in' | 'completed' | 'cancelled';
  /** 'app' = every online booking; 'mobile' = phone app only; 'web' = website only. */
  source?: 'all' | 'app' | 'mobile' | 'web' | 'walkin';
  q?: string;
  /** One customer's bookings (their key from the customers list). */
  customer?: string;
  sort?: 'day_asc' | 'day_desc' | 'created_desc';
  cursor?: number;
  limit?: number;
};

export type DaySession = {
  kind?: 'booking' | 'session';
  start: number;
  end: number;
  price: number;
  status: 'available' | 'held' | 'booked' | 'checked_in' | 'blocked';
  past: boolean;
  booking: Booking | null;
  block: { id: string; reason: string | null; kind: string; tournamentId: string | null } | null;
  bookedFor?: string | null;
  covers?: { start: number; end: number }[];
  /** Booked rows: players waiting to hear if it frees up. */
  waiting?: number;
  /** Held rows (newer servers): when the player's checkout hold runs out, epoch ms. */
  heldUntil?: number;
};
export type DaySheet = {
  venue: { id: string; name: string; status: string };
  day: string;
  sessions: DaySession[];
  summary: { total: number; booked: number; bookedHours?: number; held?: number; blocked: number; available: number; revenue: number };
};

export type Totals = {
  revenue: number;
  appRevenue: number;
  walkinRevenue: number;
  bookings: number;
  hours: number;
  cancelled: number;
  players: number;
  walkins: number;
  occupancy: number;
};
export type Stats = {
  range: { from: string; to: string; days: number; bucket: 'day' | 'month' };
  current: Totals;
  previous: Totals & { from: string; to: string };
  series: { key: string; revenue: number; walkinRevenue?: number; bookings: number }[];
  byHour: { hour: number; bookings: number }[];
  byWeekday: { day: number; bookings: number; revenue: number }[];
  venues: { id: string; name: string; revenue: number; bookings: number }[];
  rating: number | null;
  reviews: number;
};

export type CalendarDay = { day: string; bookings: number; revenue: number };

export type Block = {
  id: string;
  day: string;
  start: number;
  end: number;
  reason: string | null;
  kind: string;
  tournamentId: string | null;
  createdAt: string;
};
export type BlockKind = 'closed' | 'maintenance' | 'event' | 'private';

export type Review = {
  id: string;
  venue: { id: string; name: string };
  author: string;
  rating: number;
  body: string;
  createdAt: string;
  /** The turf's public reply, shown under the review in the player app. */
  reply?: { text: string; at: string } | null;
};
export type ReviewPage = { items: Review[]; distribution: { rating: number; count: number }[]; nextCursor: number | null };

export type TournamentStatus = 'draft' | 'published' | 'closed' | 'completed' | 'cancelled';
export type TournamentInput = {
  venueId: string;
  title: string;
  sport: 'football' | 'cricket';
  format: string;
  description: string;
  terms: string;
  prizes: string;
  entryFee: number;
  maxTeams: number;
  teamSize: number;
  startsOn: string;
  endsOn: string;
  startTime: string;
  endTime: string;
  registrationCloses: string | null;
  contactPhone?: string;
  coverUrl?: string | null;
  blockTurf: boolean;
  status: TournamentStatus;
};
export type Team = {
  id: string;
  name: string;
  captainName: string;
  captainPhone: string;
  players: number;
  paid: boolean;
  note: string | null;
  createdAt: string;
};
export type TeamInput = { name: string; captainName: string; captainPhone: string; players: number; paid: boolean; note?: string };
export type Tournament = Omit<TournamentInput, 'venueId'> & {
  id: string;
  venue: { id: string; name: string };
  teams: number;
  paidTeams: number;
  collected: number;
  createdAt: string;
  updatedAt: string;
  teamList?: Team[];
};

export type OwnerNotification = {
  id: string;
  /** 'turfsides': a notice from TurfSides itself (a turf approved or edited). Newer servers can add more. */
  kind: 'booking' | 'cancel' | 'review' | 'tournament' | 'turfsides';
  at: string;
  venue: { id: string; name: string };
  title: string;
  body: string;
  ref: string | null;
  unread: boolean;
};
export type Inbox = { items: OwnerNotification[]; unread: number; seenAt: string };

export type AppConfig = {
  paymentsEnabled: boolean;
  horizonDays: number;
  horizonEnd: string;
  realtime: { url: string; anonKey: string; table: string; matchTable: string } | null;
};

export type OwnerSettings = { notifications: boolean; twoFactor: boolean; hasEmail: boolean };
export type DeviceSession = { id: string; device: string; lastActive: number; current: boolean };

// ── Earnings and payouts (poisha) ─────────────────────────────────────────
export type EarningsRange = 'today' | 'month' | '1y' | 'all';
export type Payout = {
  id: string;
  status: 'paid' | 'void';
  amount: number;
  gross: number;
  commission: number;
  bookings: number;
  cutoff: string;
  paidAt: string;
  method: string;
  reference: string | null;
  note: string | null;
};
export type Earnings = {
  unit: 'poisha';
  range: EarningsRange;
  from: string;
  to: string;
  commissionPercent: number;
  sales: { bookings: number; gross: number; commission: number; net: number };
  cancelled: {
    bookings: number;
    app: { bookings: number; gross: number; commission: number; net: number };
    walkin: { bookings: number; amount: number };
    lost: number;
  };
  earnings: number;
  walkins: { bookings: number; amount: number };
  balance: {
    pending: number;
    pendingEntries: number;
    paid: number;
    payouts: number;
    nextPayoutAt: string;
    nextPayout: number;
    lastPayout: Payout | null;
  };
};
export type EarningEntry = {
  id: number;
  kind: 'sale' | 'reversal';
  booking: { id: string; code: string; day: string; start: number; end: number; customer: string | null };
  venue: { id: string; name: string };
  gross: number;
  commission: number;
  net: number;
  /** What TurfSides received for it: less than gross on a part payment (the rest was paid at the turf). */
  collected?: number;
  /** What it adds to the payout: collected − commission (older servers: use net). */
  payable?: number;
  ratePercent: number;
  occurredAt: string;
  payoutId: string | null;
  status: 'pending' | 'paid';
};
export type Paged<T> = { unit: 'poisha'; items: T[]; nextCursor: number | null };

// ── Pass scanning (poisha) ────────────────────────────────────────────────
export type PassBooking = {
  bookingId: string;
  code: string;
  status: BookingStatus;
  venueId: string;
  day: string;
  start: number;
  end: number;
  /** Every time on the booking (one QR covers them all); day/start/end = the time this scan admits. */
  times?: { day: string; start: number; end: number }[];
  paid: number;
  total: number;
  dueAtVenue: number;
  payMode: 'full' | 'partial';
  holder: { name: string; phone: string };
};
export type PassVerify = {
  ok: boolean;
  booking: PassBooking;
  ticket?: unknown;
  /** A good ticket for a later time: check-in opens an hour before (newer servers). */
  early?: { opensAt: string; message: string };
};

/** Owner, or staff working for an owner (scan, check in, walk-ins; no money or settings). */
export type PartnerRole = { role: 'owner'; owner: null } | { role: 'staff'; access?: StaffAccess; owner: { id: string; name: string } };
/** 'staff': gate and walk-ins. 'full': everything except the payout account and the staff list. */
export type StaffAccess = 'staff' | 'full';
export type StaffMember = { id: string; name: string; email: string | null; access: StaffAccess; addedAt: string; lastSignIn: string | null };

/** A regular weekly booking (a walk-in repeated every week): which week this is, of how many. */
export type BookingSeries = { id: string; week: number; weeks: number };
/** What creating a weekly booking made: how many weeks, and the weeks that were taken or closed. */
export type SeriesResult = { id: string; weeks: number; skipped: { day: string; reason: string }[] };

export type CustomerTag = 'regular' | 'vip' | 'blocked';
/** Someone who booked the owner's turfs (app or walk-in), one per phone number. */
export type CustomerSummary = {
  key: string;
  name: string;
  phone: string | null;
  email: string | null;
  app: boolean;
  bookings: number;
  cancelled: number;
  spent: number;
  firstDay: string | null;
  lastDay: string | null;
  usualStart: number | null;
  note: string;
  tag: CustomerTag | null;
};
export type CustomerPage = { items: CustomerSummary[]; total: number; nextCursor: number | null };
export type CustomerFilter = {
  venueId?: string;
  q?: string;
  sort?: 'recent' | 'bookings' | 'spent' | 'name';
  tag?: 'all' | CustomerTag;
  cursor?: number;
  limit?: number;
};

export type PayoutMethod = 'bkash' | 'nagad' | 'rocket' | 'bank';
/** Where TurfSides sends the owner's payouts. */
export type PayoutAccount = {
  method: PayoutMethod;
  accountName: string;
  accountNumber: string;
  bankName: string | null;
  branch: string | null;
  routing: string | null;
  updatedAt: string;
};
export type PayoutAccountInput = {
  method: PayoutMethod;
  accountName: string;
  accountNumber: string;
  bankName?: string;
  branch?: string;
  routing?: string;
  /** The emailed code (POST /v1/owner/me/confirm/start): needed when where the money goes changes. */
  ticket?: string;
  code?: string;
};
/** One entry in the payout account history. Numbers show their last 4 digits only. */
export type PayoutSnapshot = { method: PayoutMethod; accountName: string; last4: string; bankName: string | null; branch: string | null };
export type PayoutChange = {
  id: string;
  action: 'set' | 'changed' | 'removed';
  before: PayoutSnapshot | null;
  after: PayoutSnapshot | null;
  /** Confirmed with a code emailed to the owner. */
  confirmed: boolean;
  device: string | null;
  at: string;
};

/** A promo code players type at checkout. value: percent (1–90) or taka off. */
export type Promo = {
  id: string;
  code: string;
  kind: 'percent' | 'amount';
  value: number;
  venueIds: string[] | null;
  startsOn: string | null;
  endsOn: string | null;
  maxUses: number | null;
  perPlayer: number;
  minSpend: number | null;
  active: boolean;
  state: 'off' | 'ended' | 'scheduled' | 'used_up' | 'live';
  uses: number;
  discountGiven: number;
  sales: number;
  createdAt: string;
};
export type PromoInput = {
  code: string;
  kind: 'percent' | 'amount';
  value: number;
  venueIds: string[] | null;
  startsOn: string | null;
  endsOn: string | null;
  maxUses: number | null;
  perPlayer: number;
  minSpend: number | null;
};

/** An extra a turf sells with a booking (taka). */
export type Addon = { id: string; venueId: string; name: string; price: number; active: boolean; sort: number };

/** A day (or range) on one card (taka). Income = app "you get" + walk-in money taken. */
export type MoneySummary = {
  from: string;
  to: string;
  bookings: { app: number; walkin: number; hours: number; checkedIn: number; cancelled: number };
  app: { price: number; fee: number; youGet: number; dueAtTurf: number };
  walkin: { price: number; taken: number; due: number };
  income: number;
  days: { day: string; income: number }[];
};

/** An automatic discount (no code): percent off on chosen turfs, weekdays (0 = Sun), times and dates. */
export type Offer = {
  id: string;
  name: string;
  percent: number;
  venueIds: string[] | null;
  weekdays: number[] | null;
  from: number | null;
  to: number | null;
  startsOn: string | null;
  endsOn: string | null;
  active: boolean;
  state: 'live' | 'scheduled' | 'ended' | 'off';
  bookings: number;
  discountGiven: number;
  createdAt: string;
};
export type OfferInput = Pick<Offer, 'name' | 'percent' | 'venueIds' | 'weekdays' | 'from' | 'to' | 'startsOn' | 'endsOn'>;
