/**
 * optimizeOffThread: the same as optimize() in lib/image, done in a worker thread so the API keeps
 * answering meanwhile. One worker, one photo at a time; it stops after a minute with nothing to do.
 * Without the worker file (running from source) it optimizes in this thread.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

import { optimize, type Optimized } from './image';

const file = join(__dirname, 'image-worker.js');
let worker: Worker | null = null;
let idle: NodeJS.Timeout | null = null;
let seq = 0;
const waiting = new Map<number, { ok: (r: Optimized) => void; fail: (e: Error) => void }>();

function getWorker() {
  if (worker) return worker;
  const w = new Worker(file);
  w.unref();
  w.on('message', (m: { id: number; ok?: Optimized; error?: string }) => {
    const p = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.ok) p?.ok(m.ok);
    else p?.fail(new Error(m.error ?? 'optimize failed'));
    if (!waiting.size) {
      idle = setTimeout(() => void stop(), 60_000);
      idle.unref();
    }
  });
  const crash = (e: Error) => {
    for (const p of waiting.values()) p.fail(e);
    waiting.clear();
    if (worker === w) worker = null;
  };
  w.on('error', crash);
  w.on('exit', () => crash(new Error('optimizer stopped')));
  worker = w;
  return w;
}

async function stop() {
  const w = worker;
  worker = null;
  if (w && !waiting.size) await w.terminate();
}

export function optimizeOffThread(input: Uint8Array, opts: { max: number; quality?: number }): Promise<Optimized> {
  if (!existsSync(file)) return optimize(input, opts);
  if (idle) clearTimeout(idle);
  idle = null;
  return new Promise((ok, fail) => {
    const id = ++seq;
    waiting.set(id, { ok, fail });
    const copy = input.slice(); // its own buffer, handed over to the worker
    getWorker().postMessage({ id, input: copy, ...opts }, [copy.buffer]);
  });
}
