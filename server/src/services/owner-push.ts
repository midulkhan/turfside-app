import { one, q } from '../db';
import { isExpoToken, type PushTicket } from '../lib/push';
import { notifications } from './owner-dash';
import { actingOwner } from './owner-staff';

/**
 * Push for the TurfSides Partner app. A partner's news is their inbox (new booking, cancellation,
 * review, team sign-up); each item is sent once to every phone they're signed in on, newest
 * items only (from when the phone was first registered). `owner_push_state.pushed_until` is how
 * far each partner has got; moving it is the claim, so two server processes never both send.
 */

export async function saveOwnerPushToken(ownerId: string, sessionId: string, token: string, platform: 'ios' | 'android') {
  if (!isExpoToken(token)) return;
  await q(
    `insert into owner_push_tokens (token, owner_id, session_id, platform) values ($1, $2, $3, $4)
     on conflict (token) do update set owner_id = excluded.owner_id, session_id = excluded.session_id,
       platform = excluded.platform, updated_at = now()`,
    [token, ownerId, sessionId, platform],
  );
  // Start from now: a phone registering never gets a burst of old news.
  await q('insert into owner_push_state (owner_id) values ($1) on conflict (owner_id) do nothing', [ownerId]);
}

export async function deleteOwnerPushToken(ownerId: string, token: string) {
  await q('delete from owner_push_tokens where token = $1 and owner_id = $2', [token, ownerId]);
}

/** Send each partner's new inbox items. `send` is the Expo sender from lib/push. */
export async function pushOwnerNews(send: (messages: object[]) => Promise<PushTicket[]>) {
  const owners = await q<{ owner_id: string; pushed_until: Date; raw: string }>(
    `select s.owner_id, s.pushed_until, s.pushed_until::text raw from owner_push_state s join owners o on o.id = s.owner_id
      where o.notify_enabled and o.deleted_at is null
        and exists (select 1 from owner_push_tokens t left join owner_sessions x on x.id = t.session_id
                     where t.owner_id = s.owner_id and (t.session_id is null or x.revoked_at is null))`,
  );
  let sent = 0;
  for (const o of owners) {
    const inbox = await notifications((await actingOwner(o.owner_id)).ownerId, 20); // staff get their owner's news
    const fresh = inbox.items.filter((i) => new Date(i.at) > o.pushed_until).reverse(); // oldest first
    if (!fresh.length) continue;
    const until = new Date(Math.max(...fresh.map((i) => new Date(i.at).getTime())));
    const claimed = await one<{ owner_id: string }>(
      'update owner_push_state set pushed_until = $2 where owner_id = $1 and pushed_until = $3::timestamptz returning owner_id',
      [o.owner_id, until, o.raw], // exact stored value (JS dates drop microseconds)
    );
    if (!claimed) continue; // another process sent these
    const tokens = await q<{ token: string }>(
      `select t.token from owner_push_tokens t left join owner_sessions x on x.id = t.session_id
        where t.owner_id = $1 and (t.session_id is null or x.revoked_at is null)`,
      [o.owner_id],
    );
    const multi = new Set(inbox.items.map((i) => i.venue.id)).size > 1;
    const messages = fresh.flatMap((i) =>
      tokens.map((t) => ({
        to: t.token,
        title: i.title,
        body: multi ? `${i.venue.name} · ${i.body}` : i.body,
        sound: 'default',
        priority: 'high',
        channelId: 'default',
        badge: inbox.unread,
        // The app opens the matching screen (booking, reviews, tournament) from these.
        data: { kind: i.kind, ref: i.ref, id: i.id, partner: true },
      })),
    );
    if (!messages.length) continue;
    const tickets = await send(messages);
    sent += messages.length;
    const dead = tickets.flatMap((t, k) => (t.status === 'error' && t.details?.error === 'DeviceNotRegistered' ? [messages[k]!.to] : []));
    if (dead.length) await q('delete from owner_push_tokens where token = any($1)', [dead]);
  }
  return sent;
}
