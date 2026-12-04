-- Payout account history (TurfSides Partner app). Every time an owner sets, changes or removes
-- the account their payouts go to, one row: what it was, what it became, when, and from where.
-- Kept so the owner (and TurfSides support) can see exactly what changed if a payout ever goes
-- somewhere unexpected. Rows are never updated.
--
--   action   'set' (first time), 'changed', 'removed'
--   before / after   the account as it was / became (null when there was none)
--   confirmed        true when the change was confirmed with a code emailed to the owner

create table if not exists owner_payout_account_changes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references owners(id) on delete cascade,
  action text not null check (action in ('set', 'changed', 'removed')),
  before jsonb,
  after jsonb,
  confirmed boolean not null default false,
  ip text,
  device text,
  created_at timestamptz not null default now()
);
create index if not exists owner_payout_account_changes_owner_idx on owner_payout_account_changes (owner_id, created_at desc);
