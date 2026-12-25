-- Which sport a game is for: football, cricket or badminton. Requests without a booking pick it
-- (from the turf's sports); the game a linked booking creates keeps it. Everything before this is football.
alter table open_challenges add column if not exists sport text not null default 'football';
alter table open_challenges drop constraint if exists open_challenges_sport_check;
alter table open_challenges add constraint open_challenges_sport_check check (sport in ('football', 'cricket', 'badminton'));
alter table player_requests add column if not exists sport text not null default 'football';
alter table player_requests drop constraint if exists player_requests_sport_check;
alter table player_requests add constraint player_requests_sport_check check (sport in ('football', 'cricket', 'badminton'));
