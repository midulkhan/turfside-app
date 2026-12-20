-- Players can report a review. TurfSides support looks at it and hides it or keeps it; a hidden
-- review is kept (so its writer can't simply post it again) but is shown to nobody and doesn't count.
create table if not exists review_reports (
  review_id uuid not null references reviews(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  reason text not null check (reason in ('abuse', 'spam', 'false', 'other')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  primary key (review_id, user_id)
);
create index if not exists review_reports_user_idx on review_reports(user_id);
alter table review_reports enable row level security;
alter table reviews add column if not exists hidden_at timestamptz;

create or replace function refresh_venue_rating() returns trigger language plpgsql security definer set search_path = public as $$
declare vid text := coalesce(new.venue_id, old.venue_id);
begin
  update venues v set
    rating = coalesce((select round(avg(r.rating)::numeric, 1) from reviews r where r.venue_id = vid and r.hidden_at is null), 0),
    review_count = (select count(*) from reviews r where r.venue_id = vid and r.hidden_at is null)
  where v.id = vid;
  return coalesce(new, old);
end $$;
