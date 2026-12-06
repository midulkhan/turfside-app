-- A refresh token swapped on behalf of an older one whose answer never reached the phone (the retry
-- grace in auth.refresh). Such a token was never seen by the phone, so a later retry of the older
-- token may follow it on to its successor instead of reading as a stolen copy.
alter table sessions add column if not exists rotated_on_retry boolean not null default false;
alter table owner_sessions add column if not exists rotated_on_retry boolean not null default false;
