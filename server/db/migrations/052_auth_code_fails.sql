-- Wrong guesses on a code over its whole life. `attempts` counts guesses on the current code
-- and goes back to 0 when a new code is sent; the daily per-inbox limit adds up `fails`, so
-- sending a new code doesn't reset it.
alter table auth_codes add column if not exists fails int not null default 0 check (fails >= 0);
update auth_codes set fails = attempts where fails < attempts;
