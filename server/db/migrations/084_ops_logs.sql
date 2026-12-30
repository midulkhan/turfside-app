-- System logs for the TurfSides team (batman → Logs): failed API requests, payments, and crashes in
-- the apps and the website. Kept 48 hours, then deleted.
--
-- Deliberately apart from the business data: its own schema (`ops`), no foreign keys in or out, no
-- triggers. Nothing the customers use reads or waits for these tables, and dropping the whole schema
-- would change nothing for them. Supabase's public API only serves `public`, so it can't reach them.
create schema if not exists ops;

create table if not exists ops.logs (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  kind       text not null check (kind in ('api', 'payment', 'crash')),
  level      text not null check (level in ('info', 'warn', 'error')),
  -- Where it happened: player_app, website, partner_app, partner_web, admin, server, bkash, other.
  source     text not null,
  -- api: the route's pattern (never the address itself, which can hold private links). crash: the screen.
  method     text,
  route      text,
  status     int,
  code       text,
  message    text not null,
  ms         int,
  request_id text,
  -- payment: the payment and its amount (poisha). Plain values, not references.
  payment_id uuid,
  booking_id uuid,
  amount     bigint,
  -- The signed-in account it happened to, if any.
  user_id    uuid,
  device     text,
  version    text,
  -- The same thing again within a minute is one row with a count.
  times      int not null default 1,
  details    jsonb
);
create index if not exists ops_logs_kind on ops.logs (kind, id desc);
create index if not exists ops_logs_at on ops.logs (at);

-- Requests per hour and app, for the failure rate. A handful of rows a day.
create table if not exists ops.traffic (
  hour          timestamptz not null,
  source        text not null,
  requests      int not null default 0,
  failed        int not null default 0,
  server_errors int not null default 0,
  total_ms      bigint not null default 0,
  primary key (hour, source)
);

alter table ops.logs enable row level security;
alter table ops.traffic enable row level security;

-- Older than 48 hours goes. A ceiling too, so a flood of errors can't fill the database meanwhile.
create or replace function ops.purge() returns int language plpgsql set search_path = ops, pg_temp as $$
declare n int; m int;
begin
  delete from ops.logs where at < now() - interval '48 hours';
  get diagnostics n = row_count;
  delete from ops.logs where id <= (select id from ops.logs order by id desc offset 50000 limit 1);
  get diagnostics m = row_count;
  delete from ops.traffic where hour < now() - interval '48 hours';
  return n + m;
end $$;
