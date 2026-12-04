import { z } from 'zod';

import { config } from '../config';
import { one, q } from '../db';
import { ApiError } from '../errors';
import { sendEmail } from '../lib/email';
import { brandEmail } from './booking-emails';

/**
 * The owner's payout account (TurfSides Partner app): where the nightly payout is sent. A mobile
 * wallet (bKash / Nagad / Rocket, an 11-digit number starting 01) or a bank account. Every change
 * is emailed to the owner, so a change they didn't make is noticed before the next payout.
 * Owners only: staff never see or change it.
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

export async function setPayoutAccount(ownerId: string, a: z.infer<typeof payoutAccountInput>) {
  const before = (await getPayoutAccount(ownerId)).account;
  const isBank = a.method === 'bank';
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
  const changed = !before || before.method !== after.method || before.accountNumber !== after.accountNumber || before.bankName !== after.bankName;
  if (changed) await changedEmail(ownerId, before, after).catch(() => {}); // saving works even if the email doesn't go
  return { account: after };
}

export async function removePayoutAccount(ownerId: string) {
  const r = await one('delete from owner_payout_accounts where owner_id = $1 returning owner_id', [ownerId]);
  if (!r) throw new ApiError('not_found', 'No payout account to remove.');
  return { account: null };
}

/** Test servers: the change notices that would have gone out. */
export const payoutAccountEmailsForTests: { to: string; subject: string; text: string }[] = [];

async function changedEmail(ownerId: string, before: ReturnType<typeof out> | null, after: ReturnType<typeof out>) {
  const o = await one<{ name: string; email: string | null }>('select name, email from owners where id = $1', [ownerId]);
  if (!o?.email) return;
  const subject = before ? 'Your TurfSides payout account was changed' : 'Your TurfSides payout account is set';
  const text =
    `Hi ${o.name},\n\nPayouts for your turfs will now go to ${accountShort(after)} (${after.accountName}).` +
    (before ? ` Before, they went to ${accountShort(before)}.` : '') +
    `\n\nIf you didn’t make this change, reply to this email or call TurfSides support straight away.`;
  if (config.EMAIL_DRY_RUN) return void payoutAccountEmailsForTests.push({ to: o.email, subject, text });
  const html = brandEmail({
    preheader: `Payouts will now go to ${accountShort(after)}.`,
    title: before ? 'Payout account changed' : 'Payout account set',
    sub: `Hi ${o.name.trim().split(/\s+/)[0]}, payouts for your turfs will now go to this account.`,
    rows: [
      ['Now', `${accountShort(after)} (${after.accountName})`],
      ...(before ? ([['Before', `${accountShort(before)} (${before.accountName})`]] as [string, string][]) : []),
    ],
    note: 'If you didn’t make this change, reply to this email or call TurfSides support straight away.',
    footer: 'You got this because your TurfSides payout account changed.',
  });
  await sendEmail({ to: o.email, toName: o.name, subject, html, text });
}
