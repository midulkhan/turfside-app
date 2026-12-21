/**
 * Runs photo optimizing off the main thread (bundled on its own as dist/image-worker.js): encoding a
 * big photo takes about a second of CPU, which would otherwise hold up every other request.
 */
import { parentPort } from 'node:worker_threads';

import { optimize } from './image';

parentPort!.on('message', (m: { id: number; input: Uint8Array; max: number; quality?: number }) => {
  optimize(m.input, { max: m.max, quality: m.quality }).then(
    (r) => parentPort!.postMessage({ id: m.id, ok: r }, [r.bytes.buffer as ArrayBuffer]),
    (e: Error) => parentPort!.postMessage({ id: m.id, error: e.message }),
  );
});
