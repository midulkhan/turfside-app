-- Regular weekly bookings: a walk-in repeated every week (e.g. a team's Friday 8–10 PM).
-- Each week is its own order (own ticket, cancel one week alone); the weeks share a series id.
alter table orders add column if not exists series_id uuid;
create index if not exists orders_series_idx on orders(series_id) where series_id is not null;
