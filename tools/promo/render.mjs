// Рендер трейлера: Vite отдаёт tools/promo/index.html, Chromium рисует кадр за кадром, ffmpeg склеивает.
//   node tools/promo/render.mjs [--out=dir] [--from=сек] [--to=сек] [--stills=сек,сек,…]
// --stills — только отдельные кадры PNG (посмотреть сцену, не рендеря всё). Кадры идут строго по порядку,
// поэтому для кадра на 30-й секунде всё равно считаются все предыдущие (быстро: без кодирования).
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const outDir = resolve(arg('out', 'promo-out'));
mkdirSync(outDir, { recursive: true });
const stills = arg('stills', '') ? arg('stills', '').split(',').map(Number) : null;

const server = await createServer({ configFile: 'vite.config.ts', logLevel: 'error', server: { port: 0 } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.error('ошибка на странице:', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.error('консоль:', m.text()); });
await page.goto(`${base}tools/promo/index.html`);
await page.waitForFunction(() => window.promo?.ready, null, { timeout: 120000 });
const { FPS, frames: total } = await page.evaluate(() => window.promo);
const from = Math.round(Number(arg('from', 0)) * FPS), to = Math.min(total, Math.round(Number(arg('to', total / FPS)) * FPS));

let ffmpeg = null;
if (!stills) {
  ffmpeg = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(outDir, 'video.mp4')], { stdio: ['pipe', 'inherit', 'inherit'] });
}
const wanted = new Set((stills ?? []).map((s) => Math.round(s * FPS)));
const last = stills ? Math.max(...wanted) : to - 1;
const started = Date.now();
for (let n = 0; n <= last; n++) {
  const keep = stills ? wanted.has(n) : n >= from;
  const url = await page.evaluate(([i, k]) => { return window.promo.frame(i, k) || null; }, [n, keep]);
  if (!keep) continue;
  const jpeg = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  if (stills) writeFileSync(join(outDir, `still-${(n / FPS).toFixed(2)}.jpg`), jpeg);
  else if (!ffmpeg.stdin.write(jpeg)) await new Promise((r) => ffmpeg.stdin.once('drain', r));
  if (n % 60 === 0) process.stdout.write(`\r${(n / FPS).toFixed(0)} с из ${(last / FPS).toFixed(0)} — ${((Date.now() - started) / 1000).toFixed(0)} с`);
}
process.stdout.write('\n');
const { cues, engine } = await page.evaluate(() => ({ cues: window.promo.cues, engine: window.promo.engine }));
writeFileSync(join(outDir, 'cues.json'), JSON.stringify({ fps: FPS, duration: total / FPS, from: from / FPS, cues, engine }));
if (ffmpeg) { ffmpeg.stdin.end(); await new Promise((r) => ffmpeg.on('close', r)); }
await browser.close();
await server.close();
console.log('готово:', outDir);
