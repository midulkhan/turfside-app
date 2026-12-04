-- Staff logins on the TurfSides Partner app. A staff member has their own partner account
-- (signs in by email code) and works for one owner: scan tickets, check in, add walk-ins and
-- see the day's bookings, but not money, prices or turf settings.

create table if not exists owner_staff (
  staff_id uuid primary key references owners(id) on delete cascade,
  owner_id uuid not null references owners(id) on delete cascade,
  added_at timestamptz not null default now(),
  check (staff_id <> owner_id)
);
create index if not exists owner_staff_owner_idx on owner_staff(owner_id);
