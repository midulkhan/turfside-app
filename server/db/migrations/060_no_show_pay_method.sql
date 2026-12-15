-- Owner QA fixes (Dec 2026), additive only.
--  bookings.no_show_at: the owner marked that nobody came. The booking stays as it was (paid, in
--    revenue and payouts); this is a note for the turf's records. Null = not marked.
--  orders.pay_method: how a walk-in paid at the counter. Null = not said (older walk-ins, app orders).
alter table bookings add column if not exists no_show_at timestamptz;
alter table orders add column if not exists pay_method text
  check (pay_method is null or pay_method in ('cash', 'bkash', 'nagad', 'card', 'bank'));
