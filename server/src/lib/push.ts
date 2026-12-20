import { config } from '../config';
import { q } from '../db';

/**
 * Push notifications through Expo's push service (it forwards to Firebase on Android and
 * Apple on iOS, using the credentials uploaded to the EAS project).
 *
 * Outbox: every row in `notifications` is pushed once. Code anywhere (inside transactions
 * too) just inserts the row; `kickPush()` after a request, plus a slow timer, sends whatever
 * is waiting. A notification is never pushed twice, even with several server processes
 * (`for update skip locked`).
 */
const EXPO_SEND = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS = 'https://exp.host/--/api/v2/push/getReceipts';
const BATCH = 100; // Expo's limit per request
const MAX_AGE_MIN = 30; // older unsent news is not worth a buzz any more

export const isExpoToken = (t: string) => /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,}\]$/.test(t);

type Row = { id: string; user_id: string; kind: string; title: string; body: string; data: Record<string, unknown> | null };
type Ticket = { id?: string; status: 'ok' | 'error'; message?: string; details?: { error?: string } };
export type PushTicket = Ticket;

/** Other news to push each run (partner inbox), registered at start-up so this file imports no services. */
const sources: ((send: (m: object[]) => Promise<Ticket[]>) => Promise<number>)[] = [];
export const addPushSource = (fn: (typeof sources)[number]) => void sources.push(fn);
type Receipt = { status: 'ok' | 'error'; message?: string; details?: { error?: string } };

let running: Promise<void> | null = null;
let again = false;
let lastRun = { at: null as string | null, sent: 0, error: null as string | null };
/**
 * Expo accepting a message (a "ticket") isn't delivery. Whether Firebase/Apple actually took it
 * shows up later in a "receipt" — e.g. `InvalidCredentials` when the EAS project has no FCM key.
 */
let delivery = { checkedAt: null as string | null, delivered: 0, failed: 0, lastError: null as string | null };
const pendingReceipts: { id: string; token: string; at: number }[] = [];
export const pushStatus = () => ({ ...lastRun, delivery });

/** Send waiting notifications now (coalesced: one run at a time, one follow-up if asked again). */
export function kickPush() {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await flush();
        for (const s of sources) lastRun = { ...lastRun, sent: lastRun.sent + (await s((m) => send(m))) };
      } while (again);
      await checkReceipts().catch(() => {});
      lastRun = { ...lastRun, at: new Date().toISOString(), error: null }; // healthy (even if nothing to send)
    } catch (e) {
      lastRun = { ...lastRun, at: new Date().toISOString(), error: String((e as Error).message ?? e).slice(0, 200) };
    } finally {
      running = null;
    }
  })();
  return running;
}

/** While the process is up, also look every few seconds (news made outside a request). */
export function startPushLoop(everyMs = 5000) {
  const t = setInterval(() => void kickPush(), everyMs);
  t.unref?.();
  return () => clearInterval(t);
}

async function flush() {
  // Claim a batch atomically: marked as pushed in the same statement that reads it.
  const rows = await q<Row>(
    `update notifications n set pushed_at = now()
      where n.id in (select id from notifications
                      where pushed_at is null and created_at > now() - make_interval(mins => $1)
                      order by created_at limit 200 for update skip locked)
      returning n.id, n.user_id, n.kind, n.title, n.body, n.data`,
    [MAX_AGE_MIN],
  );
  if (!rows.length) return;
  const users = [...new Set(rows.map((r) => r.user_id))];
  // Only people who have notifications switched on, on every phone they're signed in on.
  const tokens = await q<{ user_id: string; token: string; unread: number }>(
    `select t.user_id, t.token,
            (select count(*) from notifications x where x.user_id = t.user_id and x.read_at is null)::int unread
       from push_tokens t join users u on u.id = t.user_id
       left join sessions s on s.id = t.session_id
      where t.user_id = any($1) and u.notify_enabled and u.deleted_at is null
        and (t.session_id is null or s.revoked_at is null) -- signed out everywhere (e.g. password reset)`,
    [users],
  );
  const byUser = new Map<string, { token: string; unread: number }[]>();
  for (const t of tokens) byUser.set(t.user_id, [...(byUser.get(t.user_id) ?? []), t]);

  const messages = rows.flatMap((r) =>
    (byUser.get(r.user_id) ?? []).map((t) => ({
      to: t.token,
      title: r.title,
      body: r.body,
      sound: 'default',
      priority: 'high',
      channelId: 'default',
      badge: t.unread,
      // The app opens the matching screen from these (same as tapping it in the list).
      data: { notificationId: r.id, kind: r.kind, ...(r.data ?? {}) },
    })),
  );
  let sent = 0;
  for (let i = 0; i < messages.length; i += BATCH) {
    const chunk = messages.slice(i, i + BATCH);
    const tickets = await send(chunk);
    sent += chunk.length;
    // An uninstalled app / revoked permission: forget that token.
    const dead = tickets.flatMap((t, k) => (t.status === 'error' && t.details?.error === 'DeviceNotRegistered' ? [chunk[k]!.to] : []));
    if (dead.length) await q('delete from push_tokens where token = any($1)', [dead]);
    tickets.forEach((t, k) => {
      if (t.status === 'ok' && t.id) pendingReceipts.push({ id: t.id, token: chunk[k]!.to, at: Date.now() });
      else if (t.status === 'error') noteFailure(t);
    });
  }
  lastRun = { ...lastRun, sent: lastRun.sent + sent };
}

function noteFailure(r: Receipt) {
  delivery = { ...delivery, failed: delivery.failed + 1, lastError: `${r.details?.error ?? 'Error'}: ${r.message ?? ''}`.slice(0, 300) };
}

/** Receipts are ready a little after sending; check them, prune dead tokens, note failures. */
async function checkReceipts() {
  if (config.PUSH_DRY_RUN) return;
  const ready = pendingReceipts.filter((p) => Date.now() - p.at > 20_000).slice(0, 300);
  if (!ready.length) return;
  const res = await fetch(EXPO_RECEIPTS, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(config.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${config.EXPO_ACCESS_TOKEN}` } : {}),
    },
    body: JSON.stringify({ ids: ready.map((p) => p.id) }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return; // try again next time
  const json = (await res.json().catch(() => ({}))) as { data?: Record<string, Receipt> };
  const receipts = json.data ?? {};
  const dead: string[] = [];
  for (const p of ready) {
    const r = receipts[p.id];
    // Not there yet: keep it for a while; give up on it after half an hour.
    if (!r) {
      if (Date.now() - p.at < 30 * 60_000) continue;
    } else if (r.status === 'ok') delivery = { ...delivery, delivered: delivery.delivered + 1, lastError: null };
    else {
      noteFailure(r);
      if (r.details?.error === 'DeviceNotRegistered') dead.push(p.token);
    }
    pendingReceipts.splice(pendingReceipts.indexOf(p), 1);
  }
  delivery = { ...delivery, checkedAt: new Date().toISOString() };
  if (dead.length) await q('delete from push_tokens where token = any($1)', [dead]);
}

export async function send(messages: unknown[], split = false): Promise<Ticket[]> {
  if (config.PUSH_DRY_RUN) {
    sentForTests.push(...(messages as object[]));
    return messages.map(() => ({ status: 'ok' as const }));
  }
  const res = await fetch(EXPO_SEND, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(config.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${config.EXPO_ACCESS_TOKEN}` } : {}),
    },
    body: JSON.stringify(messages),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    data?: Ticket[];
    errors?: { code?: string; message: string; details?: Record<string, string[]> }[];
  };
  // Tokens from two Expo projects (the app moved to another Expo account; older installs keep the
  // old one) can't share a request. Expo lists which token is whose: send each project's apart.
  const mixed = json.errors?.find((e) => e.code === 'PUSH_TOO_MANY_EXPERIENCE_IDS')?.details;
  if (mixed && !split) {
    const to = (m: unknown) => (m as { to: string }).to;
    const tickets: Ticket[] = messages.map(() => ({ status: 'error', message: 'not sent' }));
    for (const tokens of Object.values(mixed)) {
      const at = messages.flatMap((m, i) => (tokens.includes(to(m)) ? [i] : []));
      if (!at.length) continue;
      // One project failing must not stop the other's.
      const got = await send(at.map((i) => messages[i]), true).catch((e): Ticket[] =>
        at.map(() => ({ status: 'error', message: String((e as Error).message ?? e) })),
      );
      at.forEach((i, k) => got[k] && (tickets[i] = got[k]));
    }
    return tickets;
  }
  if (!res.ok || !json.data) throw new Error(`expo push ${res.status}: ${json.errors?.[0]?.message ?? 'no tickets'}`);
  return json.data;
}

/** Test servers (PUSH_DRY_RUN): what would have been sent. */
export const sentForTests: object[] = [];
