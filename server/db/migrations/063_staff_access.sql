-- Two kinds of staff: 'staff' (gate and walk-ins, as before) and 'full' (everything the owner can
-- do except the payout account and the staff list). Existing staff stay as they are.
alter table owner_staff add column if not exists access text not null default 'staff';
alter table owner_staff drop constraint if exists owner_staff_access_check;
alter table owner_staff add constraint owner_staff_access_check check (access in ('staff', 'full'));
