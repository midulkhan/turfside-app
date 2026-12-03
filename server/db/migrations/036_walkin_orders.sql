-- One ticket per booking: every slot booked together (in the app or at the counter) shares one
-- ticket, one QR code and one link, even with gaps between the times.
--
-- Walk-ins now get an order too (before, each walk-in slot stood alone). A walk-in order has no
-- cart: it is confirmed at once, by the owner, and may have no player account behind it.

alter table orders alter column user_id drop not null;
alter table orders add column if not exists source text not null default 'app';
alter table orders drop constraint if exists orders_source_check;
alter table orders add constraint orders_source_check check (source in ('app', 'walkin'));
alter table orders add column if not exists created_by uuid references owners(id) on delete set null;
-- A player cart always has a player.
alter table orders drop constraint if exists orders_app_has_user;
alter table orders add constraint orders_app_has_user check (source = 'walkin' or user_id is not null);

-- Existing walk-ins: the slots one walk-in created share the transaction time (confirmed_at), the
-- turf, the day and the customer. Give each such set one order.
do $$
declare g record; oid uuid;
begin
  for g in
    select b.venue_id, b.day, b.confirmed_at, b.guest_phone, b.guest_email, b.created_by,
           min(b.user_id::text)::uuid user_id, sum(b.total) total, array_agg(b.id) ids,
           bool_and(b.status = 'cancelled') all_cancelled
      from bookings b
     where b.source = 'walkin' and b.order_id is null and b.confirmed_at is not null
     group by b.venue_id, b.day, b.confirmed_at, b.guest_phone, b.guest_email, b.created_by
  loop
    insert into orders (user_id, venue_id, status, price_lines, total, confirmed_at, source, created_by, created_at)
    values (g.user_id, g.venue_id, case when g.all_cancelled then 'cancelled' else 'confirmed' end,
            jsonb_build_array(jsonb_build_object('label', 'Walk-in booking', 'amount', g.total)), g.total,
            g.confirmed_at, 'walkin', g.created_by, g.confirmed_at)
    returning id into oid;
    update bookings set order_id = oid where id = any(g.ids);
  end loop;
end $$;
