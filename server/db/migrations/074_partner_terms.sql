-- Partner terms the admin team sets (batman): a free start for new partners, and walk-in limits.
--
-- Free start: no commission on app bookings and no walk-in charge until `free_days` after the
-- partner's first turf went live OR `free_orders` paid app orders, whichever comes first. The
-- platform default is in platform_settings ('partner_terms'); a partner's own values (owners.*)
-- beat it. null on the partner = use the default; set both to 0 to switch it off for one partner.
--
-- Walk-ins: at most `walkin_limit` walk-in orders per day, week or month (Dhaka time; checked by
-- the API), and a fixed `walkin_fee` (poisha) per walk-in order, taken off the partner's next
-- payout. The charge is an owner_earnings row with walkin = true: gross 0, commission = the fee,
-- so payable = −fee; cancelling the walk-in gives it back (a reversal row, as for app bookings).

alter table owners add column if not exists free_days int check (free_days is null or free_days between 0 and 3650);
alter table owners add column if not exists free_orders int check (free_orders is null or free_orders between 0 and 100000);
alter table owners add column if not exists walkin_limit int check (walkin_limit is null or walkin_limit between 0 and 100000);
alter table owners add column if not exists walkin_period text check (walkin_period is null or walkin_period in ('day', 'week', 'month'));
alter table owners add column if not exists walkin_fee bigint check (walkin_fee is null or walkin_fee between 0 and 10000000);
-- When the free start began: the first time one of their turfs was approved (kept, so taking a
-- turf down and back up doesn't restart it).
alter table owners add column if not exists live_since timestamptz;
update owners o set live_since = (select min(v.approved_at) from venues v where v.owner_id = o.id)
 where live_since is null;

create or replace function owners_live_since() returns trigger language plpgsql as $$
begin
  if new.approved_at is not null and new.owner_id is not null then
    update owners set live_since = new.approved_at where id = new.owner_id and live_since is null;
  end if;
  return new;
end $$;
drop trigger if exists owners_live_since on venues;
create trigger owners_live_since after insert or update of approved_at on venues
  for each row execute function owners_live_since();

alter table owner_earnings add column if not exists walkin boolean not null default false;

-- A payout's receipt: a photo of the transfer (bKash or bank screenshot) the admin adds, shown to
-- the partner in their notice, email and payout. Stored under receipts/<ownerId>/.
alter table payouts add column if not exists receipt_url text check (receipt_url is null or length(receipt_url) <= 500);

insert into platform_settings (key, value) values
  ('partner_terms', '{"freeDays": null, "freeOrders": null, "walkinLimit": null, "walkinPeriod": "month", "walkinFee": 0}'::jsonb)
on conflict (key) do nothing;

-- A partner's terms, their own values over the platform default.
create or replace function partner_terms(p_owner uuid,
  out free_days int, out free_orders int, out walkin_limit int, out walkin_period text, out walkin_fee bigint, out live_since timestamptz)
language sql stable as $$
  select coalesce(o.free_days, (d.v->>'freeDays')::int),
         coalesce(o.free_orders, (d.v->>'freeOrders')::int),
         coalesce(o.walkin_limit, (d.v->>'walkinLimit')::int),
         coalesce(o.walkin_period, d.v->>'walkinPeriod', 'month'),
         coalesce(o.walkin_fee, (d.v->>'walkinFee')::bigint, 0),
         o.live_since
    from owners o
    left join lateral (select value v from platform_settings where key = 'partner_terms') d on true
   where o.id = p_owner
$$;

-- Is the partner still in their free start at p_at? Both limits must still hold (whichever ends first).
create or replace function partner_free(p_owner uuid, p_at timestamptz) returns boolean
language plpgsql stable as $$
declare t record; n int;
begin
  select * into t from partner_terms(p_owner);
  if t.free_days is null and t.free_orders is null then return false; end if;
  if coalesce(t.free_days, 1) = 0 or coalesce(t.free_orders, 1) = 0 then return false; end if;
  -- Not live yet counts as inside the window: it starts when the first turf goes live.
  if t.free_days is not null and t.live_since is not null and p_at >= t.live_since + make_interval(days => t.free_days) then
    return false;
  end if;
  if t.free_orders is not null then
    select count(distinct coalesce(b.order_id::text, b.id::text)) into n
      from owner_earnings e join bookings b on b.id = e.booking_id
     where e.owner_id = p_owner and e.kind = 'sale' and not e.walkin;
    if n >= t.free_orders then return false; end if;
  end if;
  return true;
end $$;

create or replace function owner_earnings_track() returns trigger
language plpgsql as $$
declare
  v_owner uuid;
  v_rule record;
  v_rate int;
  v_comm bigint;
  v_first boolean;
  v_gross bigint;
  v_free boolean;
  v_fee bigint;
  s owner_earnings%rowtype;
begin
  if new.status in ('confirmed', 'checked_in', 'completed')
     and (tg_op = 'INSERT' or old.status not in ('confirmed', 'checked_in', 'completed')) then
    select owner_id into v_owner from venues where id = new.venue_id;
    if v_owner is null then return new; end if;
    -- An order's later slots: the first one carries anything charged once per order.
    v_first := new.order_id is null or not exists (
      select 1 from bookings x where x.order_id = new.order_id and x.id <> new.id
         and (x.day, x.start_min, x.id) < (new.day, new.start_min, new.id));
    v_free := partner_free(v_owner, now());
    if new.source = 'walkin' then
      -- The money stays with the partner; TurfSides charges its walk-in fee once per order.
      if not v_first or v_free then return new; end if;
      select walkin_fee into v_fee from partner_terms(v_owner);
      if coalesce(v_fee, 0) <= 0 then return new; end if;
      insert into owner_earnings (owner_id, venue_id, booking_id, kind, gross, commission, net, rate_bp, collected, walkin)
        values (v_owner, new.venue_id, new.id, 'sale', 0, v_fee, -v_fee, 0, 0, true)
        on conflict (booking_id, kind) do nothing;
      return new;
    end if;
    -- TurfSides' share of an offer is owed to the turf as if the player paid it.
    v_gross := new.total + coalesce(new.platform_discount, 0);
    if v_free then
      v_rate := 0;
      v_comm := 0;
    else
      select * into v_rule from commission_rule(v_owner, new.venue_id, now());
      if v_rule.kind = 'amount' then
        v_rate := 0;
        v_comm := case when v_first then least(v_rule.amount, v_gross) else 0 end;
      else
        v_rate := v_rule.rate_bp;
        v_comm := (v_gross * v_rate + 5000) / 10000;
      end if;
    end if;
    insert into owner_earnings (owner_id, venue_id, booking_id, kind, gross, commission, net, rate_bp, collected)
      values (v_owner, new.venue_id, new.id, 'sale', v_gross, v_comm, v_gross - v_comm, v_rate,
              coalesce(new.paid_online, new.total) + coalesce(new.platform_discount, 0))
      on conflict (booking_id, kind) do nothing;
  elsif tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled' then
    select * into s from owner_earnings where booking_id = new.id and kind = 'sale';
    if found then
      insert into owner_earnings (owner_id, venue_id, booking_id, kind, gross, commission, net, rate_bp, collected, walkin)
        values (s.owner_id, s.venue_id, s.booking_id, 'reversal', -s.gross, -s.commission, -s.net, s.rate_bp, -coalesce(s.collected, s.gross), s.walkin)
        on conflict (booking_id, kind) do nothing;
    end if;
  end if;
  return new;
end $$;
