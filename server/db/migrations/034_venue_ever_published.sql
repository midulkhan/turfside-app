-- When a turf first went live. A turf that has ever been published (or has bookings) keeps its
-- history and can't be deleted, even after it's unpublished; only brand-new drafts can be.
alter table venues add column if not exists first_published_at timestamptz;
update venues set first_published_at = created_at where first_published_at is null and status = 'published';
-- Turfs already removed but with bookings or a live past: treat them as having been live too.
update venues v set first_published_at = v.created_at
 where v.first_published_at is null and exists (select 1 from bookings b where b.venue_id = v.id);

-- When the owner deleted (archived) a turf. Archived turfs keep every record and stay listed under
-- the owner's "Archived"; only TurfSides admins can remove one for good.
alter table venues add column if not exists archived_at timestamptz;
update venues set archived_at = coalesce(archived_at, now()) where status = 'suspended';
