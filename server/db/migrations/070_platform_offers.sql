-- TurfSides offers: promo codes the admin team makes (batman), shown as cards in the player app
-- and website, with a share link (turfsides.com/o/<CODE>). TurfSides pays the discount: the player
-- pays less and the turf still earns on the full price.
--
-- They live in promo_codes so checkout, limits and usage work as for a turf's own code:
--   owner_id null       a TurfSides offer (owner_id set = a turf's own code, unchanged)
--   venue_ids           only these turfs; null = any turf
--   kind 'price'        a fixed price per slot (value = poisha); 'percent' can have max_discount
--   title, subtitle, image_url, featured, sort   the card
--
-- bookings.platform_discount: TurfSides' part of the slot's discount. Earnings count it as money
-- the turf is owed: gross and collected include it, so commission and payouts are on the full price.

alter table promo_codes alter column owner_id drop not null;
alter table promo_codes drop constraint if exists promo_codes_kind_check;
alter table promo_codes add constraint promo_codes_kind_check check (kind in ('percent', 'amount', 'price'));
alter table promo_codes add column if not exists max_discount bigint check (max_discount is null or max_discount > 0);
alter table promo_codes add column if not exists title text check (title is null or length(title) between 2 and 80);
alter table promo_codes add column if not exists subtitle text check (subtitle is null or length(subtitle) <= 160);
alter table promo_codes add column if not exists image_url text check (image_url is null or length(image_url) <= 500);
alter table promo_codes add column if not exists featured boolean not null default true;
alter table promo_codes add column if not exists sort int not null default 0;
alter table promo_codes add column if not exists created_by uuid;
create unique index if not exists promo_codes_platform_code on promo_codes(code) where owner_id is null;
do $$ begin
  alter table promo_codes add constraint promo_codes_platform_title check (owner_id is not null or title is not null);
exception when duplicate_object then null; end $$;

alter table bookings add column if not exists platform_discount bigint not null default 0 check (platform_discount >= 0);

create or replace function owner_earnings_track() returns trigger
language plpgsql as $$
declare
  v_owner uuid;
  v_rule record;
  v_rate int;
  v_comm bigint;
  v_first boolean;
  v_gross bigint;
  s owner_earnings%rowtype;
begin
  if new.source = 'walkin' then return new; end if;
  if new.status in ('confirmed', 'checked_in', 'completed')
     and (tg_op = 'INSERT' or old.status not in ('confirmed', 'checked_in', 'completed')) then
    select owner_id into v_owner from venues where id = new.venue_id;
    if v_owner is null then return new; end if;
    -- TurfSides' share of an offer is owed to the turf as if the player paid it.
    v_gross := new.total + coalesce(new.platform_discount, 0);
    select * into v_rule from commission_rule(v_owner, new.venue_id, now());
    if v_rule.kind = 'amount' then
      v_first := new.order_id is null or not exists (
        select 1 from bookings x where x.order_id = new.order_id and x.id <> new.id
           and (x.day, x.start_min, x.id) < (new.day, new.start_min, new.id));
      v_rate := 0;
      v_comm := case when v_first then least(v_rule.amount, v_gross) else 0 end;
    else
      v_rate := v_rule.rate_bp;
      v_comm := (v_gross * v_rate + 5000) / 10000;
    end if;
    insert into owner_earnings (owner_id, venue_id, booking_id, kind, gross, commission, net, rate_bp, collected)
      values (v_owner, new.venue_id, new.id, 'sale', v_gross, v_comm, v_gross - v_comm, v_rate,
              coalesce(new.paid_online, new.total) + coalesce(new.platform_discount, 0))
      on conflict (booking_id, kind) do nothing;
  elsif tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled' then
    select * into s from owner_earnings where booking_id = new.id and kind = 'sale';
    if found then
      insert into owner_earnings (owner_id, venue_id, booking_id, kind, gross, commission, net, rate_bp, collected)
        values (s.owner_id, s.venue_id, s.booking_id, 'reversal', -s.gross, -s.commission, -s.net, s.rate_bp, -coalesce(s.collected, s.gross))
        on conflict (booking_id, kind) do nothing;
    end if;
  end if;
  return new;
end $$;
