// App Store iPhone 6.3" screenshots (1206 × 2622, PNG, no alpha) from store/raw/iphone:
//   node store/make-appstore.mjs          (iPhone, to store/appstore)
//   node store/make-appstore.mjs ipad     (iPad 13", 2752 × 2064, from store/raw/ipad to store/appstore-ipad;
//                                          captures: an iPad held sideways on a local server with demo turfs)
// The raw captures come from the iOS simulator (dark mode, 9:41 status bar) on a local test server
// with demo turfs and bookings. The logo is the brand artwork from apps/turfsides-owner/src/ui/logo-svg.ts, never redrawn:
// only its dark ink is swapped for off-white, as the app does in dark mode.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ipad = process.argv[2] === 'ipad';
const here = resolve('store');
const out = `${here}/${ipad ? 'appstore-ipad' : 'appstore'}`;
mkdirSync(out, { recursive: true });
const firefox = '/Applications/Firefox.app/Contents/MacOS/firefox';
const work = mkdtempSync(join(tmpdir(), 'turfsides-appstore-'));
const W = ipad ? 2752 : 1206;
const H = ipad ? 2064 : 2622;

const svgConst = (name) => {
  const line = readFileSync(resolve('apps/turfsides-owner/src/ui/logo-svg.ts'), 'utf8')
    .split('\n')
    .find((l) => l.startsWith(`export const ${name}`));
  return JSON.parse(line.slice(line.indexOf('=') + 1).trim().replace(/;$/, ''));
};
const wordmark = svgConst('WORDMARK_SVG').replace(/#161B1D/g, '#F2F4F1');

const SHOTS = [
  ['01-find', '1-explore', 'Find a turf', 'near you'],
  ['02-book', '2-turf', 'Pick a time,', 'book in seconds'],
  ['03-bookings', '3-bookings', 'All your games', 'in one place'],
  ['04-ticket', '4-ticket', 'Your ticket,', 'ready at the gate'],
  ['05-saved', '5-saved', 'Keep your', 'favourite turfs'],
];

// The device frame: width, distance from the top, and the corners of the frame and the screen.
const D = ipad ? { w: 2260, top: 408, r: 66, sr: 46, logoTop: 84, h1Top: 190, h1: 104 } : { w: 880, top: 560, r: 104, sr: 86, logoTop: 120, h1Top: 240, h1: 96 };
const RAW = ipad ? 'ipad' : 'iphone';
for (const [name, shot, line1, line2] of SHOTS) {
  const html = `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}html,body{width:${W}px;height:${H}px;overflow:hidden}
body{position:relative;color:#F2F4F1;font-family:Inter,"SF Pro Display",-apple-system,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased;
background:radial-gradient(900px 760px at 85% 0%,rgba(221,248,92,.16) 0%,transparent 70%),radial-gradient(900px 900px at 0% 78%,rgba(255,90,31,.10) 0%,transparent 70%),#12171A}
.logo{position:absolute;top:${D.logoTop}px;left:0;right:0;display:flex;justify-content:center}.logo svg{height:58px;width:auto}
h1{position:absolute;top:${D.h1Top}px;left:60px;right:60px;text-align:center;font-weight:800;letter-spacing:-.03em;line-height:1.06;font-size:${D.h1}px}
h1 span{color:#DDF85C}
.phone{position:absolute;left:${(W - D.w) / 2}px;top:${D.top}px;width:${D.w}px;padding:18px;border-radius:${D.r}px;background:#0B0E10;border:4px solid #2A3236;box-shadow:0 0 0 1px #000,0 40px 100px rgba(0,0,0,.55),0 0 120px rgba(221,248,92,.14)}
.screen{border-radius:${D.sr}px;overflow:hidden}.screen img{display:block;width:100%}
</style>
<div class="logo">${wordmark}</div>
<h1>${line1}${ipad ? ' ' : '<br>'}<span>${line2}</span></h1>
<div class="phone"><div class="screen"><img src="file://${here}/raw/${RAW}/${shot}.png"></div></div>`;
  const file = join(work, `${name}.html`);
  writeFileSync(file, html);
  const profile = join(work, 'profile');
  mkdirSync(profile, { recursive: true });
  const png = `${out}/${name}.png`;
  execFileSync(firefox, ['--headless', '--profile', profile, '--screenshot', png, `--window-size=${W},${H}`, `file://${file}`], { stdio: 'ignore' });
  // App Store wants no alpha channel.
  execFileSync('sips', ['-s', 'format', 'jpeg', png, '--out', `${png}.jpg`], { stdio: 'ignore' });
  execFileSync('sips', ['-s', 'format', 'png', `${png}.jpg`, '--out', png], { stdio: 'ignore' });
  execFileSync('rm', [`${png}.jpg`]);
  console.log(png);
}
