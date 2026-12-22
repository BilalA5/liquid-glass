/**
 * Liquid glass for ordinary HTML. No dependencies.
 *
 *   <section data-liquid-stage>
 *     <video data-liquid-backdrop src="…" autoplay muted loop playsinline></video>
 *     <h1 data-liquid-under>Text the glass should bend</h1>
 *     <nav data-liquid="regular">…real, selectable, clickable HTML…</nav>
 *   </section>
 *
 *   import { liquidGlass } from './liquid-glass.js';
 *   const stage = liquidGlass(document.querySelector('[data-liquid-stage]'));
 *
 * Work happens only when something changed: a new video frame, a moved panel, a press.
 * A still page draws nothing.
 */
import { buildViewLut, buildCausticLut, causticReach, LUT_W, LUT_ROWS, CAUSTIC_W, CAUSTIC_H } from './optics.js';
import { VERT, FRAG, PROBE_FRAG } from './shaders.js';
import { paintUnder } from './under.js';

/** Lengths in CSS px. See references/materials.md for what each one does to the picture. */
export const MATERIALS = {
  clear:   { thickness: 18, bezel: 28, gap: 12, equator: 0.26, curve: 2.3, ior: 1.5, dispersion: 1.4, frost: 0, tint: '#ffffff', density: 0, body: 0, saturate: 1.06, contrast: 0, shadow: 0.16, flow: 1, iridescence: 0.36 },
  regular: { thickness: 18, bezel: 26, gap: 10, equator: 0.24, curve: 2.4, ior: 1.5, dispersion: 1.1, frost: 7, tint: '#ffffff', density: 0, body: 0, saturate: 1.3, contrast: 4.5, shadow: 0.2, flow: 0, iridescence: 0.3 },
  thick:   { thickness: 34, bezel: 38, gap: 18, equator: 0.3, curve: 2.4, ior: 1.52, dispersion: 1.6, frost: 0, tint: '#ffffff', density: 0, body: 0, saturate: 1.06, contrast: 0, shadow: 0.24, flow: 1.4, iridescence: 0.36 },
  bead:    { thickness: 30, bezel: 'full', gap: 8, equator: 0.4, curve: 2, ior: 1.5, dispersion: 1.8, frost: 0, tint: '#ffffff', density: 0, body: 0, saturate: 1.05, contrast: 0, shadow: 0.24, flow: 0, iridescence: 0.36 },
};
export const LIGHT = { azimuth: 125, elevation: 48, size: 0.16, power: 19, color: '#fff8f0', sky: 0.5, caustics: 0.36 };

const PROBE_W = 64, PROBE_H = 36, SLEEP_AFTER = 14, WAVE_S = 0.6;
const toLin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const hex = (h) => { const n = parseInt(h.replace('#', '').replace(/^(.)(.)(.)$/, '$1$1$2$2$3$3'), 16); return [n >> 16, (n >> 8) & 255, n & 255].map((v) => toLin(v / 255)); };
const media = (q) => typeof matchMedia === 'function' && matchMedia(q).matches;

export function liquidGlass(stage, options = {}) {
  if (media('(prefers-reduced-transparency: reduce)') || media('(prefers-contrast: more)') || options.forceFallback) return fallback(stage, 'preference');
  try { return new Stage(stage, options); } catch (e) {
    if (!(e instanceof NoGpu)) throw e;
    return fallback(stage, e.message);
  }
}
class NoGpu extends Error {}

/** The stylesheet's CSS glass stays on. Same methods, so callers never branch. */
function fallback(stage, reason) {
  stage.dataset.liquidState = 'fallback';
  const no = () => {};
  return { active: false, reason, invalidate: no, setLight: no, setMaterial: no, refresh: no, destroy: no, stats: () => ({ active: false, reason }) };
}

class Stage {
  constructor(el, options) {
    this.el = el; this.options = options; this.active = true;
    this.light = { ...LIGHT, ...options.light };
    this.maxDpr = options.maxDpr ?? 2; this.scale = 1; this.budget = options.gpuBudgetMs ?? 4;
    this.taps = options.quality === 'high' ? 9 : 6;
    this.reduced = media('(prefers-reduced-motion: reduce)');
    this.back = el.querySelector('[data-liquid-backdrop]');
    if (!this.back) throw new Error('liquid-glass: the stage needs a [data-liquid-backdrop] image, video or canvas.');
    this.canvas = document.createElement('canvas');
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.className = 'liquid-canvas';
    const gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: !options.allowSoftware, powerPreference: 'low-power' });
    if (!gl) throw new NoGpu('no hardware WebGL2');
    this.gl = gl;
    this.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.queries = []; this.gpuMs = []; this.frames = 0; this.uploads = 0;
    this.luts = new Map(); this.programs = new Map(); this.probe = null; this.room = [0.2, 0.2, 0.2];
    this.time = 0; this.sinceScale = 0; this.gaps = [];
    this.stable = 0; this.raf = 0; this.dirty = true; this.freshPage = true; this.visible = true; this.last = 0; this.probeAt = 0; this.probeStale = true;
    this.cleanup = [];
    this.initGl();
    this.refresh();
    this.place();
    this.listen();
    el.dataset.liquidState = 'on';
    this.wake();
  }

  /* ---------- set-up ---------- */

  initGl() {
    const { gl } = this;
    this.backTex = this.texture(gl.LINEAR_MIPMAP_LINEAR);
    this.underTex = this.texture(gl.LINEAR_MIPMAP_LINEAR);
    this.vao = gl.createVertexArray();
    this.probeTex = this.texture(gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, PROBE_W, PROBE_H);
    this.probeFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.probeFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.probeTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.pbo = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, PROBE_W * PROBE_H * 4, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  }

  texture(min) {
    const { gl } = this, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, min === gl.NEAREST ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    return t;
  }

  program(kind, under) {
    const key = kind + under;
    let p = this.programs.get(key);
    if (p) return p;
    const { gl } = this, prog = gl.createProgram();
    const o = { taps: this.taps, rim: 3, under, cH: CAUSTIC_H };
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, kind === 'glass' ? FRAG(o) : PROBE_FRAG(o)]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('liquid-glass shader: ' + gl.getShaderInfoLog(s));
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    const loc = {}, n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(prog, i).name.replace('[0]', ''); loc[name] = gl.getUniformLocation(prog, name); }
    p = { prog, loc };
    this.programs.set(key, p);
    gl.useProgram(prog);
    for (const [u, name] of ['uBack', 'uUnder', 'uView', 'uLight'].entries()) if (loc[name]) gl.uniform1i(loc[name], u);
    return p;
  }

  /** Re-read the markup. Call after adding or removing panels. */
  refresh() {
    const old = new Map((this.panels ?? []).map((p) => [p.el, p]));
    this.panels = [...this.el.querySelectorAll('[data-liquid]')].map((el) => old.get(el) ?? { el, x: NaN, press: { v: 0, s: 0, to: 0, x: 0, y: 0, t: WAVE_S }, trail: null });
    this.under = [...this.el.querySelectorAll('[data-liquid-under]')];
    const groups = new Map();
    for (const p of this.panels) {
      const own = p.el.dataset.liquidOptions ? JSON.parse(p.el.dataset.liquidOptions) : {};
      p.material = { ...MATERIALS[p.el.dataset.liquid || 'regular'] ?? MATERIALS.regular, ...this.options.material, ...own };
      const key = p.el.dataset.liquidGroup || p;
      if (!groups.has(key)) groups.set(key, { panels: [], tone: null, votes: 0, k: [1, 0] });
      groups.get(key).panels.push(p);
    }
    const before = this.groups ?? [];
    this.groups = [...groups.values()].map((g) => {
      if (g.panels.length > 8) throw new Error('liquid-glass: a group can hold up to 8 panels.');
      const was = before.find((b) => b.panels[0] === g.panels[0]);
      g.material = g.panels[0].material;
      g.fuse = g.panels.length > 1 ? Number(g.panels[0].el.dataset.liquidFuse ?? 18) : 0;
      return was ? Object.assign(g, { tone: was.tone, k: was.k }) : g;
    });
    this.underDirty = true;
    this.invalidate();
  }

  /** The canvas goes above the backdrop and the content under the glass, and below the panels. */
  place() {
    const top = (n) => { while (n.parentElement !== this.el) n = n.parentElement; return n; };
    const tops = new Set(this.panels.map((p) => top(p.el)));
    const first = [...this.el.children].find((c) => tops.has(c)) ?? null;
    this.el.insertBefore(this.canvas, first);
    for (const t of tops) if (getComputedStyle(t).position === 'static') t.style.position = 'relative';
  }

  listen() {
    const on = (t, type, fn, o) => { t.addEventListener(type, fn, o); this.cleanup.push(() => t.removeEventListener(type, fn, o)); };
    const wake = () => this.wake();
    const ro = new ResizeObserver(() => { this.underDirty = true; this.invalidate(); });
    ro.observe(this.el); for (const p of this.panels) ro.observe(p.el);
    const io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; if (this.visible) this.invalidate(); });
    io.observe(this.el);
    const mo = new MutationObserver((list) => {
      if (list.every((r) => r.target === this.canvas || (r.type === 'attributes' && /^(data-liquid-(tone|state)|style)$/.test(r.attributeName) && r.target === this.el))) return;
      if (list.some((r) => this.under.some((u) => u.contains(r.target)))) this.underDirty = true;
      this.wake();
    });
    mo.observe(this.el, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style', 'class', 'hidden', 'open', 'aria-expanded', 'aria-selected', 'aria-checked'] });
    this.cleanup.push(() => ro.disconnect(), () => io.disconnect(), () => mo.disconnect());
    for (const t of ['transitionrun', 'animationstart', 'pointerdown', 'input']) on(this.el, t, wake, { passive: true });
    // A drag moves panels between events, so keep looking while a pointer is down.
    on(this.el, 'pointermove', (e) => { if (e.buttons) this.wake(); }, { passive: true });
    on(this.el, 'scroll', () => { this.underDirty = this.under.length > 0; this.wake(); }, { passive: true, capture: true });
    on(document, 'visibilitychange', () => { if (!document.hidden) this.invalidate(); });
    on(this.canvas, 'webglcontextlost', (e) => { e.preventDefault(); this.stop(); this.active = false; this.el.dataset.liquidState = 'fallback'; });
    on(this.canvas, 'webglcontextrestored', () => {
      this.luts.clear(); this.programs.clear(); this.probe = null; this.queries = []; this.backSize = null;
      this.timer = this.gl.getExtension('EXT_disjoint_timer_query_webgl2'); this.probeStale = true;
      this.active = true; this.initGl(); this.underDirty = true; this.el.dataset.liquidState = 'on'; this.invalidate();
    });
    document.fonts?.ready.then(() => { this.underDirty = true; this.invalidate(); });

    for (const p of this.panels) {
      if (!p.el.matches('button, a, [role=button], [role=slider], [data-liquid-press]')) continue;
      on(p.el, 'pointerdown', (e) => {
        const r = this.canvas.getBoundingClientRect();
        Object.assign(p.press, { x: e.clientX - r.left, y: e.clientY - r.top, to: 1, t: this.reduced ? WAVE_S : 0 }); this.wake();
      }, { passive: true });
      for (const t of ['pointerup', 'pointercancel', 'pointerleave']) on(p.el, t, () => { p.press.to = 0; this.wake(); }, { passive: true });
    }

    const b = this.back;
    if (b instanceof HTMLVideoElement) {
      if (this.reduced) { b.autoplay = false; b.pause(); }
      const frame = () => { this.freshPage = true; this.wake(true); this.vfc = b.requestVideoFrameCallback?.(frame); };
      if (b.requestVideoFrameCallback) { this.vfc = b.requestVideoFrameCallback(frame); this.cleanup.push(() => b.cancelVideoFrameCallback(this.vfc)); }
      else on(b, 'timeupdate', frame);
      // A paused video can report ready before its picture is on the GPU, so take the frame again shortly after.
      for (const t of ['loadeddata', 'seeked']) on(b, t, () => { this.invalidate(true); setTimeout(() => this.active && this.invalidate(true), 180); });
    } else if (b instanceof HTMLImageElement) on(b, 'load', () => { this.freshPage = true; this.invalidate(); });
  }

  /* ---------- public ---------- */

  /** Something changed that the page cannot tell us about, such as a new frame in a canvas backdrop. */
  invalidate(freshPage = false) { this.dirty = true; if (freshPage) this.freshPage = true; this.wake(); }
  setLight(next) { Object.assign(this.light, next); this.invalidate(); }
  setMaterial(el, next) { const p = this.panels.find((q) => q.el === el); if (p) { Object.assign(p.material, next); this.invalidate(); } }
  stats() {
    const s = [...this.gpuMs].sort((a, b) => a - b), at = (q) => (s.length ? +s[Math.floor(q * (s.length - 1))].toFixed(3) : null);
    return { active: this.active, frames: this.frames, uploads: this.uploads, awake: !!this.raf, gpuMs: { median: at(0.5), p95: at(0.95), samples: s.length }, canvas: [this.canvas.width, this.canvas.height], tables: this.luts.size, buildMs: +(this.buildMs ?? 0).toFixed(1) };
  }
  /** Milliseconds of GPU time per redraw with the GPU at full clock. Timers on an idle page read several times too high. */
  benchmark(n = 60) {
    const { gl } = this, px = new Uint8Array(4), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px), runs = [];
    for (let k = 0; k < 6; k++) { sync(); const t = performance.now(); for (let i = 0; i < n; i++) { this.draw(0); gl.flush(); } sync(); runs.push((performance.now() - t) / n); }
    return +runs.slice(1).sort((a, b) => a - b)[2].toFixed(3);
  }
  destroy() {
    this.stop(); this.cleanup.forEach((f) => f()); this.canvas.remove();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext(); delete this.el.dataset.liquidState; this.active = false;
  }

  /* ---------- frame ---------- */

  wake() { this.stable = 0; if (!this.raf && this.active && this.visible) this.raf = requestAnimationFrame((t) => this.tick(t)); }
  stop() { cancelAnimationFrame(this.raf); this.raf = 0; }

  tick(now) {
    this.raf = 0;
    if (!this.active || !this.visible) return;
    const gap = this.last ? now - this.last : 0, dt = Math.min(gap / 1000, 1 / 30); this.last = now;
    if (gap) this.pace(gap);
    if (!this.reduced) this.time += dt;
    const moved = this.measure() && (this.probeStale = true), sprung = this.spring(dt), toned = this.easeTone(dt);
    // Tone and room light drift all the time under film. The next film frame is at most a few ms away, so they ride along with it.
    if (toned) this.soft = true;
    const film = this.back instanceof HTMLVideoElement && !this.back.paused && now - (this.pageAt ?? 0) < 70;
    if (this.dirty || moved || sprung || this.freshPage || this.underDirty || (this.soft && !film)) { this.draw(now); this.stable = 0; }
    else if (this.soft) this.stable = 0;
    this.readProbe();
    if (this.probeStale && !this.probe && this.backSize && now - this.probeAt > 350) { this.probeAt = now; this.probeStale = false; this.startProbe(); }
    if (++this.stable < SLEEP_AFTER || this.soft || this.probe || (this.probeStale && this.backSize)) this.raf ||= requestAnimationFrame((t) => this.tick(t));
    else this.last = 0;
  }

  measure() {
    const s = this.el.getBoundingClientRect(), w = this.el.clientWidth, h = this.el.clientHeight;
    const dpr = Math.max(1, Math.min(devicePixelRatio || 1, this.maxDpr) * this.scale);
    let moved = false;
    if (w !== this.w || h !== this.h || dpr !== this.dpr) {
      this.w = w; this.h = h; this.dpr = dpr; moved = true;
      this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr); this.underDirty = true;
    }
    const ox = s.left + this.el.clientLeft, oy = s.top + this.el.clientTop;
    for (const p of this.panels) {
      const r = p.el.getBoundingClientRect(), x = r.left - ox, y = r.top - oy;
      if (Math.abs(x - p.x) > 0.01 || Math.abs(y - p.y) > 0.01 || r.width !== p.w || r.height !== p.h || !(p.x === p.x)) {
        if (r.width !== p.w || r.height !== p.h) {
          const k = p.el.offsetWidth ? r.width / p.el.offsetWidth : 1;
          const rad = getComputedStyle(p.el).borderTopLeftRadius, v = parseFloat(rad) || 0;
          p.r = Math.min(rad.includes('%') ? (v / 100) * Math.min(r.width, r.height) : v * k, r.width / 2, r.height / 2);
        }
        Object.assign(p, { x, y, w: r.width, h: r.height }); moved = true;
      }
      const a = p.el.dataset.liquidHidden !== undefined || r.width === 0 ? 0 : 1;
      if (a !== p.on) { p.on = a; moved = true; }
    }
    return moved;
  }

  /**
   * Two springs give the glass its weight. The press spring swells it under a finger. The trail spring
   * follows the panel: the front edge is always exactly where the element is, and the back edge catches up.
   */
  spring(dt) {
    let live = false;
    for (const p of this.panels) {
      const c = p.trail ??= { x: p.x, y: p.y, vx: 0, vy: 0 }, far = Math.max(Math.abs(c.x - p.x), Math.abs(c.y - p.y));
      if (this.reduced || far > 240 || !(far >= 0)) Object.assign(c, { x: p.x, y: p.y, vx: 0, vy: 0 }); // a jump is not a movement
      else if (far > 0.05 || Math.abs(c.vx) + Math.abs(c.vy) > 2) {
        for (let i = 0, n = 4, h = dt / 4; i < n; i++) {
          c.vx += ((p.x - c.x) * 340 - c.vx * 21) * h; c.x += c.vx * h;
          c.vy += ((p.y - c.y) * 340 - c.vy * 21) * h; c.y += c.vy * h;
        }
        live = true;
      } else if (far || c.vx || c.vy) { Object.assign(c, { x: p.x, y: p.y, vx: 0, vy: 0 }); live = true; }
      const q = p.press;
      if (q.t < WAVE_S) { q.t += dt; live = true; }
      if (q.to === q.v && q.s === 0) continue;
      if (this.reduced) { q.v = q.to; q.s = 0; live = true; continue; }
      for (let i = 0, n = 4; i < n; i++) { q.s += ((q.to - q.v) * 420 - q.s * 20) * (dt / n); q.v += q.s * (dt / n); }
      if (Math.abs(q.to - q.v) < 0.002 && Math.abs(q.s) < 0.02) { q.v = q.to; q.s = 0; }
      live = true;
    }
    return live;
  }

  uploadBack() {
    const { gl, back: b } = this;
    const w = b.videoWidth ?? b.naturalWidth ?? b.width, h = b.videoHeight ?? b.naturalHeight ?? b.height;
    if (!w || !h || (b.readyState !== undefined && b.readyState < 2) || b.complete === false) return false;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.backTex);
    if (this.backSize?.[0] !== w || this.backSize?.[1] !== h) {
      // Fixed storage lets the driver copy each video frame in place.
      gl.deleteTexture(this.backTex); this.backTex = this.texture(gl.LINEAR_MIPMAP_LINEAR);
      gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA8, w, h);
      this.backSize = [w, h];
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.uploads++; this.probeStale = true; this.pageAt = performance.now();
    return true;
  }

  uploadUnder() {
    this.underDirty = false; this.probeStale = true;
    if (!this.under.length) return;
    const { gl } = this, c = paintUnder(this.under, this.el, this.dpr, this.underCanvas ??= document.createElement('canvas')), s = this.canvas.getBoundingClientRect();
    this.underRects = this.under.map((u) => { const r = u.getBoundingClientRect(); return [r.left - s.left, r.top - s.top, r.right - s.left, r.bottom - s.top]; });
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.underTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  /** Stage px to backdrop uv, honouring object-fit: cover, object-position and any transform on the backdrop. */
  cover() {
    const b = this.back, s = this.el.getBoundingClientRect(), r = b.getBoundingClientRect(), st = (this.backStyle ??= getComputedStyle(b));
    const [iw, ih] = this.backSize, k = st.objectFit === 'fill' ? null : st.objectFit === 'contain' ? Math.min(r.width / iw, r.height / ih) : Math.max(r.width / iw, r.height / ih);
    const dw = k ? iw * k : r.width, dh = k ? ih * k : r.height;
    const pos = st.objectPosition.split(' ').map((v, i) => { const free = i ? r.height - dh : r.width - dw; return v.endsWith('%') ? (free * parseFloat(v)) / 100 : parseFloat(v); });
    const x = r.left - s.left - this.el.clientLeft + pos[0], y = r.top - s.top - this.el.clientTop + (pos[1] ?? pos[0]);
    return [1 / dw, 1 / dh, -x / dw, -y / dh];
  }

  lut(kind, m, half, L) {
    const { gl } = this, el = (L.elevation * Math.PI) / 180;
    const shape = [m.thickness, m.bezel, m.gap, m.equator, m.curve, m.ior, m.dispersion].map((v) => +v.toFixed(2)).join();
    const key = kind === 'view' ? `v${shape},${half < m.bezel * 1.02 ? half.toFixed(1) : ''}` : `l${shape},${L.elevation},${L.size}`;
    let e = this.luts.get(key);
    if (!e) {
      const t0 = performance.now();
      e = kind === 'view' ? buildViewLut(m, half) : buildCausticLut(m, el, L.size);
      this.buildMs = (this.buildMs ?? 0) + performance.now() - t0;
      e.tex = this.texture(gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const [w, h] = kind === 'view' ? [LUT_W, LUT_ROWS] : [CAUSTIC_W, CAUSTIC_H];
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, e.data);
      if (this.luts.size > 48) { const [k, old] = this.luts.entries().next().value; gl.deleteTexture(old.tex); this.luts.delete(k); }
    } else this.luts.delete(key);
    this.luts.set(key, e); // most recently used last
    return e;
  }

  draw(now) {
    const { gl, w, h, dpr } = this;
    if (!w || !h) return;
    if (this.freshPage && this.uploadBack()) this.freshPage = false;
    if (!this.backSize) return;
    if (this.underDirty) this.uploadUnder();
    this.dirty = this.soft = false;
    const L = this.light, az = (L.azimuth * Math.PI) / 180, el = (L.elevation * Math.PI) / 180;
    const sun = [Math.cos(el) * -Math.cos(az), Math.cos(el) * Math.sin(az), -Math.sin(el)], sunColor = hex(L.color);
    const cover = this.cover(), under = this.under.length > 0;

    let q = null;
    if (this.timer && this.queries.length < 4) { q = gl.createQuery(); gl.beginQuery(this.timer.TIME_ELAPSED_EXT, q); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.backTex);
    if (under) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.underTex); }
    let loc = null, current = null;
    const use = (withUnder) => {
      const p = this.program('glass', withUnder);
      if (p === current) return;
      current = p; loc = p.loc; gl.useProgram(p.prog);
      gl.uniform2f(loc.uStage, w, h); gl.uniform1f(loc.uPx, dpr);
      gl.uniform4fv(loc.uCover, cover); gl.uniform2fv(loc.uBackSize, this.backSize);
      gl.uniform3fv(loc.uSunDir, sun); gl.uniform3fv(loc.uSunColor, sunColor);
      gl.uniform1f(loc.uSunPower, L.power); gl.uniform1f(loc.uSunSize, 1 / (L.size * L.size)); gl.uniform1f(loc.uSky, L.sky);
      gl.uniform1f(loc.uCaustic, L.caustics); gl.uniform1f(loc.uFar, Math.max(0, Math.log2(this.backSize[0]) - 4.5)); gl.uniform3fv(loc.uRoom, this.room);
    };

    for (const g of this.groups) {
      const live = g.panels.filter((p) => p.on);
      if (!live.length) continue;
      const half = Math.min(...live.map((p) => Math.min(p.w, p.h) / 2)), m = { ...g.material };
      // An edge wider than the corner radius would crease along the diagonals, so it never gets wider.
      const corner = Math.max(Math.min(...live.map((p) => p.r)), 5);
      if (m.bezel === 'full') m.bezel = Math.round(Math.min(half, corner));
      else if (m.bezel > corner) { m.thickness *= Math.max(0.45, corner / m.bezel); m.bezel = corner; }
      const view = this.lut('view', m, half, L), lit = this.lut('light', m, half, L), reach = lit.reach;
      const shapes = new Float32Array(32), radii = new Float32Array(8);
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, press = null;
      live.forEach((p, i) => {
        // Stretch towards where the panel came from, and thin out across that direction to keep the volume.
        const most = Math.min(16, 0.2 * Math.min(p.w, p.h)), soft = (v) => v / (1 + Math.abs(v) / most);
        const tx = soft((p.trail?.x ?? p.x) - p.x), ty = soft((p.trail?.y ?? p.y) - p.y), grow = p.press.v * 1.6;
        const hx = p.w / 2 + grow + Math.abs(tx) / 2 - Math.abs(ty) * 0.16, hy = p.h / 2 + grow + Math.abs(ty) / 2 - Math.abs(tx) * 0.16;
        const cx = p.x + p.w / 2 + tx / 2, cy = p.y + p.h / 2 + ty / 2;
        shapes.set([cx, cy, hx, hy], i * 4); radii[i] = Math.min(p.r + grow, hx, hy);
        x0 = Math.min(x0, cx - hx); y0 = Math.min(y0, cy - hy); x1 = Math.max(x1, cx + hx); y1 = Math.max(y1, cy + hy);
        const force = Math.abs(p.press.v) + (p.press.t < WAVE_S ? 1 : 0);
        if (force && (!press || force > press.force)) press = { ...p, force };
      });
      const pad = reach + 2, quad = [Math.max(0, x0 - pad), Math.max(0, y0 - pad), Math.min(w, x1 + pad), Math.min(h, y1 + pad)];
      if (quad[2] <= quad[0] || quad[3] <= quad[1]) continue;
      use(under && this.underRects.some((r) => r[0] < quad[2] && r[2] > quad[0] && r[1] < quad[3] && r[3] > quad[1]));
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, view.tex);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, lit.tex);
      gl.uniform4fv(loc.uQuad, quad); gl.uniform1i(loc.uCount, live.length);
      gl.uniform4fv(loc.uShape, shapes); gl.uniform1fv(loc.uRadius, radii); gl.uniform1f(loc.uFuse, live.length > 1 ? g.fuse : 0);
      gl.uniform1f(loc.uDepth, view.depth); gl.uniform1f(loc.uReach, reach); gl.uniform1f(loc.uThick, m.thickness); gl.uniform1f(loc.uGap, m.gap); gl.uniform1f(loc.uIor, m.ior); gl.uniform1f(loc.uCorner, corner);
      const r0 = ((m.ior - 1) / (m.ior + 1)) ** 2; gl.uniform2f(loc.uFlat, (1 - r0) ** 2, r0 + r0 * (1 - r0) ** 2);
      gl.uniform1f(loc.uFrost, m.frost > 0 ? Math.max(1, Math.round(Math.log2(m.frost * cover[0] * this.backSize[0]))) : 0); gl.uniform1f(loc.uBody, m.body); gl.uniform3fv(loc.uTint, hex(m.tint)); gl.uniform1f(loc.uDensity, m.density);
      gl.uniform2fv(loc.uTone, g.k); gl.uniform1f(loc.uSaturate, m.saturate); gl.uniform1f(loc.uShadow, m.shadow);
      const s = press ? Math.min(press.w, press.h) : 1;
      gl.uniform4f(loc.uPress, press?.press.x ?? 0, press?.press.y ?? 0, press ? press.press.v * s * 0.16 : 0, press ? s * 0.55 : 1);
      const t = press?.press.t ?? WAVE_S, fade = Math.max(0, 1 - t / WAVE_S);
      gl.uniform3f(loc.uWave, 10 + t * 460, t < WAVE_S ? 15 * fade * fade : 0, 24);
      gl.uniform3f(loc.uFlow, m.frost > 0 ? 0 : m.flow, this.time, m.iridescence);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    if (q) { gl.endQuery(this.timer.TIME_ELAPSED_EXT); this.queries.push(q); }
    this.readTimers();
    this.frames++;
  }

  /* ---------- reading the backdrop, without stalling ---------- */

  startProbe() {
    const { gl } = this, cover = this.cover(), under = this.under.length > 0, { prog, loc } = this.program('probe', under);
    gl.useProgram(prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.probeFbo); gl.viewport(0, 0, PROBE_W, PROBE_H); gl.disable(gl.BLEND);
    gl.uniform4f(loc.uQuad, 0, 0, this.w, this.h); gl.uniform2f(loc.uStage, this.w, this.h); gl.uniform4fv(loc.uCover, cover);
    gl.uniform1f(loc.uLod, Math.max(0, Math.log2((this.w / PROBE_W) * cover[0] * this.backSize[0])));
    if (loc.uUnderLod) gl.uniform1f(loc.uUnderLod, Math.log2((this.w * this.dpr) / PROBE_W));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, PROBE_W * PROBE_H * 4, gl.STREAM_READ);
    gl.readPixels(0, 0, PROBE_W, PROBE_H, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.probe = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
  }

  readProbe() {
    const { gl } = this;
    if (!this.probe) return;
    const s = gl.clientWaitSync(this.probe, 0, 0);
    if (s === gl.TIMEOUT_EXPIRED) return;
    gl.deleteSync(this.probe); this.probe = null;
    if (s === gl.WAIT_FAILED) return;
    const d = new Uint8Array(PROBE_W * PROBE_H * 4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, d); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const sum = [0, 0, 0], lum = new Float32Array(PROBE_W * PROBE_H), peak = new Float32Array(PROBE_W * PROBE_H);
    for (let i = 0; i < lum.length; i++) {
      const c = [toLin(d[i * 4] / 255), toLin(d[i * 4 + 1] / 255), toLin(d[i * 4 + 2] / 255)];
      for (let k = 0; k < 3; k++) sum[k] += c[k] / lum.length;
      const j = (PROBE_H - 1 - Math.floor(i / PROBE_W)) * PROBE_W + (i % PROBE_W);
      lum[j] = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; peak[j] = Math.max(lum[j], (d[i * 4 + 3] / 255) ** 2);
    }
    const drift = Math.max(...sum.map((v, k) => Math.abs(v - this.room[k])));
    if (drift > 0.004) { this.room = this.room.map((v, k) => v + (sum[k] - v) * (this.probed ? 0.35 : 1)); this.soft = true; }
    this.probed = true; this.readings = (this.readings ?? 0) + 1;
    for (const g of this.groups) this.tone(g, lum, peak);
    // Keep looking until ink and room light have settled, or a paused page rests on a half-way value.
    if (drift * 0.65 > 0.004 || this.groups.some((g) => g.votes)) this.probeStale = true;
  }

  /**
   * Keep text readable. Picks light or dark ink, then adds just enough smoke or haze to the glass
   * to reach the contrast ratio the material asks for. Nothing is added when the backdrop already allows it.
   */
  tone(g, lum, peak) {
    const want = g.material.contrast, live = g.panels.filter((p) => p.on);
    if (!live.length) return;
    const cells = [], tops = [], body = g.material.body, [r, gr, bl] = hex(g.material.tint), tint = 0.2126 * r + 0.7152 * gr + 0.0722 * bl;
    for (const p of live) {
      const o = 10; // the edges bend in a little of what lies outside
      const a = Math.max(0, Math.floor(((p.x - o) / this.w) * PROBE_W)), b = Math.min(PROBE_W - 1, Math.floor(((p.x + p.w + o) / this.w) * PROBE_W));
      const c = Math.max(0, Math.floor(((p.y - o) / this.h) * PROBE_H)), e = Math.min(PROBE_H - 1, Math.floor(((p.y + p.h + o) / this.h) * PROBE_H));
      for (let y = c; y <= e; y++) for (let x = a; x <= b; x++) {
        // The darkest point sits about as far below the average as the brightest sits above it.
        const j = y * PROBE_W + x, through = (v) => v * 0.92 * (1 - body) + tint * body;
        tops.push(through(peak[j])); cells.push(through(Math.max(0, 2 * lum[j] - peak[j])));
      }
    }
    if (!cells.length) return;
    cells.sort((x, y) => x - y); tops.sort((x, y) => x - y);
    // What the glass does to the page before the text sees it: focused light under the edges brightens it,
    // its shadow darkens it, and the top face adds a little reflection.
    const glare = this.light.caustics * 0.9, c = want || 4.5;
    const hi = tops[Math.floor(0.97 * (tops.length - 1))] * (1 + glare), lo = cells[Math.floor(0.02 * (cells.length - 1))] * (1 - glare * 0.8);
    const roof = (1.05 / c - 0.05) * 0.93 - 0.012, floor = Math.min(0.92, (c * 0.0545 - 0.05) * 1.1);
    const smoke = Math.min(1, roof / Math.max(hi, 1e-4)), haze = Math.max(0, (floor - lo) / Math.max(1 - lo, 1e-3));
    const costLight = 1 - smoke, costDark = haze * 1.6 + 0.12, better = costDark < costLight ? 'dark' : 'light';
    // The first frames of a film can arrive blank, so the first few readings are free to change their mind.
    let tone = g.material.ink ?? (this.readings < 5 ? better : g.tone);
    // Film flickers. Change ink only when the other colour has been clearly better for about a second;
    // until then the smoke or haze keeps the current one readable.
    if (!g.material.ink && better !== tone && Math.abs(costDark - costLight) > 0.2) { if (++g.votes >= 3) tone = better; } else g.votes = 0;
    g.to = !want ? [1, 0] : tone === 'light' ? [smoke, 0] : [1, haze];
    if (!g.tone) g.k = g.to.slice();
    if (tone !== g.tone) { g.tone = tone; g.votes = 0; for (const p of g.panels) p.el.dataset.liquidTone = tone; }
    this.soft = true;
  }

  easeTone(dt) {
    let live = false;
    for (const g of this.groups) for (let i = 0; i < 2; i++) {
      const to = g.to?.[i]; if (to === undefined || g.k[i] === to) continue;
      const n = g.k[i] + (to - g.k[i]) * (1 - Math.exp(-dt * 7)); g.k[i] = Math.abs(n - to) < 0.004 ? to : n; live = true;
    }
    return live;
  }

  readTimers() {
    const { gl, timer } = this;
    while (this.queries.length && gl.getQueryParameter(this.queries[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = this.queries.shift();
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) { this.gpuMs.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); if (this.gpuMs.length > 240) this.gpuMs.shift(); }
      gl.deleteQuery(q);
    }
  }

  /**
   * Drop resolution a step rather than drop frames. Late frames alone could be the page's own work, and GPU
   * timers read high on an idle GPU, so where timers exist (mostly Chrome) both have to agree.
   */
  pace(gap) {
    if (gap > 250) return;
    this.gaps.push(gap);
    if (this.gaps.length < 60) return;
    const s = this.gaps.sort((a, b) => a - b), late = s[30] > 1.4 * Math.min(s[3], 1000 / 60), g = this.gpuMs.slice(-30).sort((a, b) => a - b);
    this.gaps = [];
    const slow = this.timer && g.length ? g[g.length >> 1] > this.budget : true;
    this.lateRuns = late && slow ? (this.lateRuns ?? 0) + 1 : 0;
    if (this.lateRuns >= 2 && this.dpr > 1) { this.scale *= 0.82; this.lateRuns = 0; this.gpuMs.length = 0; this.dirty = true; }
  }
}
