-- A confirmed player can ask the organiser for more spots in the same squad (bring more friends).
-- The extra spots wait here until the organiser answers; accepting adds them to `spots`.
alter table player_request_members add column if not exists extra_spots int not null default 0;
alter table player_request_members add column if not exists extra_at timestamptz;
do $$ begin
  alter table player_request_members add constraint player_request_members_extra_spots_check check (extra_spots >= 0 and extra_spots <= 29);
exception when duplicate_object then null; end $$;
