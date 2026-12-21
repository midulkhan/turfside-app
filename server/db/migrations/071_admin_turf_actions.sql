-- Admin can delete a turf for good. A turf that never had a booking or order is removed with
-- everything under it. One with booking history keeps only its money rows (bookings, payments,
-- the ledger, earnings: the ledger can't be changed), so the turf row stays, marked deleted,
-- hidden everywhere: players, the partner apps (also their archive) and the admin lists.
alter table venues add column if not exists deleted_at timestamptz;
alter table venues add column if not exists deleted_by uuid;

-- Notices from TurfSides to a partner (turf approved, paused, edited, deleted; payout sent; fee
-- received...). They show in the partner's inbox with their bookings and reviews, get pushed to
-- the partner app like the rest of the inbox, and are emailed.
create table if not exists owner_notices (
  id bigserial primary key,
  owner_id uuid not null references owners(id) on delete cascade,
  venue_id text references venues(id) on delete set null,
  title text not null check (length(title) <= 120),
  body text not null check (length(body) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists owner_notices_owner_idx on owner_notices(owner_id, created_at desc);
alter table owner_notices enable row level security;
