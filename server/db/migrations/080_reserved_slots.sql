-- A slot the turf keeps for someone who phoned (kind = 'reserved'): who it is for. Players see it as
-- taken, like any closure; the owner books it as a walk-in or releases it.
alter table venue_blocks add column if not exists hold_name text;
alter table venue_blocks add column if not exists hold_phone text;
