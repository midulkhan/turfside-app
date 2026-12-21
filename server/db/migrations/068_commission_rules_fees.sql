-- Commission rules: a percent of the booking price or a fixed amount per booking, set as the
-- platform default, for one partner, or for one turf. The most specific rule wins:
-- turf > partner > default. Rules are history: a change adds a row from now on; bookings already
-- confirmed keep the commission they were charged.
--
--   commission_rates.kind      'percent' (rate_bp) | 'amount' (amount, poisha per booking) | 'inherit'
--                              ('inherit' ends a partner's or turf's own rule: the next level applies)
--   commission_rates.venue_id  a turf's own rule (owner_id is then null)
--
-- A fixed amount is charged once per booking (one ticket, however many slots): on its first slot.
-- A booking's slots are cancelled together from the first one still ahead, so cancelling the
-- ticket gives the amount back with that slot. Never more than the slot's price.
--
-- Registration fees: money partners pay TurfSides to join, recorded by hand by the admin team.

alter table commission_rates add column if not exists venue_id text references venues(id) on delete cascade;
alter table commission_rates add column if not exists kind text not null default 'percent';
alter table commission_rates add column if not exists amount bigint;
do $$ begin
  alter table commission_rates add constraint commission_rates_kind_check check (kind in ('percent', 'amount', 'inherit'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table commission_rates add constraint commission_rates_amount_check
    check ((kind = 'amount') = (amount is not null) and (amount is null or amount between 0 and 10000000));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table commission_rates add constraint commission_rates_scope_check check (venue_id is null or owner_id is null);
exception when duplicate_object then null; end $$;
create index if not exists commission_rates_venue on commission_rates(venue_id, effective_from desc) where venue_id is not null;

/** The rule for a booking at a turf, at a time. Nothing set anywhere: 0%. */
create or replace function commission_rule(p_owner uuid, p_venue text, p_at timestamptz,
                                           out kind text, out rate_bp int, out amount bigint)
language plpgsql stable as $$
declare r commission_rates%rowtype;
begin
  if p_venue is not null then
    select * into r from commission_rates where venue_id = p_venue and effective_from <= p_at order by effective_from desc, id desc limit 1;
    if found and r.kind <> 'inherit' then kind := r.kind; rate_bp := r.rate_bp; amount := r.amount; return; end if;
  end if;
  if p_owner is not null then
    select * into r from commission_rates where owner_id = p_owner and venue_id is null and effective_from <= p_at order by effective_from desc, id desc limit 1;
    if found and r.kind <> 'inherit' then kind := r.kind; rate_bp := r.rate_bp; amount := r.amount; return; end if;
  end if;
  select * into r from commission_rates where owner_id is null and venue_id is null and effective_from <= p_at order by effective_from desc, id desc limit 1;
  if found and r.kind <> 'inherit' then kind := r.kind; rate_bp := r.rate_bp; amount := r.amount; return; end if;
  kind := 'percent'; rate_bp := 0; amount := null;
end $$;

-- Kept for older callers (an owner's percent now; 0 when their rule is a fixed amount).
create or replace function commission_bp(p_owner uuid, p_at timestamptz) returns int language sql stable as $$
  select case when r.kind = 'percent' then r.rate_bp else 0 end from commission_rule(p_owner, null, p_at) r
$$;

create or replace function owner_earnings_track() returns trigger
language plpgsql as $$
declare
  v_owner uuid;
  v_rule record;
  v_rate int;
  v_comm bigint;
  v_first boolean;
  s owner_earnings%rowtype;
begin
  if new.source = 'walkin' then return new; end if;
  if new.status in ('confirmed', 'checked_in', 'completed')
     and (tg_op = 'INSERT' or old.status not in ('confirmed', 'checked_in', 'completed')) then
    select owner_id into v_owner from venues where id = new.venue_id;
    if v_owner is null then return new; end if;
    select * into v_rule from commission_rule(v_owner, new.venue_id, now());
    if v_rule.kind = 'amount' then
      -- Once per booking: only on its first slot.
      v_first := new.order_id is null or not exists (
        select 1 from bookings x where x.order_id = new.order_id and x.id <> new.id
           and (x.day, x.start_min, x.id) < (new.day, new.start_min, new.id));
      v_rate := 0;
      v_comm := case when v_first then least(v_rule.amount, new.total) else 0 end;
    else
      v_rate := v_rule.rate_bp;
      v_comm := (new.total * v_rate + 5000) / 10000; -- on the full price, half up
    end if;
    insert into owner_earnings (owner_id, venue_id, booking_id, kind, gross, commission, net, rate_bp, collected)
      values (v_owner, new.venue_id, new.id, 'sale', new.total, v_comm, new.total - v_comm, v_rate, coalesce(new.paid_online, new.total))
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

create table if not exists registration_fees (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references owners(id) on delete set null,
  payer text not null check (length(payer) between 2 and 120),
  amount bigint not null check (amount > 0 and amount <= 100000000),
  paid_on date not null,
  method text not null default 'cash' check (method in ('cash', 'bkash', 'nagad', 'rocket', 'bank', 'other')),
  reference text check (reference is null or length(reference) <= 120),
  note text check (note is null or length(note) <= 300),
  created_by uuid,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  void_reason text check (void_reason is null or length(void_reason) <= 300)
);
create index if not exists registration_fees_paid_on on registration_fees(paid_on desc) where voided_at is null;
create index if not exists registration_fees_owner on registration_fees(owner_id);
alter table registration_fees enable row level security;
