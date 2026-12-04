import type { CustomerTag } from '@/api/types';

/** How each customer tag looks in the partner app. */
export const CUSTOMER_TAGS: Record<CustomerTag, { label: string; tone: 'lime' | 'info' | 'danger' }> = {
  regular: { label: 'Regular', tone: 'lime' },
  vip: { label: 'VIP', tone: 'info' },
  blocked: { label: 'Don’t book', tone: 'danger' },
};

/** "+8801711000000" → "01711000000", the way the walk-in form takes it. */
export const localPhone = (phone: string | null) => {
  const d = (phone ?? '').replace(/\D/g, '');
  return d.length >= 10 ? `0${d.slice(-10)}` : '';
};
