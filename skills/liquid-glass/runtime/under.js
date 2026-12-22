/**
 * Paints ordinary HTML into a 2D canvas so the glass can bend it. WebGL cannot read the page,
 * so anything that should be seen through the glass has to be drawn twice: once by the browser, once here.
 *
 * Covers what sits under real toolbars: text, solid boxes with rounded corners and borders, images.
 * Not covered: gradients, shadows, filters, background images, form controls, SVG. Put those in an <img>.
 */
export function paintUnder(roots, stage, dpr, canvas) {
  const s = stage.getBoundingClientRect(), W = stage.clientWidth, H = stage.clientHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  const c = canvas.getContext('2d');
  const ox = s.left + stage.clientLeft, oy = s.top + stage.clientTop;
  c.setTransform(dpr, 0, 0, dpr, -ox * dpr, -oy * dpr);
  const seen = (r) => r.width > 0 && r.height > 0 && r.right > ox && r.left < ox + W && r.bottom > oy && r.top < oy + H;
  const clear = (v) => !v || v === 'transparent' || /, 0\)$/.test(v);

  const walk = (el, alpha) => {
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden') return;
    const a = alpha * parseFloat(st.opacity); if (a < 0.01) return;
    const r = el.getBoundingClientRect(), hit = seen(r), clips = st.overflowX !== 'visible' || st.overflowY !== 'visible';
    if (!hit && clips) return;
    c.save(); c.globalAlpha = a;
    const rad = Math.min(parseFloat(st.borderTopLeftRadius) || 0, r.width / 2, r.height / 2), box = () => { c.beginPath(); c.roundRect(r.left, r.top, r.width, r.height, rad); };
    if (hit) {
      if (!clear(st.backgroundColor)) { c.fillStyle = st.backgroundColor; box(); c.fill(); }
      if (el instanceof HTMLImageElement && el.complete && el.naturalWidth) {
        const k = st.objectFit === 'cover' ? Math.max(r.width / el.naturalWidth, r.height / el.naturalHeight) : 0;
        const w = k ? el.naturalWidth * k : r.width, h = k ? el.naturalHeight * k : r.height;
        c.save(); box(); c.clip(); c.drawImage(el, r.left + (r.width - w) / 2, r.top + (r.height - h) / 2, w, h); c.restore();
      }
      const bw = parseFloat(st.borderTopWidth);
      if (bw && st.borderTopStyle !== 'none' && !clear(st.borderTopColor)) { c.strokeStyle = st.borderTopColor; c.lineWidth = bw; c.beginPath(); c.roundRect(r.left + bw / 2, r.top + bw / 2, r.width - bw, r.height - bw, Math.max(0, rad - bw / 2)); c.stroke(); }
      if (clips) { box(); c.clip(); }
    }
    for (const n of el.childNodes) {
      if (n.nodeType === 1) { if (!(n instanceof SVGElement)) walk(n, a); } else if (n.nodeType === 3 && n.data.trim()) text(n, st);
    }
    c.restore();
  };

  const text = (node, st) => {
    c.font = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
    if ('letterSpacing' in c) c.letterSpacing = st.letterSpacing === 'normal' ? '0px' : st.letterSpacing;
    if ('fontKerning' in c) c.fontKerning = 'normal';
    c.fillStyle = st.color; c.textBaseline = 'alphabetic';
    const range = document.createRange(), up = st.textTransform === 'uppercase', data = node.data;
    // One draw per rendered line: walk words, start a new run whenever the browser wrapped.
    let run = '', at = null;
    const flush = () => { if (run && at) { const m = c.measureText('x'), a = m.fontBoundingBoxAscent, d = m.fontBoundingBoxDescent; c.fillText(up ? run.toUpperCase() : run, at.left, at.top + (at.height - a - d) / 2 + a); } run = ''; at = null; };
    for (const w of data.matchAll(/\S+/g)) {
      range.setStart(node, w.index); range.setEnd(node, w.index + w[0].length);
      const r = range.getClientRects()[0]; if (!r) continue;
      if (at && Math.abs(r.top - at.top) < 2) run += ' ' + w[0]; else { flush(); at = seen(r) ? r : null; run = w[0]; }
    }
    flush();
  };

  for (const el of roots) walk(el, 1);
  return canvas;
}
