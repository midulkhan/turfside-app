import { z } from 'zod';

import { config } from '../config';
import { one, q } from '../db';
import { ApiError } from '../errors';
import { sendEmail } from '../lib/email';
import { brandEmail } from './booking-emails';
import { reauthVerify } from './passwordless';

/**
 * The owner's payout account (TurfSides Partner app): where the nightly payout is sent. A mobile
 * wallet (bKash / Nagad / Rocket, an 11-digit number starting 01) or a bank account. Every change
 * is emailed to the owner, so a change they didn't make is noticed before the next payout.
 * Owners only: staff never see or change it.
 *
 * Where the money goes (method, number, bank, branch, routing) changes only with a 6-digit code
 * emailed to the owner (POST /v1/owner/me/confirm/start → ticket), so a stolen or borrowed signed-in
 * phone can't redirect payouts. Renaming alone needs no code. Every set, change and removal is
 * kept in owner_payout_account_changes (GET /v1/owner/payout-account/history).
 */

const wallet = z.object({
  method: z.enum(['bkash', 'nagad', 'rocket']),
  accountName: z.string().trim().min(2, 'Enter the name on the account.').max(120),
  accountNumber: z
    .string()
    .trim()
    .transform((s) => s.replace(/[\s-]/g, '').replace(/^\+?880/, '0'))
    .pipe(z.string().regex(/^01[3-9]\d{8}$/, 'Enter the 11-digit wallet number, like 01711000000.')),
});
const bank = z.object({
  method: z.literal('bank'),
  accountName: z.string().trim().min(2, 'Enter the name on the account.').max(120),
  accountNumber: z
    .string()
    .trim()
    .transform((s) => s.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^\d{6,20}$/, 'Enter the account number (digits only).')),
  bankName: z.string().trim().min(2, 'Enter the bank’s name.').max(120),
  branch: z.string().trim().min(2, 'Enter the branch.').max(120),
  routing: z
    .string()
    .trim()
    .regex(/^\d{9}$/, 'The routing number has 9 digits.')
    .optional()
    .or(z.literal('').transform(() => undefined)),
});
export const payoutAccountInput = z.discriminatedUnion('method', [wallet, bank]);
/** The emailed code that confirms a change of where the money goes. */
export const payoutConfirm = z.object({
  ticket: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Request a new code.').optional(),
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.').optional(),
});
type Ctx = { actorId: string; ticket?: string; code?: string; ip?: string; device?: string };

type Row = {
  method: 'bkash' | 'nagad' | 'rocket' | 'bank';
  account_name: string;
  account_number: string;
  bank_name: string | null;
  branch: string | null;
  routing: string | null;
  updated_at: Date;
};
const out = (r: Row) => ({
  method: r.method,
  accountName: r.account_name,
  accountNumber: r.account_number,
  bankName: r.bank_name,
  branch: r.branch,
  routing: r.routing,
  updatedAt: r.updated_at,
});
export const METHOD_LABEL = { bkash: 'bKash', nagad: 'Nagad', rocket: 'Rocket', bank: 'Bank' } as const;
/** "bKash ·· 0000" for emails and lists. */
export const accountShort = (a: { method: Row['method']; accountNumber: string }) => `${METHOD_LABEL[a.method]} ending ${a.accountNumber.slice(-4)}`;

export async function getPayoutAccount(ownerId: string) {
  const r = await one<Row>('select * from owner_payout_accounts where owner_id = $1', [ownerId]);
  return { account: r ? out(r) : null };
}

/** For the admin payout screens: each owner's account, by owner id. */
export async function payoutAccountsFor(ownerIds: string[]) {
  if (!ownerIds.length) return new Map<string, ReturnType<typeof out>>();
  const rows = await q<Row & { owner_id: string }>('select * from owner_payout_accounts where owner_id = any($1::uuid[])', [ownerIds]);
  return new Map(rows.map((r) => [r.owner_id, out(r)]));
}

type Account = ReturnType<typeof out>;
/** Where the money goes: a change here needs the emailed code. */
const destination = (x: Pick<Account, 'method' | 'accountNumber' | 'bankName' | 'branch' | 'routing'>) =>
  [x.method, x.accountNumber, x.bankName ?? '', x.branch ?? '', x.routing ?? ''].join('|');
const snapshot = (x: Account) => ({
  method: x.method,
  accountName: x.accountName,
  accountNumber: x.accountNumber,
  bankName: x.bankName,
  branch: x.branch,
  routing: x.routing,
});

async function record(ownerId: string, action: 'set' | 'changed' | 'removed', before: Account | null, after: Account | null, confirmed: boolean, ctx: Ctx) {
  await q(
    `insert into owner_payout_account_changes (owner_id, action, before, after, confirmed, ip, device)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      ownerId,
      action,
      before ? JSON.stringify(snapshot(before)) : null,
      after ? JSON.stringify(snapshot(after)) : null,
      confirmed,
      ctx.ip ?? null,
      ctx.device ?? null,
    ],
  );
}

export async function setPayoutAccount(ownerId: string, a: z.infer<typeof payoutAccountInput>, ctx: Ctx) {
  const before = (await getPayoutAccount(ownerId)).account;
  const isBank = a.method === 'bank';
  const next = {
    method: a.method,
    accountNumber: a.accountNumber,
    bankName: isBank ? a.bankName : null,
    branch: isBank ? a.branch : null,
    routing: isBank ? (a.routing ?? null) : null,
  };
  const moves = !before || destination(before) !== destination(next);
  if (moves) {
    if (!ctx.ticket || !ctx.code)
      throw new ApiError('invalid', 'To confirm it’s you, enter the 6-digit code we email you.', 'code');
    await reauthVerify(ctx.actorId, ctx.ticket, ctx.code, 'owner');
  }
  const r = (await one<Row>(
    `insert into owner_payout_accounts (owner_id, method, account_name, account_number, bank_name, branch, routing)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (owner_id) do update set method = excluded.method, account_name = excluded.account_name,
       account_number = excluded.account_number, bank_name = excluded.bank_name, branch = excluded.branch,
       routing = excluded.routing, updated_at = now()
     returning *`,
    [ownerId, a.method, a.accountName, a.accountNumber, isBank ? a.bankName : null, isBank ? a.branch : null, isBank ? (a.routing ?? null) : null],
  ))!;
  const after = out(r);
  if (!before) await record(ownerId, 'set', null, after, moves, ctx);
  else if (moves || before.accountName !== after.accountName) await record(ownerId, 'changed', before, after, moves, ctx);
  // Every change is emailed (a new name on the same account too); saving works even if the email doesn't go.
  if (moves || before?.accountName !== after.accountName) await changedEmail(ownerId, before, after).catch(() => {});
  return { account: after };
}

export async function removePayoutAccount(ownerId: string, ctx: Ctx) {
  const before = (await getPayoutAccount(ownerId)).account;
  const r = await one('delete from owner_payout_accounts where owner_id = $1 returning owner_id', [ownerId]);
  if (!r || !before) throw new ApiError('not_found', 'No payout account to remove.');
  await record(ownerId, 'removed', before, null, false, ctx);
  await changedEmail(ownerId, before, null).catch(() => {});
  return { account: null };
}

/** The owner's payout account history, newest first. Numbers show their last 4 digits only. */
export async function payoutAccountHistory(ownerId: string) {
  type Snap = { method: Row['method']; accountName: string; accountNumber: string; bankName: string | null; branch: string | null };
  const rows = await q<{ id: string; action: 'set' | 'changed' | 'removed'; before: Snap | null; after: Snap | null; confirmed: boolean; device: string | null; created_at: Date }>(
    'select id, action, before, after, confirmed, device, created_at from owner_payout_account_changes where owner_id = $1 order by created_at desc limit 50',
    [ownerId],
  );
  const view = (s: Snap | null) =>
    s ? { method: s.method, accountName: s.accountName, last4: s.accountNumber.slice(-4), bankName: s.bankName, branch: s.branch } : null;
  return {
    items: rows.map((r) => ({
      id: r.id,
      action: r.action,
      before: view(r.before),
      after: view(r.after),
      confirmed: r.confirmed,
      device: r.device,
      at: r.created_at.toISOString(),
    })),
  };
}

/** Test servers: the change notices that would have gone out. */
export const payoutAccountEmailsForTests: { to: string; subject: string; text: string }[] = [];

/** Emails the owner about every change: a new destination, a new name on it, or removal. */
async function changedEmail(ownerId: string, before: ReturnType<typeof out> | null, after: ReturnType<typeof out> | null) {
  const o = await one<{ name: string; email: string | null }>('select name, email from owners where id = $1', [ownerId]);
  if (!o?.email) return;
  const removed = !after;
  const subject = removed ? 'Your TurfSides payout account was removed' : before ? 'Your TurfSides payout account was changed' : 'Your TurfSides payout account is set';
  const lead = removed
    ? `Your payout account ${accountShort(before!)} (${before!.accountName}) was removed. Payouts are on hold until you add one again in the Partner app.`
    : `Payouts for your turfs will now go to ${accountShort(after)} (${after.accountName}).` + (before ? ` Before, they went to ${accountShort(before)} (${before.accountName}).` : '');
  const text = `Hi ${o.name},\n\n${lead}\n\nIf you didn’t make this change, reply to this email or call TurfSides support straight away.`;
  if (config.EMAIL_DRY_RUN) return void payoutAccountEmailsForTests.push({ to: o.email, subject, text });
  const html = brandEmail({
    preheader: removed ? 'Payouts are on hold until you add an account.' : `Payouts will now go to ${accountShort(after)}.`,
    title: removed ? 'Payout account removed' : before ? 'Payout account changed' : 'Payout account set',
    sub: removed
      ? `Hi ${o.name.trim().split(/\s+/)[0]}, payouts are on hold until you add a payout account again.`
      : `Hi ${o.name.trim().split(/\s+/)[0]}, payouts for your turfs will now go to this account.`,
    rows: [
      ...(after ? ([['Now', `${accountShort(after)} (${after.accountName})`]] as [string, string][]) : []),
      ...(before ? ([[removed ? 'Removed' : 'Before', `${accountShort(before)} (${before.accountName})`]] as [string, string][]) : []),
    ],
    note: 'If you didn’t make this change, reply to this email or call TurfSides support straight away.',
    footer: 'You got this because your TurfSides payout account changed.',
    app: 'owner',
  });
  await sendEmail({ to: o.email, toName: o.name, subject, html, text });
}
