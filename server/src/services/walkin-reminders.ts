import { config } from '../config';
import { one, q } from '../db';
import { emailEnabled, sendEmail } from '../lib/email';
import { sendSms } from '../lib/sms';
import { clock } from './booking-emails';
import { ticketById } from './tickets';

/**
 * Reminders for walk-ins (and each week of a weekly booking): about a day before the game, the
 * customer gets an email with their ticket link, and an SMS when an SMS gateway is set up.
 * Once per ticket (`orders.reminded_at` is the claim). Not for tickets booked less than 12 hours
 * ahead or in the last 3 hours (they were just told), and not when the owner turned reminders off.
 * Runs from the every-minute job.
 */

const HOURS_BEFORE = 24;

/** Test servers: reminders that would have gone out. */
export const remindersForTests: { to: string; subject: string; text: string; sms: boolean; code: string }[] = [];

export async function sendWalkinReminders(limit = 50) {
  const due = await q<{ order_id: string; lead: string }>(
    `select o.id order_id,
            (select b.id from bookings b where b.order_id = o.id and b.status = 'confirmed' order by b.day, b.start_min limit 1) lead
       from orders o join venues v on v.id = o.venue_id join owners w on w.id = v.owner_id
      where o.source = 'walkin' and o.status = 'confirmed' and o.reminded_at is null and w.walkin_reminders
        and exists (select 1 from bookings b where b.order_id = o.id and b.status = 'confirmed'
                     and lower(b.during) > now() + interval '1 hour'
                     and lower(b.during) <= now() + make_interval(hours => $1)
                     and lower(b.during) - o.created_at > interval '12 hours')
        and o.created_at < now() - interval '3 hours'
      order by o.created_at limit $2`,
    [HOURS_BEFORE, limit],
  );
  let sent = 0;
  for (const d of due) {
    if (!d.lead) continue;
    // The claim: only one process sends each reminder.
    const claimed = await one('update orders set reminded_at = now() where id = $1 and reminded_at is null returning id', [d.order_id]);
    if (!claimed) continue;
    try {
      if (await remind(d.lead)) sent++;
    } catch {
      // A reminder is a courtesy: a failed send isn't retried (the customer has their ticket).
    }
  }
  return sent;
}

async function remind(bookingId: string) {
  const t = await ticketById(bookingId);
  if (t.status !== 'confirmed') return false;
  const v = t.venue;
  const when = `${new Date(`${t.day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' })} at ${clock(t.start)}`;
  const subject = `Reminder: your game at ${v.name}, ${when}`;
  const first = (t.name ?? '').trim().split(/\s+/)[0] || 'there';
  const text = `Hi ${first},\n\nSee you at ${v.name} (${[v.area, v.city].filter(Boolean).join(', ')}) on ${when}.\nTicket ${t.code}: ${t.url}\n\nShow the QR code on your ticket at the gate.\n\nTurfSides`;
  const sms = `TurfSides: ${v.name}, ${when}. Ticket ${t.code}: ${t.url}`;
  const phone10 = (t.phone ?? '').replace(/\D/g, '').slice(-10);
  const smsOn = config.SMS_PROVIDER === 'http' && /^1\d{9}$/.test(phone10);

  if (config.EMAIL_DRY_RUN && config.NODE_ENV !== 'production') {
    if (t.email) remindersForTests.push({ to: t.email, subject, text, sms: smsOn, code: t.code });
    return !!t.email;
  }
  let ok = false;
  if (t.email && emailEnabled()) {
    const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
    const html = `<!doctype html><html><body style="margin:0;background:#F3F3EF;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#161B1D">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FFFFFF;border-radius:24px;padding:28px"><tr><td>
<p style="margin:0 0 8px;font-size:16px">Hi ${esc(first)},</p>
<p style="margin:0 0 16px;font-size:16px;line-height:24px">See you at <b>${esc(v.name)}</b> on <b>${esc(when)}</b>.</p>
<p style="margin:0 0 20px"><a href="${esc(t.url)}" style="display:inline-block;background:#161B1D;color:#FFFFFF;text-decoration:none;border-radius:999px;padding:12px 20px;font-weight:600">Open ticket ${esc(t.code)}</a></p>
<p style="margin:0;font-size:14px;line-height:21px;color:#5C6468">Show the QR code on your ticket at the gate.</p>
</td></tr></table><p style="margin:16px 0 0;font-size:12px;color:#8A9196">TurfSides · Book a turf. Find your squad.</p></td></tr></table></body></html>`;
    await sendEmail({ to: t.email, toName: t.name ?? undefined, subject, html, text });
    ok = true;
  }
  if (smsOn) {
    await sendSms(phone10, sms).catch(() => undefined);
    ok = true;
  }
  return ok;
}

/** The owner's switch for walk-in reminders. */
export async function getReminderSetting(ownerId: string) {
  const r = await one<{ walkin_reminders: boolean }>('select walkin_reminders from owners where id = $1', [ownerId]);
  return { reminders: r?.walkin_reminders ?? true, sms: config.SMS_PROVIDER === 'http' };
}
export async function setReminderSetting(ownerId: string, on: boolean) {
  await q('update owners set walkin_reminders = $2 where id = $1', [ownerId, on]);
  return getReminderSetting(ownerId);
}
