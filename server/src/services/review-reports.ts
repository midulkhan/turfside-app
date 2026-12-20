/**
 * Reported reviews. A signed-in player reports a review: it disappears for them at once, and
 * REPORTS_EMAIL gets an email with a private link to remove it for everyone or keep it. The link is
 * signed and opens a page with buttons, so a mail app that previews links can't change anything.
 */
import { cacheDel } from '../cache';
import { config } from '../config';
import { one, q } from '../db';
import { ApiError } from '../errors';
import { hmac, safeEqual } from '../lib/crypto';
import { sendEmail } from '../lib/email';
import { reviewsCacheKey } from './reviews';
import { esc } from './turf-link';
import { invalidateVenue } from './venues';

export const REASONS = { abuse: 'Rude or abusive', spam: 'Spam or advertising', false: 'Fake or untrue', other: 'Something else' } as const;
export type Reason = keyof typeof REASONS;
const isId = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

const sign = (reviewId: string) => hmac(config.PASS_SECRET ?? config.JWT_SECRET ?? '', `review-report.${reviewId}`).slice(0, 32);
const linkOk = (id: string, sig: string) => !!(config.PASS_SECRET ?? config.JWT_SECRET) && isId(id) && sig.length === 32 && safeEqual(sig, sign(id));
const link = (id: string) => `${config.PUBLIC_URL.replace(/\/+$/, '')}/review-report/${id}/${sign(id)}`;

/** Test servers (EMAIL_DRY_RUN): what would have been sent. */
export const reportEmailsForTests: { to: string; subject: string; text: string }[] = [];

export async function reportReview(userId: string, venueId: string, reviewId: string, reason: Reason) {
  const r = isId(reviewId)
    ? await one<{ author_name: string; rating: number; body: string; venue: string; user_id: string | null }>(
        `select r.author_name, r.rating, r.body, r.user_id, v.name venue from reviews r join venues v on v.id = r.venue_id
          where r.id = $1 and r.venue_id = $2 and r.hidden_at is null`,
        [reviewId, venueId],
      )
    : null;
  if (!r) throw new ApiError('not_found', 'This review is no longer there.');
  if (r.user_id === userId) throw new ApiError('invalid', 'This is your own review.');
  const today = await one<{ n: number }>("select count(*)::int n from review_reports where user_id = $1 and created_at > now() - interval '1 day'", [userId]);
  if ((today?.n ?? 0) >= 20) throw new ApiError('rate_limited', 'You’ve reported a lot of reviews today. Try again tomorrow.');
  const added = await q('insert into review_reports (review_id, user_id, reason) values ($1, $2, $3) on conflict do nothing returning review_id', [reviewId, userId, reason]);
  // The report is saved either way; a mail problem must not fail it.
  if (added.length) void notify(reviewId, r, reason).catch((e) => console.error(`[review-report] email failed: ${(e as Error).message}`));
  return { ok: true };
}

async function notify(id: string, r: { author_name: string; rating: number; body: string; venue: string }, reason: Reason) {
  const url = link(id);
  const subject = `Reported review at ${r.venue}`;
  const text = `A player reported a review.\n\nReason: ${REASONS[reason]}\nTurf: ${r.venue}\nBy: ${r.author_name}, ${r.rating} of 5\nReview: ${r.body || '(stars only)'}\n\nRemove or keep it: ${url}\n\nPlease decide within 24 hours. Don’t forward this email: the link works without signing in.`;
  if (config.EMAIL_DRY_RUN && config.NODE_ENV !== 'production') return void reportEmailsForTests.push({ to: config.REPORTS_EMAIL, subject, text });
  const html = `<!doctype html><html><body style="margin:0;background:#F3F3EF;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#161B1D">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FFFFFF;border-radius:24px"><tr><td style="padding:28px;font-size:16px;line-height:24px">
<p style="margin:0 0 12px;font-weight:700">A player reported a review</p>
<p style="margin:0 0 12px">Reason: ${esc(REASONS[reason])}<br>Turf: ${esc(r.venue)}<br>By: ${esc(r.author_name)}, ${r.rating} of 5</p>
<p style="margin:0 0 20px;background:#F3F3EF;border-radius:16px;padding:16px">${esc(r.body || '(stars only)')}</p>
<a href="${url}" style="display:block;background:#161B1D;color:#FFFFFF;text-decoration:none;text-align:center;border-radius:999px;padding:14px;font-weight:600">Remove or keep it</a>
<p style="margin:16px 0 0;font-size:14px;line-height:20px;color:#5C6468">Please decide within 24 hours. Don’t forward this email: the link works without signing in.</p>
</td></tr></table></td></tr></table></body></html>`;
  await sendEmail({ to: config.REPORTS_EMAIL, subject, html, text });
}

/** Leaves out what this player has reported. */
export async function reportedBy(userId: string, venueId: string) {
  const rows = await q<{ review_id: string }>(
    'select p.review_id from review_reports p join reviews r on r.id = p.review_id where p.user_id = $1 and r.venue_id = $2',
    [userId, venueId],
  );
  return new Set(rows.map((r) => r.review_id));
}

export const REPORT_PAGE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

/** The page behind the email's link. `act` is set when a button was pressed. */
export async function reportPage(id: string, sig: string, act?: 'remove' | 'keep') {
  const ok = linkOk(id, sig);
  if (ok && act) {
    const v = await one<{ venue_id: string }>(
      `update reviews set hidden_at = ${act === 'remove' ? 'coalesce(hidden_at, now())' : 'null'} where id = $1 returning venue_id`,
      [id],
    );
    if (v) {
      await q('update review_reports set resolved_at = now() where review_id = $1 and resolved_at is null', [id]);
      await Promise.all([cacheDel(reviewsCacheKey(v.venue_id)), invalidateVenue(v.venue_id)]);
    }
  }
  const r = ok
    ? await one<{ author_name: string; rating: number; body: string; hidden_at: Date | null; venue: string; reasons: Reason[] }>(
        `select r.author_name, r.rating, r.body, r.hidden_at, v.name venue,
                coalesce((select array_agg(distinct p.reason) from review_reports p where p.review_id = r.id), '{}') reasons
           from reviews r join venues v on v.id = r.venue_id where r.id = $1`,
        [id],
      )
    : null;
  const btn = (a: string, label: string, dark: boolean) =>
    `<button formaction="?do=${a}" style="width:100%;border:1px solid #161B1D;border-radius:999px;padding:14px;margin-top:10px;font:600 16px system-ui;cursor:pointer;${dark ? 'background:#161B1D;color:#fff' : 'background:#fff;color:#161B1D'}">${label}</button>`;
  const note = act === 'remove' ? 'Removed. Players no longer see this review.' : act === 'keep' ? 'Kept. Players can see this review.' : r?.hidden_at ? 'This review is removed.' : '';
  const body = r
    ? `<h1>Reported review</h1>${note ? `<p class="n">${note}</p>` : ''}
<p>${esc(r.venue)}<br>By ${esc(r.author_name)}, ${r.rating} of 5<br>Reported as: ${esc(r.reasons.map((x) => REASONS[x]).join(', ') || 'none')}</p>
<blockquote>${esc(r.body || '(stars only)')}</blockquote>
<form method="post" enctype="text/plain">${r.hidden_at ? btn('keep', 'Put it back', false) : btn('remove', 'Remove this review', true) + (act === 'keep' ? '' : btn('keep', 'Keep it', false))}</form>`
    : '<h1>Link not valid</h1><p>This review may already be deleted.</p>';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reported review</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F3F3EF;font:16px/24px system-ui,sans-serif;color:#161B1D;padding:16px;box-sizing:border-box}main{background:#fff;border-radius:24px;padding:24px;width:100%;max-width:400px;box-sizing:border-box}h1{font-size:20px;margin:0 0 12px}blockquote{margin:0 0 12px;background:#F3F3EF;border-radius:16px;padding:16px;overflow-wrap:anywhere}.n{background:#F1FBC4;border-radius:16px;padding:12px 16px}</style>
</head><body><main>${body}</main></body></html>`;
  return { status: r ? 200 : 404, html };
}
