/**
 * Photo optimizing, all in JavaScript/WebAssembly (nothing native, so it runs on shared hosting):
 * read a JPEG, PNG or WebP, turn a phone photo the right way up (EXIF orientation), shrink it to
 * fit `max` pixels on the long side, and save it as WebP.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import decodeWebp, { init as initDecode } from '@jsquash/webp/decode.js';
import encodeWebp, { init as initEncode } from '@jsquash/webp/encode.js';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { simd } from 'wasm-feature-detect';

type Pixels = { data: Uint8ClampedArray; width: number; height: number };

// The WebAssembly files ship in public/og next to dist/ (two levels up from src/lib from source).
const dir = () => [join(__dirname, '..', 'public', 'og'), join(__dirname, '..', '..', 'public', 'og')].find((d) => existsSync(d)) ?? join(__dirname, '..', 'public', 'og');

let ready: Promise<void> | null = null;
function setup() {
  ready ??= (async () => {
    const fast = await simd();
    const [dec, enc] = await Promise.all([readFile(join(dir(), 'webp_dec.wasm')), readFile(join(dir(), fast ? 'webp_enc_simd.wasm' : 'webp_enc.wasm'))]);
    // locateFile: the bundle has no import.meta.url to find the .wasm by; we hand it over compiled.
    // (Both take the compiled module first; their typings only list the options.)
    const opts = { locateFile: (f: string) => f };
    type Init = (m: WebAssembly.Module, o: object) => Promise<unknown>;
    await (initDecode as unknown as Init)(await WebAssembly.compile(dec), opts);
    await (initEncode as unknown as Init)(await WebAssembly.compile(enc), opts);
  })().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

export const MAX_PIXELS = 40_000_000; // ~6300×6300: anything bigger is refused, not decoded

export function sniff(b: Uint8Array): 'jpeg' | 'png' | 'webp' | null {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP') return 'webp';
  return null;
}

/** EXIF orientation (1–8) of a JPEG, 1 when there's none. */
export function jpegOrientation(b: Uint8Array): number {
  let i = 2;
  while (i + 4 < b.length && b[i] === 0xff) {
    const marker = b[i + 1]!;
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (marker === 0xe1 && String.fromCharCode(...b.subarray(i + 4, i + 8)) === 'Exif') {
      const t = i + 10; // TIFF header
      const le = b[t] === 0x49;
      const u16 = (o: number) => (le ? b[o]! | (b[o + 1]! << 8) : (b[o]! << 8) | b[o + 1]!);
      const u32 = (o: number) => (le ? (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16)) + b[o + 3]! * 0x1000000 : b[o]! * 0x1000000 + ((b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!));
      const ifd = t + u32(t + 4);
      const n = u16(ifd);
      for (let k = 0; k < n; k++) {
        const e = ifd + 2 + k * 12;
        if (e + 12 > b.length) break;
        if (u16(e) === 0x0112) return u16(e + 8) || 1;
      }
      return 1;
    }
    if (marker === 0xda) break; // image data starts: no EXIF before it
    i += 2 + len;
  }
  return 1;
}

async function decode(b: Uint8Array): Promise<Pixels> {
  const kind = sniff(b);
  if (kind === 'jpeg') {
    const img = jpeg.decode(b, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: MAX_PIXELS / 1e6, maxMemoryUsageInMB: 600 });
    return orient({ data: new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.length), width: img.width, height: img.height }, jpegOrientation(b));
  }
  if (kind === 'png') {
    const img = PNG.sync.read(Buffer.from(b));
    if (img.width * img.height > MAX_PIXELS) throw new Error('too big');
    return { data: new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.length), width: img.width, height: img.height };
  }
  if (kind === 'webp') {
    await setup();
    const img = await decodeWebp(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
    return { data: img.data, width: img.width, height: img.height };
  }
  throw new Error('not an image');
}

/** Turn the pixels as EXIF says (2–8: mirrored and/or rotated). */
function orient(p: Pixels, o: number): Pixels {
  if (o < 2 || o > 8) return p;
  const swap = o >= 5;
  const w = swap ? p.height : p.width;
  const h = swap ? p.width : p.height;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < p.height; y++)
    for (let x = 0; x < p.width; x++) {
      let nx = x;
      let ny = y;
      switch (o) {
        case 2: nx = p.width - 1 - x; break;
        case 3: nx = p.width - 1 - x; ny = p.height - 1 - y; break;
        case 4: ny = p.height - 1 - y; break;
        case 5: nx = y; ny = x; break;
        case 6: nx = p.height - 1 - y; ny = x; break;
        case 7: nx = p.height - 1 - y; ny = p.width - 1 - x; break;
        case 8: nx = y; ny = p.width - 1 - x; break;
      }
      const s = (y * p.width + x) * 4;
      const d = (ny * w + nx) * 4;
      out[d] = p.data[s]!;
      out[d + 1] = p.data[s + 1]!;
      out[d + 2] = p.data[s + 2]!;
      out[d + 3] = p.data[s + 3]!;
    }
  return { data: out, width: w, height: h };
}

/** Shrink so the long side is at most `max` (area average: sharp, no jagged edges). */
function shrink(p: Pixels, max: number): Pixels {
  const scale = max / Math.max(p.width, p.height);
  if (scale >= 1) return p;
  const w = Math.max(1, Math.round(p.width * scale));
  const h = Math.max(1, Math.round(p.height * scale));
  const out = new Uint8ClampedArray(w * h * 4);
  const fx = p.width / w;
  const fy = p.height / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * fy);
    const y1 = Math.min(p.height, Math.max(y0 + 1, Math.floor((y + 1) * fy)));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * fx);
      const x1 = Math.min(p.width, Math.max(x0 + 1, Math.floor((x + 1) * fx)));
      let r = 0, g = 0, b = 0, a = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const s = (yy * p.width + xx) * 4;
          r += p.data[s]!;
          g += p.data[s + 1]!;
          b += p.data[s + 2]!;
          a += p.data[s + 3]!;
        }
      const n = (y1 - y0) * (x1 - x0);
      const d = (y * w + x) * 4;
      out[d] = r / n;
      out[d + 1] = g / n;
      out[d + 2] = b / n;
      out[d + 3] = a / n;
    }
  }
  return { data: out, width: w, height: h };
}

export type Optimized = { bytes: Uint8Array; width: number; height: number; sourceWidth: number; sourceHeight: number };

/** Any photo → WebP that fits `max` pixels on its long side, at `quality` (0–100). */
export async function optimize(input: Uint8Array, opts: { max: number; quality?: number }): Promise<Optimized> {
  const src = await decode(input);
  const p = shrink(src, opts.max);
  await setup();
  const out = await encodeWebp(p as unknown as ImageData, { quality: opts.quality ?? 80, method: 4 });
  return { bytes: new Uint8Array(out), width: p.width, height: p.height, sourceWidth: src.width, sourceHeight: src.height };
}
