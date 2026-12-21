-- 1. Commission presets (075) are not used: drop them.
drop trigger if exists owners_commission_preset on owners;
drop trigger if exists venues_commission_preset on venues;
drop function if exists owners_commission_preset();
drop function if exists venues_commission_preset();
drop function if exists commission_preset_apply(uuid, text, jsonb, text);
delete from platform_settings where key = 'commission_new';

-- 2. Partner terms per turf, and presets for new partners and new turfs.
--
-- A turf can have its own terms (venues.*, same meaning as owners.* in 074); a turf's own value
-- beats its partner's, which beats the platform default. A turf with its own free start counts it
-- from that turf going live and on that turf's orders; a turf with its own walk-in limit counts
-- walk-ins on that turf only (and they don't count toward the partner's limit).
--
-- Presets: platform_settings 'partner_terms_new' = {"partner": T | null, "turf": T | null}, where T
-- holds any of freeDays, freeOrders, walkinLimit, walkinPeriod, walkinFee (poisha). A new partner
-- gets the partner preset as their own terms at sign-up; a new turf gets the turf preset as its own
-- terms when it's added, unless its partner has any own terms.

alter table venues add column if not exists free_days int check (free_days is null or free_days between 0 and 3650);
alter table venues add column if not exists free_orders int check (free_orders is null or free_orders between 0 and 100000);
alter table venues add column if not exists walkin_limit int check (walkin_limit is null or walkin_limit between 0 and 100000);
alter table venues add column if not exists walkin_period text check (walkin_period is null or walkin_period in ('day', 'week', 'month'));
alter table venues add column if not exists walkin_fee bigint check (walkin_fee is null or walkin_fee between 0 and 10000000);

insert into platform_settings (key, value) values ('partner_terms_new', '{"partner": null, "turf": null}')
  on conflict (key) do nothing;

create or replace function owners_terms_preset() returns trigger language plpgsql as $$
declare p jsonb;
begin
  select value->'partner' into p from platform_settings where key = 'partner_terms_new';
  if p is null or jsonb_typeof(p) <> 'object' then return new; end if;
  new.free_days := coalesce(new.free_days, (p->>'freeDays')::int);
  new.free_orders := coalesce(new.free_orders, (p->>'freeOrders')::int);
  new.walkin_limit := coalesce(new.walkin_limit, (p->>'walkinLimit')::int);
  new.walkin_period := coalesce(new.walkin_period, p->>'walkinPeriod');
  new.walkin_fee := coalesce(new.walkin_fee, (p->>'walkinFee')::bigint);
  return new;
end $$;
drop trigger if exists owners_terms_preset on owners;
create trigger owners_terms_preset before insert on owners for each row execute function owners_terms_preset();

create or replace function venues_terms_preset() returns trigger language plpgsql as $$
declare p jsonb;
begin
  if new.owner_id is null then return new; end if;
  if exists (select 1 from owners o where o.id = new.owner_id and (o.free_days is not null or o.free_orders is not null
             or o.walkin_limit is not null or o.walkin_period is not null or o.walkin_fee is not null)) then
    return new;
  end if;
  select value->'turf' into p from platform_settings where key = 'partner_terms_new';
  if p is null or jsonb_typeof(p) <> 'object' then return new; end if;
  new.free_days := coalesce(new.free_days, (p->>'freeDays')::int);
  new.free_orders := coalesce(new.free_orders, (p->>'freeOrders')::int);
  new.walkin_limit := coalesce(new.walkin_limit, (p->>'walkinLimit')::int);
  new.walkin_period := coalesce(new.walkin_period, p->>'walkinPeriod');
  new.walkin_fee := coalesce(new.walkin_fee, (p->>'walkinFee')::bigint);
  return new;
end $$;
drop trigger if exists venues_terms_preset on venues;
create trigger venues_terms_preset before insert on venues for each row execute function venues_terms_preset();

-- A turf's terms: its own values over its partner's (partner_terms: theirs over the default).
-- own_free / own_walkin: the turf has its own free start / walk-in limit (counted on the turf).
create or replace function venue_terms(p_venue text,
  out owner_id uuid, out free_days int, out free_orders int, out walkin_limit int, out walkin_period text,
  out walkin_fee bigint, out live_since timestamptz, out own_free boolean, out own_walkin boolean)
language sql stable as $$
  select v.owner_id,
         case when v.free_days is not null or v.free_orders is not null then v.free_days else t.free_days end,
         case when v.free_days is not null or v.free_orders is not null then v.free_orders else t.free_orders end,
         coalesce(v.walkin_limit, t.walkin_limit),
         coalesce(v.walkin_period, t.walkin_period, 'month'),
         coalesce(v.walkin_fee, t.walkin_fee, 0),
         case when v.free_days is not null or v.free_orders is not null then v.approved_at else t.live_since end,
         (v.free_days is not null or v.free_orders is not null),
         v.walkin_limit is not null
    from venues v left join lateral partner_terms(v.owner_id) t on true
   where v.id = p_venue
$$;

-- Is this turf's booking inside a free start at p_at? Its own free start if it has one, else its partner's.
create or replace function venue_free(p_venue text, p_at timestamptz) returns boolean
language plpgsql stable as $$
declare t record; n int;
begin
  select * into t from venue_terms(p_venue);
  if t.owner_id is null then return false; end if;
  if not t.own_free then return partner_free(t.owner_id, p_at); end if;
  if t.free_days is null and t.free_orders is null then return false; end if;
  if coalesce(t.free_days, 1) = 0 or coalesce(t.free_orders, 1) = 0 then return false; end if;
  if t.free_days is not null and t.live_since is not null and p_at >= t.live_since + make_interval(days => t.free_days) then
    return false;
  end if;
  if t.free_orders is not null then
    select count(distinct coalesce(b.order_id::text, b.id::text)) into n
      from owner_earnings e join bookings b on b.id = e.booking_id
     where e.venue_id = p_venue and e.kind = 'sale' and not e.walkin;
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
    v_free := venue_free(new.venue_id, now());
    if new.source = 'walkin' then
      -- The money stays with the partner; TurfSides charges its walk-in fee once per order.
      if not v_first or v_free then return new; end if;
      select walkin_fee into v_fee from venue_terms(new.venue_id);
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
