-- Admin: block a player or partner, and record refunds sent.
--
--  - `users.blocked_at` / `owners.blocked_at` (+ reason): a blocked account can't sign in or get a
--    code; its sessions are ended when it is blocked. Bookings and history stay.
--  - `payments.refunded_at` and friends: a payment marked refund_required (a cancelled booking, a
--    squad share paid after the spot was gone) becomes 'refunded' when finance sends the money back,
--    through bKash's refund or by hand, with the transaction id.

alter table users add column if not exists blocked_at timestamptz;
alter table users add column if not exists blocked_reason text check (blocked_reason is null or length(blocked_reason) <= 300);
alter table owners add column if not exists blocked_at timestamptz;
alter table owners add column if not exists blocked_reason text check (blocked_reason is null or length(blocked_reason) <= 300);

alter table payments add column if not exists refunded_at timestamptz;
alter table payments add column if not exists refund_method text check (refund_method is null or refund_method in ('bkash', 'manual'));
alter table payments add column if not exists refund_ref text check (refund_ref is null or length(refund_ref) <= 120);
alter table payments add column if not exists refund_note text check (refund_note is null or length(refund_note) <= 300);
alter table payments add column if not exists refunded_by uuid;

create index if not exists payments_refund_waiting_idx on payments(updated_at) where status = 'refund_required';
