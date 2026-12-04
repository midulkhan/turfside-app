import type { PayoutAccount, PayoutMethod } from '@/api/types';

export const PAYOUT_METHODS: { key: PayoutMethod; label: string }[] = [
  { key: 'bkash', label: 'bKash' },
  { key: 'nagad', label: 'Nagad' },
  { key: 'rocket', label: 'Rocket' },
  { key: 'bank', label: 'Bank' },
];

/** "bKash ending 0000" / "BRAC Bank ending 9012". */
export const payoutAccountShort = (a: PayoutAccount) =>
  `${a.method === 'bank' ? (a.bankName ?? 'Bank') : PAYOUT_METHODS.find((m) => m.key === a.method)!.label} ending ${a.accountNumber.slice(-4)}`;
