-- Waitlist: a player asks to hear when a booked session frees up. When the booking on it is
-- cancelled (or a cart holding it lets go) and nothing else is on that time, everyone waiting gets
-- a notification (pushed by the outbox) and leaves the list. The partner day sheet shows how many
-- are waiting on each booked session.

create table if not exists slot_waitlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  venue_id text not null references venues(id) on delete cascade,
  day date not null,
  start_min int not null,
  created_at timestamptz not null default now(),
  unique (user_id, venue_id, day, start_min)
);
create index if not exists slot_waitlist_slot_idx on slot_waitlist(venue_id, day, start_min);

create or replace function notify_slot_waitlist() returns trigger language plpgsql as $$
declare
  v_name text;
  w record;
begin
  if new.status not in ('cancelled', 'expired') or old.status not in ('held', 'pending', 'confirmed') then
    return new;
  end if;
  if upper(new.during) <= now() then return new; end if; -- over already
  if not exists (select 1 from slot_waitlist where venue_id = new.venue_id and day = new.day and start_min = new.start_min) then
    return new;
  end if;
  -- Still taken by something else (another cart, a closure): nobody to tell yet.
  if exists (select 1 from bookings b where b.pitch_id = new.pitch_id and b.id <> new.id
               and b.status in ('held', 'pending', 'confirmed', 'checked_in') and b.during && new.during
               and not (b.status in ('held', 'pending') and b.hold_expires_at < now())) then
    return new;
  end if;
  if exists (select 1 from venue_blocks k where k.pitch_id = new.pitch_id and k.during && new.during) then
    return new;
  end if;
  select name into v_name from venues where id = new.venue_id;
  for w in delete from slot_waitlist where venue_id = new.venue_id and day = new.day and start_min = new.start_min returning user_id loop
    insert into notifications (user_id, kind, title, body, data)
    values (w.user_id, 'booking', 'A slot you wanted is free',
            v_name || ' · ' || to_char(new.day, 'Dy DD Mon') || ', ' ||
              to_char(make_time(new.start_min / 60 % 24, new.start_min % 60, 0), 'HH12:MI AM') || ' is free now. Book it before someone else does.',
            jsonb_build_object('kind', 'waitlist', 'venueId', new.venue_id, 'day', new.day::text, 'start', new.start_min));
  end loop;
  return new;
end $$;

drop trigger if exists slot_waitlist_notify on bookings;
create trigger slot_waitlist_notify after update of status on bookings
  for each row execute function notify_slot_waitlist();
