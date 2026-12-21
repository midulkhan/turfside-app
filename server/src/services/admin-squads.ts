/**
 * Admin: squads ("find players" games on a booking) and partners' promos (promo codes and turf
 * offers). Squads can be closed by an admin (no new players; those already in stay). Promos are
 * view only: partners run their own. Money is integer poisha.
 */
import { z } from 'zod';

import { one, q, tx } from '../db';
import { ApiError } from '../errors';

import { audit, type AdminAuth } from './admin-auth';
import { tellPlayer } from './admin-notify';

const actorId = (by: AdminAuth) => (by.sessionId ? by.adminId : null);
const num = (v: unknown) => Number(v ?? 0);
const likeOf = (s?: string) => (s ? `%${s.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null);
const page = { page: z.coerce.number().int().min(1).max(1000).default(1), size: z.coerce.number().int().min(1).max(100).default(30) };
/** Today in Dhaka, as SQL. */
const TODAY = "(now() at time zone 'Asia/Dhaka')::date";

// ── Squads ──────────────────────────────────────────────────────────────────

export const squadsQuery = z.object({
  q: z.string().trim().max(80).optional(),
  state: z.enum(['all', 'open', 'full', 'done', 'closed']).default('all'),
  ...page,
});

type SquadRow = {
  id: string;
  short_code: string | null;
  title: string;
  type: string;
  team_name: string | null;
  level: string;
  format: string;
  status: string;
  spots_total: number;
  spots_filled: number;
  players_total: number;
  share: string;
  created_at: Date;
  booking_id: string;
  code: string;
  day: string;
  start_min: number;
  end_min: number;
  ended: boolean;
  venue_id: string;
  venue: string;
  user_id: string;
  organiser: string;
  organiser_phone: string;
  waiting: string;
  total: string;
};

/** What the admin sees: open / full (game ahead), done (played or the booking was cancelled), closed. */
const STATE = `case when r.status in ('closed', 'cancelled') then r.status
                    when upper(b.during) <= now() or b.status not in ('confirmed', 'checked_in') then 'done'
                    when r.status = 'full' then 'full'
                    else 'open' end`;
const SQUAD_LIST = `
  select r.id, r.short_code, r.title, r.type, r.team_name, r.level, r.format, r.status, r.spots_total, r.spots_filled, r.players_total, r.share, r.created_at,
         b.id booking_id, b.code, b.day::text, b.start_min, b.end_min, upper(b.during) <= now() ended,
         v.id venue_id, v.name venue, u.id user_id, u.name organiser, u.phone organiser_phone,
         (select count(*) from player_request_members m where m.request_id = r.id and m.status = 'pending') waiting,
         ${STATE} state,
         count(*) over () total
    from player_requests r
    join bookings b on b.id = r.booking_id
    join venues v on v.id = b.venue_id
    join users u on u.id = r.user_id`;

const squadItem = (r: SquadRow & { state: string }) => ({
  id: r.id,
  shortCode: r.short_code,
  title: r.title,
  type: r.type as 'players' | 'opponent',
  teamName: r.team_name,
  level: r.level,
  format: r.format,
  state: r.state as 'open' | 'full' | 'done' | 'closed' | 'cancelled',
  paused: r.status === 'paused',
  spots: { total: r.spots_total, filled: r.spots_filled },
  playersTotal: r.players_total,
  share: num(r.share),
  createdAt: r.created_at,
  booking: { id: r.booking_id, code: r.code, day: r.day, startMin: r.start_min, endMin: r.end_min },
  venue: { id: r.venue_id, name: r.venue },
  organiser: { id: r.user_id, name: r.organiser, phone: r.organiser_phone },
  waiting: num(r.waiting),
});

export async function listSquads(f: z.infer<typeof squadsQuery>) {
  const like = likeOf(f.q);
  const rows = await q<SquadRow & { state: string }>(
    `${SQUAD_LIST}
      where ($1::text is null or r.title ilike $1 or r.team_name ilike $1 or r.short_code = upper($2) or b.code ilike $1 or v.name ilike $1 or u.name ilike $1)
        and ($3 = 'all' or ${STATE} = $3 or ($3 = 'closed' and r.status = 'cancelled'))
      order by r.created_at desc limit $4 offset $5`,
    [like, f.q ?? null, f.state, f.size, (f.page - 1) * f.size],
  );
  return { items: rows.map(squadItem), total: num(rows[0]?.total), page: f.page, size: f.size };
}

export async function getSquad(id: string) {
  const r = await one<SquadRow & { state: string; contact_phone: string | null }>(
    `${SQUAD_LIST.replace('count(*) over () total', 'count(*) over () total, r.contact_phone')} where r.id = $1`,
    [id],
  );
  if (!r) throw new ApiError('not_found', 'Squad not found.');
  const members = await q<{
    user_id: string;
    name: string;
    phone: string;
    status: string;
    spots: number;
    position: string | null;
    level: string | null;
    team_name: string | null;
    created_at: Date;
    paid_at: Date | null;
    pay_status: string | null;
    amount: string | null;
  }>(
    `select m.user_id, u.name, u.phone, m.status, m.spots, m.position, m.level, m.team_name, m.created_at, m.paid_at, p.status pay_status, p.amount
       from player_request_members m join users u on u.id = m.user_id left join payments p on p.id = m.payment_id
      where m.request_id = $1 order by m.created_at`,
    [id],
  );
  const history = await q<{ at: Date; action: string; data: Record<string, unknown> | null; who: string | null }>(
    `select l.at, l.action, l.data, a.name who from audit_log l left join admins a on a.id = l.actor_id
      where l.entity = 'squad' and l.entity_id = $1 order by l.at desc limit 20`,
    [id],
  );
  return {
    ...squadItem(r),
    contactPhone: r.contact_phone,
    members: members.map((m) => ({
      id: m.user_id,
      name: m.name,
      phone: m.phone,
      status: m.status,
      spots: m.spots,
      position: m.position,
      level: m.level,
      teamName: m.team_name,
      askedAt: m.created_at,
      paidAt: m.paid_at,
      payment: m.pay_status ? { status: m.pay_status, amount: num(m.amount) } : null,
    })),
    history: history.map((h) => ({ at: h.at, action: h.action, by: h.who, reason: typeof h.data?.reason === 'string' ? h.data.reason : null })),
  };
}

export const closeInput = z.object({ reason: z.string().trim().min(3).max(300) });

/**
 * Close a squad: it leaves the "find players" list and nobody new can ask to join. Players already
 * in (and their payments) stay, and the game still happens. Requests still waiting are turned down.
 */
export async function closeSquad(by: AdminAuth, id: string, reason: string) {
  const res = await tx(async (c) => {
    const r = (
      await c.query<{ user_id: string; title: string }>(
        "update player_requests set status = 'closed', updated_at = now() where id = $1 and status in ('open', 'paused', 'full') returning user_id, title",
        [id],
      )
    ).rows[0];
    if (!r) return null;
    const waiting = (
      await c.query<{ user_id: string }>(
        "update player_request_members set status = 'declined', decided_at = now() where request_id = $1 and status = 'pending' returning user_id",
        [id],
      )
    ).rows;
    const say = (user: string, body: string) =>
      c.query("insert into notifications (user_id, kind, title, body, data) values ($1, 'match', 'Squad closed', $2, $3)", [
        user,
        body,
        JSON.stringify({ type: 'match_closed', matchId: id }),
      ]);
    await say(r.user_id, `TurfSides closed “${r.title}”: ${reason}. Players already in still play.`);
    for (const w of waiting) await say(w.user_id, `“${r.title}” is no longer taking players.`);
    return { ...r, waiting: waiting.map((w) => w.user_id) };
  });
  if (!res) {
    const now = await one<{ status: string }>('select status from player_requests where id = $1', [id]);
    if (!now) throw new ApiError('not_found', 'Squad not found.');
    throw new ApiError('conflict', 'This squad is already closed.');
  }
  await audit(actorId(by), 'squad.close', 'squad', id, { reason });
  // App notifications were written above; these are the emails.
  await tellPlayer(res.user_id, {
    inbox: false,
    title: 'TurfSides closed your squad',
    body: `We closed “${res.title}”. Reason: ${reason}. Players already in still play.`,
    rows: [['Reason', reason]],
  });
  for (const u of res.waiting) await tellPlayer(u, { inbox: false, title: 'Squad no longer taking players', body: `“${res.title}” was closed, so your request to join was turned down.` });
  return getSquad(id);
}

// ── Promos (view only) ──────────────────────────────────────────────────────

export const promosQuery = z.object({
  q: z.string().trim().max(80).optional(),
  state: z.enum(['all', 'live', 'scheduled', 'ended', 'off']).default('all'),
  ownerId: z.string().uuid().optional(),
  ...page,
});

const PROMO_STATE = `case when not p.active then 'off'
                          when p.ends_on is not null and p.ends_on < ${TODAY} then 'ended'
                          when p.starts_on is not null and p.starts_on > ${TODAY} then 'scheduled'
                          when p.max_uses is not null and coalesce(s.uses, 0) >= p.max_uses then 'used_up'
                          else 'live' end`;

export async function listPromos(f: z.infer<typeof promosQuery>) {
  const rows = await q<{
    id: string;
    code: string;
    kind: 'percent' | 'amount';
    value: number;
    venue_ids: string[] | null;
    starts_on: string | null;
    ends_on: string | null;
    max_uses: number | null;
    per_player: number;
    min_spend: string | null;
    created_at: Date;
    owner_id: string;
    owner: string;
    state: string;
    uses: string | null;
    discount: string | null;
    sales: string | null;
    turfs: string[] | null;
    total: string;
  }>(
    `with s as (
       select promo_id, count(*) uses, coalesce(sum(promo_discount), 0) discount, coalesce(sum(total), 0) sales
         from orders where promo_id is not null and status in ('confirmed', 'completed') group by 1)
     select p.id, p.code, p.kind, p.value, p.venue_ids, p.starts_on::text, p.ends_on::text, p.max_uses, p.per_player, p.min_spend, p.created_at,
            o.id owner_id, o.name owner, ${PROMO_STATE} state, s.uses, s.discount, s.sales,
            (select array_agg(v.name order by v.name) from venues v where v.id = any(p.venue_ids)) turfs,
            count(*) over () total
       from promo_codes p join owners o on o.id = p.owner_id left join s on s.promo_id = p.id
      where ($1::text is null or p.code ilike $1 or o.name ilike $1)
        and ($2 = 'all' or ${PROMO_STATE} = $2 or ($2 = 'ended' and ${PROMO_STATE} = 'used_up'))
        and ($3::uuid is null or p.owner_id = $3)
      order by p.created_at desc limit $4 offset $5`,
    [likeOf(f.q), f.state, f.ownerId ?? null, f.size, (f.page - 1) * f.size],
  );
  return {
    items: rows.map((p) => ({
      id: p.id,
      code: p.code,
      kind: p.kind,
      /** percent: 1–90. amount: poisha off. */
      value: p.value,
      turfs: p.venue_ids ? (p.turfs ?? []) : null,
      startsOn: p.starts_on,
      endsOn: p.ends_on,
      maxUses: p.max_uses,
      perPlayer: p.per_player,
      minSpend: p.min_spend == null ? null : num(p.min_spend),
      createdAt: p.created_at,
      owner: { id: p.owner_id, name: p.owner },
      state: p.state as 'live' | 'scheduled' | 'ended' | 'used_up' | 'off',
      uses: num(p.uses),
      discountGiven: num(p.discount),
      sales: num(p.sales),
    })),
    total: num(rows[0]?.total),
    page: f.page,
    size: f.size,
  };
}

const OFFER_STATE = `case when not t.active then 'off'
                          when t.ends_on is not null and t.ends_on < ${TODAY} then 'ended'
                          when t.starts_on is not null and t.starts_on > ${TODAY} then 'scheduled'
                          else 'live' end`;

export async function listOffers(f: z.infer<typeof promosQuery>) {
  const rows = await q<{
    id: string;
    name: string;
    percent: number;
    venue_ids: string[] | null;
    weekdays: number[] | null;
    start_min: number | null;
    end_min: number | null;
    starts_on: string | null;
    ends_on: string | null;
    created_at: Date;
    owner_id: string;
    owner: string;
    state: string;
    uses: string;
    discount: string;
    turfs: string[] | null;
    total: string;
  }>(
    `select t.id, t.name, t.percent, t.venue_ids, t.weekdays, t.start_min, t.end_min, t.starts_on::text, t.ends_on::text, t.created_at,
            o.id owner_id, o.name owner, ${OFFER_STATE} state,
            (select count(*) from bookings b where b.offer_id = t.id and b.status in ('confirmed', 'checked_in', 'completed')) uses,
            (select coalesce(sum(b.offer_discount), 0) from bookings b where b.offer_id = t.id and b.status in ('confirmed', 'checked_in', 'completed')) discount,
            (select array_agg(v.name order by v.name) from venues v where v.id = any(t.venue_ids)) turfs,
            count(*) over () total
       from turf_offers t join owners o on o.id = t.owner_id
      where ($1::text is null or t.name ilike $1 or o.name ilike $1)
        and ($2 = 'all' or ${OFFER_STATE} = $2)
        and ($3::uuid is null or t.owner_id = $3)
      order by t.created_at desc limit $4 offset $5`,
    [likeOf(f.q), f.state, f.ownerId ?? null, f.size, (f.page - 1) * f.size],
  );
  return {
    items: rows.map((t) => ({
      id: t.id,
      name: t.name,
      percent: t.percent,
      turfs: t.venue_ids ? (t.turfs ?? []) : null,
      weekdays: t.weekdays,
      startMin: t.start_min,
      endMin: t.end_min,
      startsOn: t.starts_on,
      endsOn: t.ends_on,
      createdAt: t.created_at,
      owner: { id: t.owner_id, name: t.owner },
      state: t.state as 'live' | 'scheduled' | 'ended' | 'off',
      uses: num(t.uses),
      discountGiven: num(t.discount),
    })),
    total: num(rows[0]?.total),
    page: f.page,
    size: f.size,
  };
}
