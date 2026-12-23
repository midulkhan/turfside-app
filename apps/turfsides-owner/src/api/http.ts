import { tokens } from './tokens';
import { ApiError, type ApiErrorCode, type Session } from './types';

/** "TurfSides Partner · iPhone 16 · iOS 27.0", shown under the owner's Signed-in devices. */
let DEVICE = encodeURIComponent('TurfSides Partner · Phone');
export function setDeviceLabel(label: string) {
  DEVICE = encodeURIComponent(label.slice(0, 60));
}

/** Set EXPO_PUBLIC_API_URL in .env to point the app at another server (e.g. a local one). */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || 'https://api.turfsides.com').replace(/\/+$/, '');

const KNOWN = new Set<ApiErrorCode>([
  'invalid',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'slot_taken',
  'payment_failed',
  'hold_expired',
  'rate_limited',
  'not_configured',
  'internal',
]);

type Options = {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Send the owner's token (and refresh it once on 401). Default true. */
  auth?: boolean;
  signal?: AbortSignal;
  idempotencyKey?: string;
  timeoutMs?: number;
};

const isAbort = (e: unknown) => e instanceof Error && e.name === 'AbortError';
/** Developer-style validation text is replaced with something an owner can act on. */
const looksTechnical = (m: string) => /expected .* received|must (be|have) .*(type|property)|body\/|querystring/i.test(m);

/**
 * One refresh at a time. The API rotates the refresh token on every use and ends every session if an
 * old one is ever reused, so parallel 401s must all wait for the same rotation.
 */
let refreshing: Promise<boolean> | null = null;
export function refreshTokens(): Promise<boolean> {
  refreshing ??= (async () => {
    await tokens.load();
    const rt = tokens.refresh; // the newest stored token, read right before refreshing
    if (!rt) return false;
    try {
      const s = await send<Session>('POST', '/v1/owner/auth/refresh', { body: { refreshToken: rt }, auth: false });
      if (tokens.refresh !== rt) return false; // signed out, or in again, while this was on its way
      await tokens.set(s.accessToken, s.refreshToken);
      return true;
    } catch (e) {
      // Only a definite rejection signs the owner out; a network blip keeps the session.
      if (tokens.refresh === rt && e instanceof ApiError && (e.code === 'unauthorized' || e.code === 'invalid')) {
        await tokens.clear();
        tokens.emitExpired();
      }
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function send<T>(method: string, path: string, o: Options): Promise<T> {
  const url = new URL(API_URL + path);
  Object.entries(o.query ?? {}).forEach(([k, v]) => v !== undefined && v !== null && v !== '' && url.searchParams.set(k, String(v)));

  // X-Inbox 2: this version can show every kind of notification (older ones crashed on new kinds).
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Device': DEVICE, 'X-Inbox': '2' };
  if (o.body !== undefined) headers['Content-Type'] = 'application/json';
  if (o.idempotencyKey) headers['Idempotency-Key'] = o.idempotencyKey;
  if (o.auth !== false) {
    if (refreshing) await refreshing; // it would only be turned away with the old token
    await tokens.load();
    if (tokens.access) headers.Authorization = `Bearer ${tokens.access}`;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 15_000);
  const onAbort = () => ctrl.abort();
  o.signal?.addEventListener('abort', onAbort);

  let res: Response;
  let text: string;
  try {
    res = await fetch(url.toString(), {
      method,
      headers,
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      signal: ctrl.signal,
    });
    text = await res.text(); // in here too: an answer can stall halfway
  } catch (e) {
    if (o.signal?.aborted) throw e;
    throw new ApiError(
      'network',
      isAbort(e) ? 'TurfSides took too long to answer. Try again.' : 'Can’t reach TurfSides. Check your connection.',
    );
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', onAbort);
  }

  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // not JSON (a hosting error page)
  }
  if (res.ok) return data as T;

  const err = (data as { error?: { code?: string; message?: string; field?: string } } | null)?.error;
  // Not an answer from TurfSides (a hosting firewall or error page in front of it): a connection
  // problem, never a reason to sign out or blame the form.
  if (!err && res.status !== 401) {
    throw new ApiError(res.status >= 500 ? 'internal' : 'network', 'Can’t reach TurfSides right now. Try again in a minute.');
  }
  const code = (
    err?.code && KNOWN.has(err.code as ApiErrorCode)
      ? err.code
      : res.status === 401
        ? 'unauthorized'
        : res.status >= 500
          ? 'internal'
          : 'invalid'
  ) as ApiErrorCode;
  let message = err?.message ?? (res.status >= 500 ? 'Something went wrong on our side. Try again.' : 'That didn’t work. Try again.');
  if (code === 'invalid' && looksTechnical(message)) message = 'Something isn’t filled in correctly. Check the fields and try again.';
  throw new ApiError(code, message, err?.field);
}

/** JSON request to the TurfSides API with the owner's token, refresh-on-401, timeouts and typed errors. */
export async function request<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, o: Options = {}): Promise<T> {
  try {
    return await send<T>(method, path, o);
  } catch (e) {
    if (o.auth !== false && e instanceof ApiError && e.code === 'unauthorized' && tokens.refresh) {
      if (await refreshTokens()) return send<T>(method, path, o);
    }
    throw e;
  }
}
