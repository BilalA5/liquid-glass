#!/usr/bin/env node
/**
 * What the glass costs, measured two ways that have to agree.
 *   node bench.mjs <url> [<url> ...] [--size 1440x900] [--dpr 2]
 * Run it with nothing else busy. Needs the playwright package and Google Chrome.
 *
 * draw    one redraw of the glass, wall clock: many redraws, then wait for the GPU to finish. Median of 9 runs.
 * timer   the same redraw by the GPU's own timer, taken under the same load, so at the same clock speed.
 * linear  time per redraw in long runs over short runs. Near 1 means the driver skipped no work.
 * empty   the same loop with the panels removed: the cost of the measuring itself.
 * frame   one redraw plus copying a new film frame to the GPU and shrinking it: the whole cost of a film frame.
 * script  main-thread time inside one redraw.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';
const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf('--' + n); return i < 0 ? d : args.splice(i, 2)[1]; };
const [width, height] = opt('size', '1440x900').split('x').map(Number), dpr = +opt('dpr', 2);
const { chromium } = createRequire(join(process.cwd(), 'x.js'))('playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
for (const url of args) {
  const p = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  await p.goto(url); await p.waitForFunction(() => window.stage?.uploads > 0, null, { timeout: 9000 }); await p.waitForTimeout(900);
  const r = await p.evaluate(async () => {
    const s = window.stage, { gl } = s, px = new Uint8Array(4), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    document.querySelectorAll('video').forEach((v) => v.pause()); await new Promise((r) => setTimeout(r, 400));
    for (const o of window.stages ?? [s]) o.stop(), (o.wake = () => {});
    const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1], spread = (a) => { const b = [...a].sort((x, y) => x - y); return (b[b.length - 2] - b[1]) / mid(b); };
    const ext = s.timer; s.timer = null; s.queries.length = 0; // the runtime's own timers stay out of the wall-clock runs
    const run = (n, each) => { sync(); const t = performance.now(); for (let i = 0; i < n; i++) { each?.(); s.draw(0); gl.flush(); } sync(); return (performance.now() - t) / n; };
    run(150); // warm up and bring the GPU to full clock
    const many = (n, each) => Array.from({ length: 9 }, () => run(n, each));
    const draw = many(80), short = many(20);
    const groups = s.groups; s.groups = []; const empty = mid(many(80)); s.groups = groups;
    const frame = many(24, () => { s.freshPage = true; });
    const js = []; for (let i = 0; i < 200; i++) { const t = performance.now(); s.draw(0); js.push(performance.now() - t); if (i % 20 === 0) sync(); }
    let timer = null;
    if (ext) {
      // One timed draw in flight at a time. With several queued, each one's time includes waiting for the others.
      const got = [];
      for (let k = 0; k < 40; k++) {
        run(12); const x = gl.createQuery();
        gl.beginQuery(ext.TIME_ELAPSED_EXT, x); s.draw(0); gl.endQuery(ext.TIME_ELAPSED_EXT); sync();
        const end = performance.now() + 300; while (!gl.getQueryParameter(x, gl.QUERY_RESULT_AVAILABLE) && performance.now() < end) await new Promise((r) => setTimeout(r, 1));
        if (gl.getQueryParameter(x, gl.QUERY_RESULT_AVAILABLE) && !gl.getParameter(ext.GPU_DISJOINT_EXT)) got.push(gl.getQueryParameter(x, gl.QUERY_RESULT) / 1e6);
      }
      timer = got.length ? mid(got) : null;
    }
    const area = s.panels.reduce((a, q) => a + q.w * q.h, 0) / (s.w * s.h), d = gl.getExtension('WEBGL_debug_renderer_info');
    return { draw: mid(draw), spread: spread(draw), linear: mid(draw) / mid(short), empty, frame: mid(frame), js: js.reduce((a, b) => a + b) / js.length, timer, area, size: [s.canvas.width, s.canvas.height], film: s.backSize, gpu: d && gl.getParameter(d.UNMASKED_RENDERER_WEBGL) };
  });
  const f = (v) => (v === null ? 'none' : v.toFixed(2) + ' ms');
  console.log(`${url}\n  ${r.gpu}\n  canvas ${r.size.join('x')}, ${Math.round(r.area * 100)}% under glass, backdrop ${r.film.join('x')}\n  draw ${f(r.draw)} (runs vary ${Math.round(r.spread * 100)}%)  timer ${f(r.timer)}  linear ${r.linear.toFixed(2)}  empty ${f(r.empty)}\n  frame ${f(r.frame)}  script ${f(r.js)}`);
  await p.close();
}
await browser.close();
