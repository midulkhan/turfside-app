-- How much of a payment goes back to the player (poisha). Set when a payment is marked
-- refund_required. When a turf cancels a ticket after part of it was played, only the cancelled
-- times are refunded, not the whole payment. Null on older rows means the whole amount.
alter table payments add column if not exists refund_amount bigint check (refund_amount is null or refund_amount >= 0);
