-- Walk-ins on the TurfSides Partner app:
--  * Balance due: what the customer has paid at the counter so far (poisha, per ticket/order).
--    Null = paid in full (every walk-in made before this, and walk-ins taken without an advance).
--  * Reminders: each walk-in ticket (each week of a weekly booking too) is reminded once, about a
--    day before it starts, by email and SMS. Owners can turn it off.

alter table orders add column if not exists paid_amount bigint check (paid_amount is null or paid_amount >= 0);
alter table orders add column if not exists reminded_at timestamptz;
alter table owners add column if not exists walkin_reminders boolean not null default true;
create index if not exists orders_walkin_remind_idx on orders(created_at) where source = 'walkin' and reminded_at is null and status = 'confirmed';
