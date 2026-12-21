-- TurfSides admin (the company's back office): its own people, sessions and sign-in codes,
-- apart from players (users) and turf owners (owners).
--
-- Roles: owner   = everything, including the admin team
--        finance = money (payouts, commission, payments, refunds)
--        support = players, partners, turfs, bookings, reviews, squads
-- Admins sign in with an emailed one-time code only (no passwords). A disabled admin keeps the row
-- (the audit log points at it) but can't sign in, and every session is ended.

create table if not exists admins (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 2 and 80),
  email text not null check (length(email) <= 254),
  email_canonical text,
  role text not null check (role in ('owner', 'finance', 'support')),
  invited_by uuid references admins(id) on delete set null,
  disabled_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists admins_email_canonical on admins;
create trigger admins_email_canonical before insert or update of email on admins
  for each row execute function users_email_canonical();
create unique index if not exists admins_email_canonical_key on admins(email_canonical);

create table if not exists admin_sessions (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references admins(id) on delete cascade,
  refresh_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  replaced_by uuid,
  user_agent text,
  ip inet,
  created_at timestamptz not null default now()
);
create index if not exists admin_sessions_admin_idx on admin_sessions(admin_id);

-- One row per code request. A request for an email that is not an admin still gets a row (admin_id
-- null) and the same answer, so the sign-in page never says whether an address is an admin.
create table if not exists admin_codes (
  id uuid primary key default gen_random_uuid(),
  email_canonical text not null,
  admin_id uuid references admins(id) on delete cascade,
  ticket_hash text not null unique,
  code_hash text not null,
  attempts int not null default 0,
  fails int not null default 0,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  ip inet,
  created_at timestamptz not null default now()
);
create index if not exists admin_codes_email_idx on admin_codes(email_canonical, created_at);

alter table admins enable row level security;
alter table admin_sessions enable row level security;
alter table admin_codes enable row level security;
