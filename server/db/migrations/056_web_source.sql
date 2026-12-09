-- Bookings made on the player website (turfsides.com) are 'web'; the phone apps stay 'app'.
-- Additive: widens the allowed values, existing rows are unchanged.
alter table bookings drop constraint if exists bookings_source_check;
alter table bookings add constraint bookings_source_check check (source in ('app', 'link', 'walkin', 'web'));
alter table orders drop constraint if exists orders_source_check;
alter table orders add constraint orders_source_check check (source in ('app', 'walkin', 'web'));
