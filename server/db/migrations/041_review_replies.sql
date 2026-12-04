-- The turf's public reply to a review (one per review; the owner can change or remove it).
alter table reviews add column if not exists owner_reply text check (length(owner_reply) <= 1000);
alter table reviews add column if not exists owner_reply_at timestamptz;
