-- Photos in storage (R2): what was optimized, and photos replaced by an admin.
--  - media_files: one row per stored photo the API optimized (in place, same key): sizes before and
--    after, so the gallery shows what was saved and the job never does a photo twice.
--  - media_moves: an admin replaced a photo with a new file. Every place that showed the old key now
--    shows the new one; the old file is deleted a day later (pages open on the old link keep
--    working), and a turf saved later with the old link is given the new one.
create table if not exists media_files (
  key text primary key,
  bytes_before int not null,
  bytes_after int not null,
  width int,
  height int,
  optimized_at timestamptz not null default now(),
  -- When it was first uploaded (optimizing writes it again, which moves storage's own date).
  uploaded_at timestamptz,
  optimized_by uuid,
  note text
);
alter table media_files enable row level security;

create table if not exists media_moves (
  old_key text primary key,
  new_key text not null,
  delete_after timestamptz not null,
  deleted_at timestamptz,
  moved_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists media_moves_due_idx on media_moves(delete_after) where deleted_at is null;
alter table media_moves enable row level security;
