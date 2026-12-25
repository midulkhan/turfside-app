import { config } from '../config';
import { ApiError } from '../errors';
import { emailEnabled, sendEmail } from '../lib/email';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * A turf owner signed up as an early partner on the website's lock page: email the team
 * (PARTNER_SIGNUP_EMAIL) through the API's own mail sender. Nothing is stored.
 * `phone` is the 10 national digits (validated by the route).
 */
export async function partnerInterest(input: { turfName: string; phone: string; page?: string }) {
  if (!emailEnabled()) throw new ApiError('not_configured', 'Email isn’t set up on the server.');
  const turf = input.turfName.replace(/\s+/g, ' ').trim();
  const phone = `0${input.phone}`;
  const shown = `${phone.slice(0, 5)} ${phone.slice(5)}`;
  const when = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', dateStyle: 'medium', timeStyle: 'short' });
  const rows: [string, string][] = [
    ['Turf', turf],
    ['Phone', shown],
    ['Signed up', `${when} (Dhaka)`],
    ['Page', input.page || '–'],
  ];
  await sendEmail({
    to: config.PARTNER_SIGNUP_EMAIL,
    subject: `New early partner: ${turf}`,
    text: `A turf owner signed up as an early partner.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nCall them to set up their turf.\n\nTurfSides`,
    html: `<!doctype html><html><body style="margin:0;background:#F3F3EF;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#161B1D">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FFFFFF;border-radius:24px;padding:28px">
<tr><td><p style="margin:0 0 14px;font-size:16px;font-weight:700">A turf owner signed up as an early partner.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:15px;line-height:22px">${rows
      .map(
        ([k, v]) =>
          `<tr><td style="padding:4px 16px 4px 0;color:#5C6468">${k}</td><td style="padding:4px 0"><strong>${k === 'Phone' ? `<a href="tel:${phone}" style="color:#161B1D">${esc(v)}</a>` : esc(v)}</strong></td></tr>`,
      )
      .join('')}</table>
<p style="margin:16px 0 0;font-size:15px">Call them to set up their turf.</p></td></tr></table>
<p style="margin:16px 0 0;font-size:12px;color:#8A9196">TurfSides · early partner sign-ups</p>
</td></tr></table></body></html>`,
  });
  return { ok: true };
}
