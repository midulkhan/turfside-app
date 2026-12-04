-- Part payment per turf (TurfSides Partner app). Until now every turf took a fixed 500 tk per
-- slot when the player chose "Partial payment". The owner can now set the amount, or switch
-- part payment off so players always pay in full.
--
--   venues.advance_enabled   players may pay part now and the rest at the turf (default on)
--   venues.advance_per_slot  what they pay now per slot, poisha (default 50000 = 500 tk;
--                            100 tk to 10,000 tk). Never more than the slot's price.
--
-- Bookings already made keep what they paid (bookings.paid_online).

alter table venues add column if not exists advance_enabled boolean not null default true;
alter table venues add column if not exists advance_per_slot bigint not null default 50000;
do $$ begin
  alter table venues add constraint venues_advance_per_slot_check check (advance_per_slot between 10000 and 1000000);
exception when duplicate_object then null; end $$;
