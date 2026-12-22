/**
 * Optics for liquid glass. Pure maths, no browser APIs, so it runs in Node tests too.
 *
 * The glass is a real solid. Its top and bottom surfaces are heights over the page, and both depend
 * only on d, the distance in from the panel's edge. A ray that enters straight down therefore stays in
 * the vertical plane that holds the edge normal, so tracing one cross-section solves every pixel of
 * every panel made of that material, at any size. The trace runs once, here, in double precision;
 * the shader reads the answers back.
 *
 *        view ray
 *           |          z
 *      _____|______    |      top(d)     = gap + thickness * (equator + (1-equator) * curve)
 *    /      \      \   |
 *   (        \      )  |      bottom(d)  = gap + thickness * equator * (1 - curve)
 *    \________\____/   |
 *  ............\.......+-- x  the page, z = 0
 *
 * Lengths are CSS pixels.
 */

export const LUT_W = 256;
export const LUT_ROWS = 4;
export const CAUSTIC_W = 128;
export const CAUSTIC_H = 16;
const MAX_BOUNCES = 8;

/** Index of refraction for red, green and blue light. `dispersion` 1 is roughly dense flint glass. */
export function iorFor(m) {
  const spread = 0.03 * m.dispersion;
  return [m.ior - spread * 0.42, m.ior, m.ior + spread * 0.58];
}

/** The edge curve, a superellipse: its height and slope, both for a width of 1. */
export function edge(n, t) {
  const q = Math.max(1 - t, 0), base = Math.max(1 - Math.pow(q, n), 1e-9), c = Math.pow(base, 1 / n);
  return [c, (Math.pow(q, n - 1) * c) / base];
}
const PROFILE_N = 4096, profiles = new Map();
/** The same curve as a table. Tracing asks for it millions of times and three pow() calls each adds up. */
function profile(n) {
  let T = profiles.get(n);
  if (!T) {
    T = new Float64Array((PROFILE_N + 2) * 2);
    for (let i = 0; i <= PROFILE_N + 1; i++) { const e = edge(n, Math.min(1, (i / PROFILE_N) ** 2)); T[i * 2] = e[0]; T[i * 2 + 1] = e[1]; }
    profiles.set(n, T);
  }
  return T;
}

/** The two surfaces and their slopes at a distance d in from the edge. */
export function surfaces(m, d, out) {
  const t = d <= 0 ? 0 : d >= m.bezel ? 1 : d / m.bezel;
  let c = 1, s = 0;
  if (t < 1) {
    const T = profile(m.curve), f = Math.sqrt(t) * PROFILE_N, i = f | 0;
    // Very close to the rim the slope runs off to infinity, so work it out exactly there.
    if (i < 48) { const e = edge(m.curve, t); c = e[0]; s = Math.min(e[1] / m.bezel, 1e4); }
    else { const k = f - i; c = T[i * 2] + (T[i * 2 + 2] - T[i * 2]) * k; s = (T[i * 2 + 1] + (T[i * 2 + 3] - T[i * 2 + 1]) * k) / m.bezel; }
  }
  const up = m.thickness * (1 - m.equator), down = m.thickness * m.equator;
  out.top = m.gap + down + up * c;
  out.bottom = m.gap + down * (1 - c);
  out.dTop = up * s;
  out.dBottom = -down * s;
  return out;
}

/** Straight edge: x runs into the glass, y runs along the edge. `half` mirrors it for narrow panels. */
export function stripField(half = Infinity) {
  return (x, y, o) => {
    if (x <= half) { o.d = x; o.gx = 1; } else { o.d = 2 * half - x; o.gx = -1; }
    o.gy = 0;
    return o;
  };
}

/** Unpolarised Fresnel reflectance, exact. n1 -> n2. */
export function fresnel(cosi, n1, n2) {
  const s = (n1 / n2) * Math.sqrt(Math.max(0, 1 - cosi * cosi));
  if (s >= 1) return 1;
  const cost = Math.sqrt(1 - s * s);
  const a = (n1 * cosi - n2 * cost) / (n1 * cosi + n2 * cost);
  const b = (n1 * cost - n2 * cosi) / (n1 * cost + n2 * cosi);
  return (a * a + b * b) / 2;
}

const F = { d: 0, gx: 0, gy: 0 }, S = { top: 0, bottom: 0, dTop: 0, dBottom: 0 };

function inside(m, field, x, y, z) {
  field(x, y, F);
  if (F.d <= 0) return false;
  surfaces(m, F.d, S);
  return z < S.top && z > S.bottom;
}

/** Outward normal at a surface point: whichever face is nearer. */
function normalAt(m, field, x, y, z) {
  field(x, y, F);
  surfaces(m, F.d, S);
  const isTop = Math.abs(z - S.top) <= Math.abs(z - S.bottom);
  const slope = isTop ? S.dTop : S.dBottom, sign = isTop ? 1 : -1;
  const nx = -sign * slope * F.gx, ny = -sign * slope * F.gy, l = Math.hypot(nx, ny, 1);
  return [nx / l, ny / l, sign / l, isTop];
}

function refract(v, n, eta) {
  const c = -(v[0] * n[0] + v[1] * n[1] + v[2] * n[2]);
  const k = 1 - eta * eta * (1 - c * c);
  if (k < 0) return null;
  const a = eta * c - Math.sqrt(k);
  return [eta * v[0] + a * n[0], eta * v[1] + a * n[1], eta * v[2] + a * n[2]];
}

function reflect(v, n) {
  const k = 2 * (v[0] * n[0] + v[1] * n[1] + v[2] * n[2]);
  return [v[0] - k * n[0], v[1] - k * n[1], v[2] - k * n[2]];
}

/** Walk through the glass until the ray meets a surface. Steps, then bisects to 1e-6 px. */
function marchInside(m, field, p, v, step) {
  let t = step * 1e-3, last = 0;
  const limit = 400 * m.bezel;
  while (t < limit) {
    if (!inside(m, field, p[0] + v[0] * t, p[1] + v[1] * t, p[2] + v[2] * t)) {
      let a = last, b = t;
      for (let i = 0; i < 26; i++) {
        const c = (a + b) / 2;
        if (inside(m, field, p[0] + v[0] * c, p[1] + v[1] * c, p[2] + v[2] * c)) a = c; else b = c;
      }
      return a;
    }
    last = t;
    // In the flat middle nothing changes between the faces, so jump straight to the nearer one.
    field(p[0] + v[0] * t, p[1] + v[1] * t, F);
    const room = F.d - m.bezel;
    if (room > step) {
      surfaces(m, F.d, S);
      const z = p[2] + v[2] * t;
      const toFace = v[2] < -1e-6 ? (z - S.bottom) / -v[2] : v[2] > 1e-6 ? (S.top - z) / v[2] : Infinity;
      const flat = Math.hypot(v[0], v[1]);
      t += Math.max(step, Math.min(toFace, flat > 1e-9 ? room / flat : Infinity));
    } else t += step;
  }
  return last;
}

/**
 * Follow a ray that is already inside the glass until it leaves.
 * Total internal reflection is followed in full. `split` also reports the first partial reflection
 * off the lower face, which is what puts the second, fainter line inside a real glass edge.
 */
export function follow(m, field, p, v, n, split) {
  const step = m.bezel / 40;
  let length = 0, weight = 1, inner = null;
  for (let i = 0; i < MAX_BOUNCES; i++) {
    const t = marchInside(m, field, p, v, step);
    length += t;
    p = [p[0] + v[0] * t, p[1] + v[1] * t, p[2] + v[2] * t];
    const N = normalAt(m, field, p[0], p[1], p[2]);
    const cosi = v[0] * N[0] + v[1] * N[1] + v[2] * N[2];
    if (cosi <= 0) return { p, v, weight: 0, length, inner };
    const Fr = fresnel(Math.min(cosi, 1), n, 1);
    if (Fr < 1) {
      const outV = refract(v, [-N[0], -N[1], -N[2]], n);
      if (outV) {
        if (split && !inner && !N[3]) {
          const b = follow(m, field, p, reflect(v, N), n, false);
          inner = { v: b.v, weight: b.weight * Fr * weight };
        }
        return { p, v: outV, weight: weight * (1 - Fr), length, inner };
      }
    }
    v = reflect(v, N);
  }
  return { p, v, weight: 0, length, inner };
}

/** One view ray, straight down at (x, y). */
export function traceView(m, field, x, y, n, split = true) {
  field(x, y, F);
  surfaces(m, F.d, S);
  const z = S.top, l = Math.hypot(S.dTop, 1);
  const N = [(-S.dTop * F.gx) / l, (-S.dTop * F.gy) / l, 1 / l];
  const down = [0, 0, -1];
  const Fr = fresnel(N[2], 1, n);
  const R = reflect(down, N);
  const res = follow(m, field, [x, y, z], refract(down, N, 1 / n), n, split);
  const out = { N, fresnel: Fr, R, length: res.length, inner: res.inner, hit: null, sky: null, weight: res.weight * (1 - Fr), reflectHit: null };
  if (res.v[2] < -1e-4) {
    const k = res.p[2] / -res.v[2];
    out.hit = [res.p[0] + res.v[0] * k, res.p[1] + res.v[1] * k];
  } else out.sky = res.v;
  if (R[2] < -1e-3) { const k = z / -R[2]; out.reflectHit = [x + R[0] * k, y + R[1] * k]; }
  if (out.inner) out.inner.weight *= 1 - Fr;
  return out;
}

/** How far in the table runs: the whole curved edge, or the whole panel when it is narrower than that. */
export function lutDepth(m, half) { return Math.min(half, m.bezel * 1.02); }

/**
 * The view table. u = sqrt(d / depth), which spends the texels where the edge turns steep.
 *  row 0  landing offset along the inward normal for red, green, blue; light that got through
 *  row 1  offset of the page seen by reflection in the steep edge, its on/off, Fresnel, normal lean
 *  row 2  sky seen after total internal reflection (direction, weight), and off the lower face (same)
 *  row 3  path length in glass, how much the page is squeezed (for picking a mip), spare, spare
 */
export function buildViewLut(m, half = Infinity) {
  const field = stripField(half), n = iorFor(m), depth = lutDepth(m, half), W = LUT_W;
  const out = new Float32Array(W * LUT_ROWS * 4);
  const lim = 6 * (m.bezel + m.gap + m.thickness);
  const clamp = (v) => Math.max(-lim, Math.min(lim, v));
  let keep = [0, 0, 0];
  for (let i = W - 1; i >= 0; i--) {
    const u = (i + 0.5) / W, d = u * u * depth;
    const g = traceView(m, field, d, 0, n[1]);
    const r = traceView(m, field, d, 0, n[0], false), b = traceView(m, field, d, 0, n[2], false);
    const offs = [r, g, b].map((q, k) => (q.hit ? clamp(q.hit[0] - d) : keep[k]));
    keep = offs;
    const seen = (r.hit ? r.weight : 0) * 0.3 + (g.hit ? g.weight : 0) * 0.4 + (b.hit ? b.weight : 0) * 0.3;
    const put = (row, a, bb, c, e) => out.set([a, bb, c, e], (row * W + i) * 4);
    put(0, offs[0], offs[1], offs[2], seen);
    put(1, g.reflectHit ? clamp(g.reflectHit[0] - d) : 0, g.reflectHit ? 1 : 0, g.fresnel, -g.N[0]);
    put(2, g.sky ? g.sky[0] : 0, g.sky ? g.weight : 0,
      g.inner && g.inner.v[2] > 0 ? g.inner.v[0] : 0, g.inner && g.inner.v[2] > 0 ? g.inner.weight : 0);
    put(3, g.length, 1, 0, 0);
  }
  // Where a bounce starts landing on the other face its brightness steps. A lamp has width, so the step has too.
  const row = out.slice(2 * W * 4, 3 * W * 4), wrap = (i) => Math.max(0, Math.min(W - 1, i));
  for (let i = 0; i < W; i++) for (const c of [1, 3]) {
    let s = 0, w = 0;
    for (let k = -5; k <= 5; k++) { const g = Math.exp((-k * k) / 8); s += row[wrap(i + k) * 4 + c] * g; w += g; }
    out[(2 * W + i) * 4 + c] = s / w;
  }
  for (let i = 0; i < W; i++) {
    const a = Math.max(0, i - 1), b = Math.min(W - 1, i + 1);
    const da = ((a + 0.5) / W) ** 2 * depth, db = ((b + 0.5) / W) ** 2 * depth;
    out[(3 * W + i) * 4 + 1] = Math.min(64, Math.abs(1 + (out[b * 4 + 1] - out[a * 4 + 1]) / (db - da)));
  }
  return { data: out, depth };
}

/** Reach of the light table either side of the edge. */
export function causticReach(m) { return m.bezel + 2.2 * (m.gap + m.thickness); }

/**
 * Light through the same solid onto the page: the shadow it leaves and the bright lines it focuses.
 * Rows are the angle between the light and the edge (0 = light heading in over this edge, pi = heading out).
 * Neighbouring rays make a tube; the tube's light is spread over where it lands, so there is no noise.
 */
export function buildCausticLut(m, elevation, softness) {
  const W = CAUSTIC_W, H = CAUSTIC_H, reach = causticReach(m), n = iorFor(m), field = stripField();
  const out = new Float32Array(W * H * 4), zTop = m.gap + m.thickness;
  const horiz = Math.cos(elevation), vert = Math.sin(elevation), rays = 220;
  for (let h = 0; h < H; h++) {
    const phi = (h / (H - 1)) * Math.PI, l = [horiz * Math.cos(phi), horiz * Math.sin(phi), -vert];
    const drift = (l[0] / vert) * zTop, x0 = -reach - Math.max(drift, 0) - 4, x1 = reach - Math.min(drift, 0) + 4;
    for (let c = 0; c < 3; c++) {
      const bins = new Float64Array(W);
      let prev = null;
      for (let i = 0; i <= rays; i++) {
        const x = x0 + ((x1 - x0) * i) / rays, res = lightRay(m, field, [x, 0, zTop + 1e-4], l, n[c]);
        if (prev && prev.w > 0 && res.w > 0) deposit(bins, prev.x, res.x, ((prev.w + res.w) / 2) * ((x1 - x0) / rays), reach);
        prev = res;
      }
      const cell = (2 * reach) / W, sigma = Math.max((softness * zTop) / cell, 0.6);
      const sm = blur(bins, sigma, cell);
      for (let i = 0; i < W; i++) out[(h * W + i) * 4 + c] = Math.min(sm[i] / cell, 12);
    }
  }
  for (let i = 3; i < out.length; i += 4) out[i] = 1;
  return { data: out, reach };
}

function lightRay(m, field, p, l, n) {
  const step = m.bezel / 24, end = p[2] / -l[2];
  let t = 0, prev = 0;
  for (; t < end; t += step) {
    if (inside(m, field, p[0] + l[0] * t, p[1] + l[1] * t, p[2] + l[2] * t)) {
      let a = prev, b = t;
      for (let i = 0; i < 22; i++) {
        const c = (a + b) / 2;
        if (inside(m, field, p[0] + l[0] * c, p[1] + l[1] * c, p[2] + l[2] * c)) b = c; else a = c;
      }
      const q = [p[0] + l[0] * b, p[1] + l[1] * b, p[2] + l[2] * b], N = normalAt(m, field, q[0], q[1], q[2]);
      const cosi = -(l[0] * N[0] + l[1] * N[1] + l[2] * N[2]);
      if (cosi <= 1e-4) break;
      const res = follow(m, field, q, refract(l, N, 1 / n), n, false);
      if (res.v[2] >= -1e-3) return { x: 0, w: 0 };
      return { x: res.p[0] + (res.v[0] * res.p[2]) / -res.v[2], w: res.weight * (1 - fresnel(cosi, 1, n)) };
    }
    prev = t;
  }
  return { x: p[0] + l[0] * end, w: 1 };
}

function deposit(bins, a, b, energy, reach) {
  if (a > b) [a, b] = [b, a];
  const W = bins.length, cell = (2 * reach) / W, span = Math.max(b - a, 1e-6);
  if (span > reach) return; // the two rays took different routes, so they do not bound one tube
  const i0 = Math.floor((a + reach) / cell), i1 = Math.floor((b + reach) / cell);
  for (let i = Math.max(i0, 0); i <= Math.min(i1, W - 1); i++) {
    const lo = Math.max(a, i * cell - reach), hi = Math.min(b, (i + 1) * cell - reach);
    bins[i] += energy * (i0 === i1 ? 1 : Math.max(hi - lo, 0) / span);
  }
}

function blur(bins, sigma) {
  const W = bins.length, r = Math.ceil(sigma * 3), out = new Float64Array(W);
  for (let i = 0; i < W; i++) {
    let s = 0, w = 0;
    for (let k = -r; k <= r; k++) {
      const g = Math.exp((-k * k) / (2 * sigma * sigma)), j = Math.min(W - 1, Math.max(0, i + k));
      s += bins[j] * g; w += g;
    }
    out[i] = s / w;
  }
  return out;
}
