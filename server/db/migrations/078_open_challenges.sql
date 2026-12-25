-- Find an opponent without a booking ("open challenges").
-- A captain names a turf, a day, a time range (when they're free) and a match size, and asks for an opponent team before booking
-- anything. Teams challenge; the host accepts one; the host then books a session inside the range
-- and links it, which turns the request into a normal opponent game (player_requests, type
-- 'opponent') with the accepted team already confirmed. Nothing is paid in the app: the other
-- team pays its share to the host at the turf, or nothing when the host pays the whole turf.
--
-- open → matched (a team accepted) → booked (linked to a booking → a normal game)
--      ↘ cancelled (by the host)      ↘ expired (the latest kick-off in the range passed)

create table if not exists open_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  venue_id text not null references venues(id) on delete cascade,
  day date not null,
  -- The range the team can play in, minutes after the day's local midnight (past 1440 = after midnight).
  from_min int not null check (from_min >= 0 and from_min < 2880),
  to_min int not null check (to_min > from_min and to_min <= 2880),
  -- The last kick-off: an hour before the range ends (the range is when the team is free, not the turf's sessions).
  last_start_min int not null check (last_start_min >= from_min and last_start_min < to_min),
  format text not null,
  level text not null check (level in ('casual', 'regular', 'competitive')),
  team_name text not null check (length(team_name) between 2 and 40),
  -- The other team's share of the turf once booked: 50 = half, 0 = the host pays it all.
  opponent_percent int not null default 50 check (opponent_percent in (0, 50)),
  contact_phone text,
  phone_consent_at timestamptz,
  status text not null default 'open' check (status in ('open', 'matched', 'booked', 'cancelled', 'expired')),
  -- Once booked: the opponent game it became.
  match_id uuid references player_requests(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists open_challenges_feed_idx on open_challenges (day, last_start_min) where status = 'open';
create index if not exists open_challenges_user_idx on open_challenges (user_id, day desc);
-- One live request per host, turf and day.
create unique index if not exists open_challenges_one_per_day on open_challenges (user_id, venue_id, day) where status in ('open', 'matched');
alter table open_challenges enable row level security;

-- A team's challenge on an open request (the person is its captain).
create table if not exists open_challenge_answers (
  challenge_id uuid not null references open_challenges(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  team_name text not null check (length(team_name) between 2 and 40),
  team_size int not null check (team_size between 1 and 15),
  level text not null check (level in ('casual', 'regular', 'competitive')),
  contact_phone text,
  phone_consent_at timestamptz,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'withdrawn')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  primary key (challenge_id, user_id)
);
create index if not exists open_challenge_answers_user_idx on open_challenge_answers (user_id, created_at desc);
alter table open_challenge_answers enable row level security;

-- A request linked to a booking becomes an opponent game; "the host pays" means the other team's share is 0.
alter table player_requests drop constraint if exists player_requests_opponent_percent_check;
alter table player_requests add constraint player_requests_opponent_percent_check check (opponent_percent between 0 and 90);
