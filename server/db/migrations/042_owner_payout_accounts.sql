-- Where TurfSides sends each owner's payouts, set from the TurfSides Partner app: a bKash, Nagad
-- or Rocket wallet, or a bank account. One per owner; the admin payout screens show it.

create table if not exists owner_payout_accounts (
  owner_id uuid primary key references owners(id) on delete cascade,
  method text not null check (method in ('bkash', 'nagad', 'rocket', 'bank')),
  account_name text not null check (length(account_name) between 2 and 120),
  account_number text not null check (length(account_number) between 6 and 30),
  bank_name text check (bank_name is null or length(bank_name) <= 120),
  branch text check (branch is null or length(branch) <= 120),
  routing text check (routing is null or length(routing) <= 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
