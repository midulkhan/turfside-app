-- Push notifications on the TurfSides Partner app.
-- Partner news (new booking, cancellation, review, team sign-up) is the owner inbox; a job sends
-- each inbox item once to the partner's phones. `pushed_until` is how far it has got per partner.

create table if not exists owner_push_tokens (
  token text primary key,
  owner_id uuid not null references owners(id) on delete cascade,
  session_id uuid references owner_sessions(id) on delete cascade,
  platform text not null check (platform in ('ios', 'android')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists owner_push_tokens_owner_idx on owner_push_tokens(owner_id);

create table if not exists owner_push_state (
  owner_id uuid primary key references owners(id) on delete cascade,
  pushed_until timestamptz not null default now()
);
