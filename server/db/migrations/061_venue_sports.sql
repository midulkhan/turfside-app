-- What a turf can be booked for: football, cricket, badminton (one or more). Existing turfs are
-- football pitches. Pitch sizes (formats) are separate and stay required whatever the sports.
alter table venues add column if not exists sports text[] not null default '{football}';
alter table venues drop constraint if exists venues_sports_check;
alter table venues add constraint venues_sports_check
  check (cardinality(sports) between 1 and 3 and sports <@ array['football', 'cricket', 'badminton']::text[]);
