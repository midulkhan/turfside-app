/**
 * Telling partners and players what TurfSides did: every admin action that touches them (turf
 * approved, paused, put back, edited, deleted; payout sent or undone; fee received; commission
 * changed; account blocked; review report decided; refund sent) goes to their app inbox (pushed)
 * and to their email, in the TurfSides email design (brandEmail).
 *
 * Never fails the admin action: the inbox row is written, the email is sent in the background and
 * a failure is only logged. Test servers (EMAIL_DRY_RUN) keep the emails in noticesForTests.
 */
import { config } from '../config';
import { one, q } from '../db';
import { sendEmail } from '../lib/email';
import { kickPush } from '../lib/push';

import { appLine, brandEmail } from './booking-emails';

const PARTNER_WEB = 'https://partner.turfsides.com';

export const noticesForTests: { to: string; who: 'owner' | 'player'; subject: string; text: string }[] = [];

export const taka = (poisha: number) =>
  `৳${(poisha / 100).toLocaleString('en-US', { minimumFractionDigits: poisha % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

type Notice = {
  /** Inbox and push title, and the email's headline. */
  title: string;
  /** Inbox and push text (short), also the email's first line. */
  body: string;
  /** Email subject; default: the title. */
  subject?: string;
  /** Detail rows in the email. */
  rows?: [string, string][];
  /** Extra line under the details. */
  note?: string;
  /** Button; default: open the partner dashboard / TurfSides. */
  button?: { href: string; label: string } | null;
};

function mail(who: 'owner' | 'player', to: string, name: string | null, n: Notice) {
  const first = name?.trim().split(/\s+/)[0];
  const subject = n.subject ?? n.title;
  const button = n.button === undefined ? (who === 'owner' ? { href: PARTNER_WEB, label: 'Open TurfSides Partner' } : { href: config.SITE_URL, label: 'Open TurfSides' }) : n.button;
  const text = [
    first ? `Hi ${first},` : 'Hi,',
    '',
    n.body,
    ...(n.rows?.length ? ['', ...n.rows.map(([l, v]) => `${l}: ${v}`)] : []),
    ...(n.note ? ['', n.note] : []),
    ...(button ? ['', `${button.label}: ${button.href}`] : []),
    '',
    'Questions? Reply to this email.',
    appLine(who),
    'TurfSides',
  ].join('\n');
  if (config.EMAIL_DRY_RUN && config.NODE_ENV !== 'production') {
    noticesForTests.push({ to, who, subject, text });
    if (noticesForTests.length > 200) noticesForTests.shift();
    return;
  }
  const html = brandEmail({
    preheader: n.body,
    title: n.title,
    sub: n.body,
    rows: n.rows,
    button: button ?? undefined,
    note: n.note ?? 'Questions? Reply to this email and the TurfSides team will help.',
    footer: who === 'owner' ? 'You got this because you have a turf on TurfSides.' : 'You got this because you have a TurfSides account.',
    app: who,
  });
  void sendEmail({ to, toName: name ?? undefined, subject, html, text }).catch((e) => console.error(`[notice] email to ${who} failed: ${(e as Error).message}`));
}

/** Tell a partner: their inbox (pushed to the partner app) and email. `inbox: false` = email only. */
export async function tellOwner(ownerId: string | null | undefined, n: Notice & { venueId?: string | null; inbox?: boolean }) {
  if (!ownerId) return;
  try {
    const o = await one<{ email: string | null; name: string | null }>('select email, name from owners where id = $1 and deleted_at is null', [ownerId]);
    if (!o) return;
    if (n.inbox !== false) {
      await q('insert into owner_notices (owner_id, venue_id, title, body) values ($1, $2, $3, $4)', [ownerId, n.venueId ?? null, n.title.slice(0, 120), n.body.slice(0, 500)]);
      kickPush();
    }
    if (o.email) mail('owner', o.email, o.name, n);
  } catch (e) {
    console.error(`[notice] owner ${ownerId}: ${(e as Error).message}`);
  }
}

/**
 * Tell a player: their notifications (pushed to the app) and email. `inbox: false` when the caller
 * already wrote the notification row (or the player can't open the app, e.g. blocked).
 */
export async function tellPlayer(userId: string | null | undefined, n: Notice & { kind?: 'booking' | 'payment' | 'promo' | 'match'; data?: Record<string, unknown>; inbox?: boolean }) {
  if (!userId) return;
  try {
    const u = await one<{ email: string | null; name: string | null }>('select email, name from users where id = $1 and deleted_at is null', [userId]);
    if (!u) return;
    if (n.inbox !== false) {
      await q('insert into notifications (user_id, kind, title, body, data) values ($1, $2, $3, $4, $5)', [userId, n.kind ?? 'booking', n.title, n.body, n.data ? JSON.stringify(n.data) : null]);
      kickPush();
    }
    if (u.email) mail('player', u.email, u.name, n);
  } catch (e) {
    console.error(`[notice] player ${userId}: ${(e as Error).message}`);
  }
}
