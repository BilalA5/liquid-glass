#!/usr/bin/env node
/**
 * Checks a page that uses liquid glass, on the real GPU. The page must expose the stage as window.stage.
 *   node check.mjs <url> [--only draws,contrast,...]      exits 1 if anything fails
 * Pages run side by side; the timing check runs last, alone, so nothing competes for the GPU.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';
const url = process.argv[2], only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;
const { chromium } = createRequire(join(process.cwd(), 'x.js'))('playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
let failed = 0; const lines = [];
const say = (ok, name, detail) => { if (!ok) failed++; lines.push(`${ok ? 'pass' : 'FAIL'}  ${name.padEnd(16)} ${detail}`); };
const open = async (o = {}, query = '') => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, ...o });
  p.problems = []; p.on('pageerror', (e) => p.problems.push(e.message)); p.on('console', (m) => ['error', 'warning'].includes(m.type()) && p.problems.push(m.text()));
  await p.goto(url + query);
  await p.waitForFunction(() => window.stage && (stage.active === false || stage.uploads > 0), null, { timeout: 9000 }).catch(() => p.problems.push('never became ready'));
  return p;
};
/** Stop the film and wait for the loop to go to sleep. */
const settle = async (p) => { await p.evaluate(() => document.querySelectorAll('video').forEach((v) => v.pause())); await p.waitForFunction(() => stage.active === false || !stage.raf, null, { timeout: 6000 }).catch(() => {}); await p.waitForTimeout(350); };

const luminance = (r, g, b) => { const f = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
async function contrast(p) {
  const texts = await p.evaluate(() => {
    const out = [], c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    for (const g of document.querySelectorAll('[data-liquid]')) {
      const w = document.createTreeWalker(g, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) { if (!w.currentNode.data.trim()) continue; const r = document.createRange(); r.selectNodeContents(w.currentNode); const b = r.getBoundingClientRect(); if (b.width < 2) continue;
        const el = w.currentNode.parentElement, st = getComputedStyle(el); c.fillStyle = st.color; c.fillRect(0, 0, 1, 1);
        out.push({ text: w.currentNode.data.trim().slice(0, 24), x: b.x, y: b.y, width: b.width, height: b.height, ink: [...c.getImageData(0, 0, 1, 1).data], big: parseFloat(st.fontSize) >= 24 }); }
    }
    return out;
  });
  await p.addStyleTag({ content: '[data-liquid], [data-liquid] * { color: transparent !important; transition: none !important }' });
  const res = [];
  for (const t of texts) {
    const png = (await p.screenshot({ clip: t })).toString('base64');
    const px = await p.evaluate(async (b64) => { const i = new Image(); i.src = 'data:image/png;base64,' + b64; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return [...x.getImageData(0, 0, c.width, c.height).data]; }, png);
    const L = []; for (let i = 0; i < px.length; i += 4) L.push(luminance(px[i], px[i + 1], px[i + 2]));
    L.sort((a, b) => a - b);
    const ink = luminance(...t.ink), bg = ink > 0.4 ? L[Math.floor(L.length * 0.95)] : L[Math.floor(L.length * 0.05)];
    res.push({ text: t.text, need: t.big ? 3 : 4.5, ratio: (Math.max(ink, bg) + 0.05) / (Math.min(ink, bg) + 0.05) });
  }
  return res;
}

const checks = {
  async draws() { const p = await open(); const s = await p.evaluate(() => stage.stats()); say(s.active && !p.problems.length, 'draws', s.active ? `${s.canvas.join('x')}, ${s.tables} tables built in ${s.buildMs} ms${p.problems.length ? '; ' + p.problems[0] : ''}` : 'fell back: ' + p.problems.join()); await p.close(); },
  async sleeps() { const p = await open(); await settle(p); const a = await p.evaluate(() => stage.frames); await p.waitForTimeout(900); const b = await p.evaluate(() => stage.frames); say(a === b, 'sleeps', `${b - a} redraws in 0.9 s with the film paused`); await p.close(); },
  async contrast() {
    const p = await open(), worst = [];
    for (const t of [0.6, 3, 5]) { await p.evaluate((t) => { for (const v of document.querySelectorAll('video')) { v.pause(); v.currentTime = t; } }, t); await p.waitForTimeout(500); await settle(p); worst.push(...await contrast(p)); await p.evaluate(() => document.head.lastElementChild.remove()); }
    const bad = worst.filter((r) => r.ratio < r.need).sort((a, b) => a.ratio - b.ratio), low = worst.sort((a, b) => a.ratio / a.need - b.ratio / b.need)[0];
    say(!bad.length, 'contrast', low ? `lowest ${low.ratio.toFixed(2)} on "${low.text}" (needs ${low.need}), 3 moments, ${worst.length} readings${bad.length ? `, ${bad.length} too low` : ''}` : 'no text on glass'); await p.close();
  },
  async fallback() { const p = await open({}, (url.includes('?') ? '&' : '?') + 'fallback'); const s = await p.evaluate(() => ({ a: stage.active, c: !!document.querySelector('.liquid-canvas'), f: getComputedStyle(document.querySelector('[data-liquid]')).backdropFilter })); say(!s.a && !s.c && s.f !== 'none', 'fallback', `plain CSS glass, ${s.f}`); await p.close(); },
  async reducedMotion() { const p = await open({ reducedMotion: 'reduce' }); await p.waitForTimeout(900); const s = await p.evaluate(() => ({ playing: [...document.querySelectorAll('video')].some((v) => !v.paused), a: stage.active })); say(!s.playing && s.a, 'reduced motion', s.playing ? 'the film still plays' : 'film held on a still, glass kept'); await p.close(); },
  async contextLoss() { const p = await open(); const r = await p.evaluate(async () => { const x = stage.gl.getExtension('WEBGL_lose_context'), wait = (ms) => new Promise((f) => setTimeout(f, ms)); x.loseContext(); await wait(150); const lost = stage.el.dataset.liquidState; stage.gl.getError(); /* reports the loss itself, once */ x.restoreContext(); await wait(900); return [lost, stage.el.dataset.liquidState, stage.gl.getError()]; }); say(r[0] === 'fallback' && r[1] === 'on' && !r[2], 'context loss', `${r[0]} while lost, ${r[1]} after, error ${r[2]}`); await p.close(); },
  async narrow() { const p = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true }); const o = await p.evaluate(() => [...document.querySelectorAll('[data-liquid], [data-liquid] button, [data-liquid] a')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < -41 || r.right > innerWidth + 41 || (!e.matches('[style*=translate], [role=slider]') && (r.left < 0 || r.right > innerWidth))); }).length); say(!o, '390 px wide', o ? `${o} controls run off the screen` : 'everything fits'); await p.close(); },
};
const names = Object.keys(checks).filter((n) => !only || only.includes(n));
for (let i = 0; i < names.length; i += 3) await Promise.all(names.slice(i, i + 3).map((n) => checks[n]().catch((e) => say(false, n, e.message.split('\n')[0]))));
if (!only || only.includes('cost')) { const p = await open({ deviceScaleFactor: 2 }); await settle(p); const ms = await p.evaluate(() => stage.active ? stage.benchmark(40) : null); say(ms !== null && ms < 4, 'cost', `${ms} ms of GPU per redraw at 2880x1800`); }
console.log(url + '\n' + lines.join('\n'));
await browser.close(); process.exit(failed ? 1 : 0);
