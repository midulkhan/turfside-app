-- Payment gateway settings, kept by the admin team (batman): SSLCommerz, bKash, Nagad, Rocket,
-- Bangla QR. One row per gateway. Plain fields (store ID, merchant number, username) are in
-- `fields`; passwords, keys and secrets are in `secrets`, encrypted by the API (AES-256-GCM) and
-- never sent back to a browser, only "set, ends in 4f2a".
--
-- Saving here does not yet change checkout: the app still pays through bKash as set in the
-- API's environment. Each gateway is wired into checkout separately, once its merchant account
-- is ready.

create table if not exists payment_gateways (
  id text primary key check (id in ('sslcommerz', 'bkash', 'nagad', 'rocket', 'bangla_qr')),
  enabled boolean not null default false,
  mode text not null default 'sandbox' check (mode in ('sandbox', 'live')),
  fields jsonb not null default '{}'::jsonb,
  secrets jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into payment_gateways (id) values ('sslcommerz'), ('bkash'), ('nagad'), ('rocket'), ('bangla_qr')
  on conflict (id) do nothing;
alter table payment_gateways enable row level security;
