// App Store iPhone 6.3" screenshots (1206 × 2622, PNG, no alpha) from store/raw/iphone:
//   node store/make-appstore.mjs
// The raw captures come from the iOS simulator (iPhone 18 Pro, dark mode, 9:41 status bar), signed
// in as the store-review account. The logo is the brand artwork from src/ui/logo-svg.ts, never redrawn:
// only its dark ink is swapped for off-white, as the app does in dark mode.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const here = resolve('store');
const out = `${here}/appstore`;
mkdirSync(out, { recursive: true });
const firefox = '/Applications/Firefox.app/Contents/MacOS/firefox';
const work = mkdtempSync(join(tmpdir(), 'turfsides-appstore-'));
const W = 1206;
const H = 2622;

const svgConst = (name) => {
  const line = readFileSync(resolve('src/ui/logo-svg.ts'), 'utf8')
    .split('\n')
    .find((l) => l.startsWith(`export const ${name}`));
  return JSON.parse(line.slice(line.indexOf('=') + 1).trim().replace(/;$/, ''));
};
const wordmark = svgConst('WORDMARK_SVG').replace(/#161B1D/g, '#F2F4F1');

const SHOTS = [
  ['01-today', '1-home', 'Your turf today,', 'at a glance'],
  ['02-scan', '5-scan', 'Scan tickets', 'at the gate'],
  ['03-bookings', '2-bookings', 'App and walk-in', 'bookings in one list'],
  ['04-earnings', '3-earnings', 'Earnings and', 'payouts, clear'],
  ['05-manage', '4-more', 'Run every turf', 'from your phone'],
];

const PHONE_W = 880;
for (const [name, shot, line1, line2] of SHOTS) {
  const html = `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}html,body{width:${W}px;height:${H}px;overflow:hidden}
body{position:relative;color:#F2F4F1;font-family:Inter,"SF Pro Display",-apple-system,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased;
background:radial-gradient(900px 760px at 85% 0%,rgba(221,248,92,.16) 0%,transparent 70%),radial-gradient(900px 900px at 0% 78%,rgba(255,90,31,.10) 0%,transparent 70%),#12171A}
.logo{position:absolute;top:120px;left:0;right:0;display:flex;justify-content:center}.logo svg{height:58px;width:auto}
h1{position:absolute;top:240px;left:60px;right:60px;text-align:center;font-weight:800;letter-spacing:-.03em;line-height:1.06;font-size:96px}
h1 span{color:#DDF85C}
.phone{position:absolute;left:${(W - PHONE_W) / 2}px;top:560px;width:${PHONE_W}px;padding:18px;border-radius:104px;background:#0B0E10;border:4px solid #2A3236;box-shadow:0 0 0 1px #000,0 40px 100px rgba(0,0,0,.55),0 0 120px rgba(221,248,92,.14)}
.screen{border-radius:86px;overflow:hidden}.screen img{display:block;width:100%}
</style>
<div class="logo">${wordmark}</div>
<h1>${line1}<br><span>${line2}</span></h1>
<div class="phone"><div class="screen"><img src="file://${here}/raw/iphone/${shot}.png"></div></div>`;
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
