-- The swimming pool in a player's checkout: held, paid and refunded with the turf in one order.
--   pool_bookings.paid_online   what came through TurfSides for it (null = nothing did: added by the turf).
--   pool_bookings.order_amount  its part of the order's total when it was bought.
--   owner_earnings              a row can be for a pool booking instead of a turf booking.
-- Additive only.
alter table pool_bookings add column if not exists paid_online bigint check (paid_online is null or paid_online >= 0);
alter table pool_bookings add column if not exists order_amount bigint check (order_amount is null or order_amount >= 0);

alter table owner_earnings alter column booking_id drop not null;
alter table owner_earnings add column if not exists pool_booking_id uuid references pool_bookings(id);
create unique index if not exists owner_earnings_pool_once on owner_earnings (pool_booking_id, kind);
do $$ begin
  alter table owner_earnings add constraint owner_earnings_one_booking check ((booking_id is null) <> (pool_booking_id is null));
exception when duplicate_object then null; end $$;

-- A cart's pool follows its order: held, being paid for, let go. (Confirmed is set by the payment,
-- after checking there is still room.) Pools added by the turf are never touched.
create or replace function sync_pool_with_order() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update pool_bookings set status = new.status, hold_expires_at = new.hold_expires_at
   where order_id = new.id and source <> 'walkin' and status in ('held', 'pending');
  return null;
end $$;
drop trigger if exists orders_sync_pool on orders;
create trigger orders_sync_pool after update of status, hold_expires_at on orders for each row
  when (new.status in ('held', 'pending', 'expired'))
  execute function sync_pool_with_order();

-- The turf's earning for a pool paid in the app: the same commission rule as its turf bookings. A
-- fixed amount per booking is already charged on the turf booking it goes with.
create or replace function pool_earnings_track() returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid;
  v_rule record;
  v_rate int := 0;
  v_comm bigint := 0;
  s owner_earnings%rowtype;
begin
  if new.source = 'walkin' then return null; end if;
  if new.status = 'confirmed' and (tg_op = 'INSERT' or old.status <> 'confirmed') then
    select owner_id into v_owner from venues where id = new.venue_id;
    if v_owner is null then return null; end if;
    if not venue_free(new.venue_id, now()) then
      select * into v_rule from commission_rule(v_owner, new.venue_id, now());
      if v_rule.kind = 'amount' then
        v_comm := case when new.order_id is null then least(v_rule.amount, new.total) else 0 end;
      else
        v_rate := coalesce(v_rule.rate_bp, 0);
        v_comm := (new.total * v_rate + 5000) / 10000;
      end if;
    end if;
    insert into owner_earnings (owner_id, venue_id, pool_booking_id, kind, gross, commission, net, rate_bp, collected)
      values (v_owner, new.venue_id, new.id, 'sale', new.total, v_comm, new.total - v_comm, v_rate, coalesce(new.paid_online, 0))
      on conflict (pool_booking_id, kind) do nothing;
  elsif tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled' then
    select * into s from owner_earnings where pool_booking_id = new.id and kind = 'sale';
    if found then
      insert into owner_earnings (owner_id, venue_id, pool_booking_id, kind, gross, commission, net, rate_bp, collected)
        values (s.owner_id, s.venue_id, new.id, 'reversal', -s.gross, -s.commission, -s.net, s.rate_bp, -coalesce(s.collected, s.gross))
        on conflict (pool_booking_id, kind) do nothing;
    end if;
  end if;
  return null;
end $$;
drop trigger if exists pool_earnings_track on pool_bookings;
create trigger pool_earnings_track after insert or update of status on pool_bookings
  for each row execute function pool_earnings_track();
