/**
 * Every photo in storage (R2) and where it's shown: turf photos, tournament covers, player and
 * partner profile photos, offer images.
 *  - Gallery (admin): each photo with its size and where it's used; photos used nowhere can be deleted.
 *  - Optimizing: new uploads are optimized in the background (optimizeNew); an admin can optimize a
 *    photo again. Same key, same picture, smaller file: nothing that shows it changes.
 *  - Replacing (admin): a new file goes in under a new key, every place showing the old one shows
 *    the new one, and the old file is deleted a day later (media_moves).
 *  - dropUnused: called when something with photos is deleted; deletes the files nothing shows any more.
 */
import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { config } from '../config';
import { q, tx } from '../db';
import { ApiError } from '../errors';
import { MAX_PIXELS, sniff } from '../lib/image';
import { optimizeOffThread as optimize } from '../lib/image-pool';
import { deleteObject, getObject, headObject, keyOf, listObjects, publicUrl, putObject, storageEnabled, type StoredObject } from '../lib/storage';

import { audit, type AdminAuth } from './admin-auth';
import { invalidateVenue } from './venues';

const actorId = (by: AdminAuth) => (by.sessionId ? by.adminId : null);

/** Where a photo is used. `href` is the admin page for it. */
export type Use = { kind: 'turf' | 'tournament' | 'player' | 'partner' | 'offer' | 'promo' | 'receipt'; id: string; label: string; href: string };

export type Folder = 'turfs' | 'players' | 'partners' | 'offers' | 'receipts' | 'uploads' | 'other';
export const folderOf = (key: string): Folder =>
  key.startsWith('venues/') ? 'turfs' : key.startsWith('avatars/') ? 'players' : key.startsWith('owner-avatars/') ? 'partners' : key.startsWith('offers/') ? 'offers' : key.startsWith('receipts/') ? 'receipts' : key.startsWith('tmp/') ? 'uploads' : 'other';
/** Long side in pixels after optimizing: profile photos are small on screen. */
const maxSide = (key: string) => (key.startsWith('avatars/') || key.startsWith('owner-avatars/') ? 512 : key.startsWith('receipts/') ? 1600 : 1920);
const QUALITY = 80;

/** Every photo key in use, with where. */
export async function usages(): Promise<Map<string, Use[]>> {
  const map = new Map<string, Use[]>();
  const add = (k: string | null, u: Use) => {
    if (!k) return;
    const list = map.get(k);
    if (list) list.push(u);
    else map.set(k, [u]);
  };
  const [photos, covers, players, partners, promos, receipts, poolPhotos] = await Promise.all([
    q<{ url: string; venue_id: string; name: string }>('select p.url, p.venue_id, v.name from venue_photos p join venues v on v.id = p.venue_id'),
    q<{ cover_url: string; id: string; title: string; venue_id: string }>('select cover_url, id::text, title, venue_id from tournaments where cover_url is not null'),
    q<{ avatar_key: string; id: string; name: string }>('select avatar_key, id::text, name from users where avatar_key is not null'),
    q<{ avatar_key: string; id: string; name: string }>('select avatar_key, id::text, name from owners where avatar_key is not null'),
    q<{ image_url: string; id: string; code: string; title: string | null; owner_id: string | null }>(
      'select image_url, id::text, code, title, owner_id::text from promo_codes where image_url is not null',
    ),
    q<{ receipt_url: string; owner_id: string; name: string; amount: string }>(
      'select p.receipt_url, p.owner_id::text, o.name, p.amount from payouts p join owners o on o.id = p.owner_id where p.receipt_url is not null',
    ),
    q<{ url: string; venue_id: string; name: string }>('select unnest(p.photos) url, p.venue_id, v.name from pools p join venues v on v.id = p.venue_id'),
  ]);
  for (const r of photos) add(keyOf(r.url), { kind: 'turf', id: r.venue_id, label: r.name, href: `/turfs/${r.venue_id}` });
  for (const r of poolPhotos) add(keyOf(r.url), { kind: 'turf', id: r.venue_id, label: `${r.name} pool`, href: `/turfs/${r.venue_id}` });
  for (const r of covers) add(keyOf(r.cover_url), { kind: 'tournament', id: r.id, label: r.title, href: `/turfs/${r.venue_id}` });
  for (const r of players) add(r.avatar_key, { kind: 'player', id: r.id, label: r.name, href: `/players/${r.id}` });
  for (const r of partners) add(r.avatar_key, { kind: 'partner', id: r.id, label: r.name, href: `/partners/${r.id}` });
  for (const r of promos)
    add(keyOf(r.image_url), r.owner_id ? { kind: 'promo', id: r.id, label: r.code, href: '/promos' } : { kind: 'offer', id: r.id, label: r.title ?? r.code, href: '/offers' });
  for (const r of receipts) add(keyOf(r.receipt_url), { kind: 'receipt', id: r.owner_id, label: `${r.name} payout`, href: `/partners/${r.owner_id}` });
  return map;
}

// The bucket listing is cached briefly: the gallery pages through it.
let listed: { at: number; items: StoredObject[] } | null = null;
const forget = () => void (listed = null);
async function allObjects() {
  if (!listed || Date.now() - listed.at > 60_000) listed = { at: Date.now(), items: await listObjects() };
  return listed.items;
}

export const galleryQuery = z.object({
  filter: z.enum(['all', 'used', 'unused', 'big']).default('all'),
  folder: z.enum(['all', 'turfs', 'players', 'partners', 'offers', 'receipts', 'uploads', 'other']).default('all'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
});

/** "Big": over this, a photo is worth optimizing. */
const BIG = 400 * 1024;
/** Photos younger than this may still be on their way to being saved: not "unused" yet. */
let SETTLE_MS = 60 * 60_000;
/** Tests only: storage can't fake a photo's age, so tests shorten the wait. */
export const setSettleForTests = (ms: number) => void (SETTLE_MS = ms);

export async function gallery(f: z.infer<typeof galleryQuery>) {
  if (!storageEnabled()) throw new ApiError('not_configured', 'Photo storage isn’t set up on this server.');
  const [objects, uses, done] = await Promise.all([
    allObjects(),
    usages(),
    q<{ key: string; bytes_before: number; bytes_after: number; width: number | null; height: number | null; optimized_at: Date; uploaded_at: Date | null }>(
      'select key, bytes_before, bytes_after, width, height, optimized_at, uploaded_at from media_files',
    ),
  ]);
  const opt = new Map(done.map((d) => [d.key, d]));
  // Old files of replaced photos: nothing shows them, and they go on their own a day later.
  const moved = new Set((await q<{ old_key: string }>('select old_key from media_moves where deleted_at is null')).map((r) => r.old_key));
  const all = objects
    .filter((o) => !moved.has(o.key) && (f.folder === 'all' || folderOf(o.key) === f.folder))
    .map((o) => {
      const used = uses.get(o.key) ?? [];
      const d = opt.get(o.key);
      const uploadedAt = d?.uploaded_at && d.uploaded_at < o.lastModified ? d.uploaded_at : o.lastModified;
      return {
        key: o.key,
        url: publicUrl(o.key),
        folder: folderOf(o.key),
        size: o.size,
        uploadedAt,
        usedBy: used,
        /** Used nowhere, and old enough that it isn't an upload still being saved. */
        unused: !used.length && Date.now() - uploadedAt.getTime() > SETTLE_MS,
        optimized: d ? { before: d.bytes_before, after: d.bytes_after, width: d.width, height: d.height, at: d.optimized_at } : null,
      };
    });
  const counts = {
    all: all.length,
    used: all.filter((x) => x.usedBy.length).length,
    unused: all.filter((x) => x.unused).length,
    big: all.filter((x) => x.size > BIG).length,
  };
  const bytes = { all: all.reduce((t, x) => t + x.size, 0), unused: all.filter((x) => x.unused).reduce((t, x) => t + x.size, 0) };
  const list = all
    .filter((x) => (f.filter === 'used' ? x.usedBy.length > 0 : f.filter === 'unused' ? x.unused : f.filter === 'big' ? x.size > BIG : true))
    .sort((a, b) => (f.filter === 'big' ? b.size - a.size : b.uploadedAt.getTime() - a.uploadedAt.getTime()));
  return { items: list.slice((f.page - 1) * f.size, f.page * f.size), total: list.length, page: f.page, size: f.size, counts, bytes };
}

export const keysInput = z.object({ keys: z.array(z.string().min(1).max(300)).min(1).max(200) });

/** Delete photos nothing uses (an admin's choice in the gallery). Ones in use are skipped. */
export async function deleteUnused(by: AdminAuth, keys: string[]) {
  const uses = await usages();
  const objects = new Map((await allObjects()).map((o) => [o.key, o]));
  const first = new Map((await q<{ key: string; uploaded_at: Date }>('select key, uploaded_at from media_files where uploaded_at is not null')).map((r) => [r.key, r.uploaded_at]));
  let deleted = 0;
  const skipped: string[] = [];
  for (const k of keys) {
    const o = objects.get(k);
    const at = Math.min(o?.lastModified.getTime() ?? 0, first.get(k)?.getTime() ?? Infinity);
    if (uses.has(k) || (o && Date.now() - at < SETTLE_MS)) {
      skipped.push(k);
      continue;
    }
    await deleteObject(k);
    await q('delete from media_files where key = $1', [k]);
    deleted++;
  }
  forget();
  await audit(actorId(by), 'media.delete', 'media', null, { deleted, keys: keys.slice(0, 50) });
  return { deleted, skipped };
}

/** After something with photos was deleted or changed: delete the files nothing shows any more. */
export async function dropUnused(urlsOrKeys: (string | null | undefined)[]) {
  const keys = [...new Set(urlsOrKeys.map(keyOf).filter((k): k is string => !!k))];
  if (!keys.length || !storageEnabled()) return 0;
  const uses = await usages();
  let n = 0;
  for (const k of keys) {
    if (uses.has(k)) continue;
    await deleteObject(k).catch(() => {});
    await q('delete from media_files where key = $1', [k]).catch(() => {});
    n++;
  }
  forget();
  return n;
}

/**
 * Optimize one stored photo in place: same key, smaller WebP. Skipped (and remembered) when it
 * wouldn't get meaningfully smaller.
 */
async function optimizeInPlace(key: string, by: string | null, force = false, uploadedAt: Date | null = null) {
  const src = await getObject(key);
  if (!src) throw new ApiError('not_found', 'That photo isn’t in storage any more.');
  if (!sniff(src)) {
    await q(`insert into media_files (key, bytes_before, bytes_after, optimized_by, note) values ($1,$2,$2,$3,'not an image') on conflict (key) do nothing`, [key, src.byteLength, by]);
    throw new ApiError('invalid', 'That file isn’t a photo we can optimize.');
  }
  let out;
  try {
    out = await optimize(src, { max: maxSide(key), quality: QUALITY });
  } catch (e) {
    console.warn(`[media] ${key}: ${(e as Error).message}`);
    throw new ApiError('invalid', `That photo can’t be read, or it’s bigger than ${Math.round(MAX_PIXELS / 1e6)} megapixels.`);
  }
  const worth = out.bytes.byteLength < src.byteLength * 0.9 || (force && out.bytes.byteLength < src.byteLength);
  if (worth) await putObject(key, out.bytes, 'image/webp');
  const after = worth ? out.bytes.byteLength : src.byteLength;
  await q(
    `insert into media_files (key, bytes_before, bytes_after, width, height, optimized_by, optimized_at, note, uploaded_at) values ($1,$2,$3,$4,$5,$6, now(), $7, $8)
     on conflict (key) do update set bytes_before = greatest(media_files.bytes_before, excluded.bytes_before), bytes_after = excluded.bytes_after,
       uploaded_at = coalesce(media_files.uploaded_at, excluded.uploaded_at),
       width = excluded.width, height = excluded.height, optimized_by = excluded.optimized_by, optimized_at = now(), note = excluded.note`,
    [key, src.byteLength, after, worth ? out.width : out.sourceWidth, worth ? out.height : out.sourceHeight, by, worth ? null : 'already small', uploadedAt],
  );
  forget();
  return { key, before: src.byteLength, after, changed: worth, width: worth ? out.width : out.sourceWidth, height: worth ? out.height : out.sourceHeight };
}

export const optimizeInput = z.object({ key: z.string().min(1).max(300) });

export async function optimizeOne(by: AdminAuth, key: string) {
  if (folderOf(key) === 'other') throw new ApiError('invalid', 'Only TurfSides photos can be optimized.');
  const o = (await allObjects()).find((x) => x.key === key);
  const r = await optimizeInPlace(key, actorId(by), true, o?.lastModified ?? null);
  await audit(actorId(by), 'media.optimize', 'media', null, { key, before: r.before, after: r.after });
  return r;
}

/** Background: optimize photos uploaded recently that weren't done yet (a few per run). */
export async function optimizeNew(limit = 5, minAgeMs = 60_000) {
  if (!storageEnabled()) return 0;
  const done = new Set((await q<{ key: string }>('select key from media_files')).map((r) => r.key));
  const since = Date.now() - 3 * 86400_000;
  const todo = (await listObjects())
    .filter((o) => !done.has(o.key) && folderOf(o.key) !== 'other' && folderOf(o.key) !== 'uploads' && o.lastModified.getTime() > since && Date.now() - o.lastModified.getTime() >= minAgeMs)
    .slice(0, limit);
  let n = 0;
  for (const o of todo) {
    try {
      await optimizeInPlace(o.key, null, false, o.lastModified);
      n++;
    } catch (e) {
      console.warn(`[media] optimize ${o.key}: ${(e as Error).message}`);
      await q(`insert into media_files (key, bytes_before, bytes_after, note) values ($1,$2,$2,'could not optimize') on conflict (key) do nothing`, [o.key, o.size]).catch(() => {});
    }
  }
  return n;
}

/** Old files of replaced photos, a day after (pages open on the old link had time to move on). */
export async function deleteMoved(limit = 50) {
  const due = await q<{ old_key: string }>('select old_key from media_moves where deleted_at is null and delete_after <= now() order by delete_after limit $1', [limit]);
  for (const m of due) {
    await deleteObject(m.old_key).catch(() => {});
    await q('update media_moves set deleted_at = now() where old_key = $1', [m.old_key]);
    await q('delete from media_files where key = $1', [m.old_key]);
  }
  return due.length;
}

/** A photo link saved later with a replaced file's old address gets the new one. */
export async function currentUrls(urls: string[]): Promise<string[]> {
  const keys = urls.map(keyOf);
  if (!keys.some(Boolean)) return urls;
  const moves = await q<{ old_key: string; new_key: string }>('select old_key, new_key from media_moves where old_key = any($1)', [keys.filter(Boolean)]);
  if (!moves.length) return urls;
  const m = new Map(moves.map((x) => [x.old_key, x.new_key]));
  return urls.map((u, i) => {
    const k = keys[i];
    return k && m.has(k) ? publicUrl(m.get(k)!) : u;
  });
}

export const REPLACE_MAX_BYTES = 15 * 1024 * 1024;

/**
 * Replace a photo with a new file (uploaded by an admin): optimized, stored under a new key in the
 * same folder, and every place showing the old one switched to it. The old file goes a day later.
 */
export async function replace(by: AdminAuth, key: string, body: Uint8Array) {
  const folder = folderOf(key);
  if (folder === 'other' || folder === 'uploads') throw new ApiError('invalid', 'Only TurfSides photos can be replaced.');
  if (!sniff(body)) throw new ApiError('invalid', 'Upload a JPEG, PNG or WebP photo.');
  if (!(await headObject(key))) throw new ApiError('not_found', 'That photo isn’t in storage any more.');
  let out;
  try {
    out = await optimize(body, { max: maxSide(key), quality: QUALITY });
  } catch {
    throw new ApiError('invalid', `That photo can’t be read, or it’s bigger than ${Math.round(MAX_PIXELS / 1e6)} megapixels.`);
  }
  const dir = key.slice(0, key.lastIndexOf('/'));
  const next = `${dir}/${randomUUID()}.webp`;
  await putObject(next, out.bytes, 'image/webp');
  const oldUrl = publicUrl(key);
  const newUrl = publicUrl(next);
  const venues = await tx(async (c) => {
    const v = (await c.query<{ venue_id: string }>('update venue_photos set url = $2 where url = $1 returning venue_id', [oldUrl, newUrl])).rows;
    const t = (await c.query<{ venue_id: string }>('update tournaments set cover_url = $2 where cover_url = $1 or cover_url = $3 returning venue_id', [oldUrl, newUrl, key])).rows;
    await c.query('update users set avatar_key = $2 where avatar_key = $1', [key, next]);
    await c.query('update owners set avatar_key = $2 where avatar_key = $1', [key, next]);
    await c.query('update promo_codes set image_url = $2 where image_url = $1', [oldUrl, newUrl]);
    await c.query('update pools set photos = array_replace(photos, $1, $2) where $1 = any(photos)', [oldUrl, newUrl]);
    // Anything that pointed at the old key (an earlier replace) follows too.
    await c.query('update media_moves set new_key = $2 where new_key = $1', [key, next]);
    await c.query(
      `insert into media_moves (old_key, new_key, delete_after, moved_by) values ($1, $2, now() + interval '1 day', $3)
       on conflict (old_key) do update set new_key = excluded.new_key, delete_after = excluded.delete_after, deleted_at = null`,
      [key, next, actorId(by)],
    );
    await c.query(
      `insert into media_files (key, bytes_before, bytes_after, width, height, optimized_by, note) values ($1,$2,$3,$4,$5,$6,'replaced')
       on conflict (key) do nothing`,
      [next, body.byteLength, out.bytes.byteLength, out.width, out.height, actorId(by)],
    );
    return [...new Set([...v, ...t].map((r) => r.venue_id))];
  });
  for (const id of venues) await invalidateVenue(id).catch(() => {});
  forget();
  await audit(actorId(by), 'media.replace', 'media', null, { key, next, before: body.byteLength, after: out.bytes.byteLength });
  return { key: next, url: newUrl, before: body.byteLength, after: out.bytes.byteLength, width: out.width, height: out.height };
}

/** For /health and tests: is the optimizer working on this server? */
export const mediaConfigured = () => storageEnabled() && !!config.R2_PUBLIC_URL;

/** A payout receipt (a photo of the transfer), optimized and stored; its URL goes on the payout. */
export async function uploadReceipt(by: AdminAuth, ownerId: string, body: Uint8Array) {
  if (!storageEnabled()) throw new ApiError('not_configured', 'Photo storage isn’t set up on this server.');
  if (!/^[0-9a-f-]{36}$/i.test(ownerId)) throw new ApiError('invalid', 'Pick a partner.');
  if (!sniff(body)) throw new ApiError('invalid', 'Upload a JPEG, PNG or WebP photo of the receipt.');
  let out;
  try {
    out = await optimize(body, { max: 1600, quality: QUALITY });
  } catch {
    throw new ApiError('invalid', 'That photo can’t be read.');
  }
  const key = `receipts/${ownerId}/${randomUUID()}.webp`;
  await putObject(key, out.bytes, 'image/webp');
  await q(`insert into media_files (key, bytes_before, bytes_after, width, height, optimized_by, note, uploaded_at) values ($1,$2,$3,$4,$5,$6,'receipt', now()) on conflict (key) do nothing`, [
    key, body.byteLength, out.bytes.byteLength, out.width, out.height, actorId(by),
  ]);
  forget();
  return { url: publicUrl(key) };
}
