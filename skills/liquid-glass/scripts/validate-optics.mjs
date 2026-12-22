#!/usr/bin/env node
/**
 * Checks the one-dimensional table against a full three-dimensional trace of the same solid.
 *   node validate-optics.mjs
 * Exits 1 if a check fails.
 */
import { buildViewLut, buildCausticLut, traceView, iorFor, fresnel, surfaces, edge, LUT_W, CAUSTIC_W, CAUSTIC_H } from '../runtime/optics.js';

const m = { bezel: 26, thickness: 20, gap: 10, equator: 0.25, curve: 2.6, ior: 1.5, dispersion: 1 };
let failed = 0;
const check = (name, ok, detail) => { if (!ok) failed++; console.log(`${ok ? 'pass' : 'FAIL'}  ${name}  ${detail}`); };

const roundedBox = (hx, hy, r) => (x, y, o) => {
  const qx = Math.abs(x) - hx + r, qy = Math.abs(y) - hy + r, sx = Math.sign(x) || 1, sy = Math.sign(y) || 1;
  if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy); o.d = r - l; o.gx = (-sx * qx) / l; o.gy = (-sy * qy) / l; }
  else if (qx > qy) { o.d = r - qx; o.gx = -sx; o.gy = 0; } else { o.d = r - qy; o.gx = 0; o.gy = -sy; }
  return o;
};

function compare(name, hx, hy, r, half, limit) {
  const field = roundedBox(hx, hy, r), lut = buildViewLut(m, half), n = iorFor(m)[1], errs = [];
  let tried = 0, differ = 0;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  while (errs.length < 4000) {
    const x = (rnd() * 2 - 1) * hx, y = (rnd() * 2 - 1) * hy, o = field(x, y, {});
    if (o.d < 0.5 || o.d > lut.depth) continue;
    const { d, gx, gy } = o, truth = traceView(m, field, x, y, n, false);
    const u = Math.sqrt(d / lut.depth) * LUT_W - 0.5, i = Math.max(0, Math.min(LUT_W - 2, Math.floor(u))), f = u - i;
    tried++;
    // Near the rim light can bounce back up instead of landing. The two traces must agree on which rays do.
    if (!truth.hit !== lut.data[i * 4 + 3] < 0.05) { differ++; continue; }
    if (!truth.hit) continue;
    const off = lut.data[i * 4 + 1] * (1 - f) + lut.data[(i + 1) * 4 + 1] * f;
    errs.push(Math.hypot(x + gx * off - truth.hit[0], y + gy * off - truth.hit[1]));
  }
  errs.sort((a, b) => a - b);
  const p = (q) => errs[Math.floor(q * (errs.length - 1))];
  check(name, p(0.95) < limit && differ / tried < 0.02, `median ${p(0.5).toFixed(4)} px, 95% ${p(0.95).toFixed(4)} px, 99% ${p(0.99).toFixed(3)} px; ${((100 * differ) / tried).toFixed(2)}% disagree on bouncing`);
}

compare('panel 400x240 r40 vs 3D trace', 200, 120, 40, Infinity, 0.1);
compare('capsule 320x64 vs 3D trace   ', 160, 32, 32, 32, 0.1);
compare('circle 88 vs 3D trace        ', 44, 44, 44, 44, 0.1);

check('normal-incidence reflectance ', Math.abs(fresnel(1, 1, 1.5) - 0.04) < 1e-9, fresnel(1, 1, 1.5).toFixed(4));
let worst = 0;
for (let i = 1; i < 5000; i++) { const t = i / 5000, a = surfaces(m, t * m.bezel, {}), e = edge(m.curve, t); worst = Math.max(worst, Math.abs(a.top - (m.gap + m.thickness * (m.equator + (1 - m.equator) * e[0])))); }
check('edge curve table vs exact    ', worst < 1e-3, `worst ${worst.toExponential(1)} px`);
const flat = traceView(m, (x, y, o) => Object.assign(o, { d: 500, gx: 1, gy: 0 }), 0, 0, 1.5);
check('flat middle does not bend    ', Math.hypot(...flat.hit) < 1e-6 && Math.abs(flat.weight - 0.9216) < 1e-3, `through ${flat.weight.toFixed(4)}`);

const el = (52 * Math.PI) / 180, c = buildCausticLut(m, el, 0.12);
let lo = 9, hi = 0;
for (let i = 0; i < CAUSTIC_W * CAUSTIC_H; i++) { const v = c.data[i * 4 + 1]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
const mean = (h) => { let s = 0; for (let i = 0; i < CAUSTIC_W; i++) s += c.data[(h * CAUSTIC_W + i) * 4 + 1]; return s / CAUSTIC_W; };
check('light is only moved or lost  ', mean(0) <= 1.02 && mean(CAUSTIC_H - 1) <= 1.1, `mean ${mean(0).toFixed(3)} in, ${mean(CAUSTIC_H - 1).toFixed(3)} out; darkest ${lo.toFixed(2)}, brightest ${hi.toFixed(2)}`);

let t = performance.now(); for (let i = 0; i < 5; i++) buildViewLut(m); const tv = (performance.now() - t) / 5;
t = performance.now(); buildCausticLut(m, el, 0.12); const tc = performance.now() - t;
console.log(`info  build time: view ${tv.toFixed(1)} ms, light ${tc.toFixed(1)} ms, ${((LUT_W * 4 + CAUSTIC_W * CAUSTIC_H) * 8 / 1024).toFixed(0)} KB on the GPU`);
process.exit(failed ? 1 : 0);
