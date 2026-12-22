#!/usr/bin/env node
/**
 * Screenshot a page with the real GPU and print what the glass cost.
 *   node shot.mjs <url> <out.png> [--size 1280x720] [--dpr 2] [--until "js"] [--wait 300] [--crop x,y,w,h] [--eval "js"]
 * Needs the playwright package and Google Chrome. Looks for playwright from the current folder upward.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';
const [url, out, ...rest] = process.argv.slice(2);
const arg = (n, d) => { const i = rest.indexOf('--' + n); return i < 0 ? d : rest[i + 1]; };
const { chromium } = createRequire(join(process.cwd(), 'x.js'))('playwright');
const [width, height] = arg('size', '1280x720').split('x').map(Number);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width, height }, deviceScaleFactor: +arg('dpr', 2), reducedMotion: arg('motion', 'no-preference') });
const errors = [];
p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()));
await p.goto(url);
// Ready means the glass has drawn a few frames and settled on an ink colour, or fell back.
const ready = arg('until', "window.stage && (stage.active === false || (stage.uploads > 0 && (!stage.raf || stage.frames > 20)))");
await p.waitForFunction(ready, null, { timeout: 9000 }).catch(() => errors.push('never became ready: ' + ready));
await p.waitForTimeout(+arg('wait', 300));
const js = arg('eval'); if (js) console.log('eval', JSON.stringify(await p.evaluate(js)));
if (js) await p.waitForTimeout(400);
const crop = arg('crop'); const c = crop?.split(',').map(Number);
await p.screenshot({ path: out, ...(c && { clip: { x: c[0], y: c[1], width: c[2], height: c[3] } }) });
console.log(JSON.stringify(await p.evaluate(() => window.stage?.stats?.())));
if (errors.length) console.log('errors', errors.slice(0, 8));
await b.close();
