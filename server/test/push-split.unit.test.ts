import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../src/db', () => ({ q: vi.fn() }));
vi.mock('../src/config', () => ({ config: { PUSH_DRY_RUN: false } }));
const { send } = await import('../src/lib/push');

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
afterEach(() => vi.unstubAllGlobals());

it('sends tokens from two Expo projects apart, and keeps the tickets in order', async () => {
  const calls: string[][] = [];
  vi.stubGlobal('fetch', async (_: string, o: { body: string }) => {
    const to = (JSON.parse(o.body) as { to: string }[]).map((m) => m.to);
    calls.push(to);
    if (to.includes('old1') && to.includes('new1'))
      return reply(400, {
        errors: [{ code: 'PUSH_TOO_MANY_EXPERIENCE_IDS', message: 'mixed', details: { '@a/turfsides': ['old1'], '@b/turfsides': ['new1', 'new2'] } }],
      });
    return reply(200, { data: to.map((id) => ({ status: 'ok', id })) });
  });
  const got = await send([{ to: 'new1' }, { to: 'old1' }, { to: 'new2' }]);
  expect(calls.slice(1)).toEqual([['old1'], ['new1', 'new2']]);
  expect(got.map((t) => t.id)).toEqual(['new1', 'old1', 'new2']);
});

it('one project failing does not stop the other', async () => {
  vi.stubGlobal('fetch', async (_: string, o: { body: string }) => {
    const to = (JSON.parse(o.body) as { to: string }[]).map((m) => m.to);
    if (to.length === 2)
      return reply(400, { errors: [{ code: 'PUSH_TOO_MANY_EXPERIENCE_IDS', message: 'mixed', details: { a: ['old1'], b: ['new1'] } }] });
    return to[0] === 'old1' ? reply(403, { errors: [{ message: 'no access' }] }) : reply(200, { data: [{ status: 'ok', id: 'x' }] });
  });
  const got = await send([{ to: 'old1' }, { to: 'new1' }]);
  expect(got.map((t) => t.status)).toEqual(['error', 'ok']);
});
