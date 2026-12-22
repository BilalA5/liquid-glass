---
name: liquid-glass
description: Turn a component or a whole interface into physically traced liquid glass on the web - real refraction, internal reflection, colour dispersion, caustics, frosting, panels that melt together, and text that stays readable. Ships a tested zero-dependency WebGL2 runtime that solves the light paths once per material and reuses them, so it costs about a millisecond per redraw and nothing while the page is still. Panels stretch as they move, ripple when touched, and carry a slight iridescent sheen. Use for /liquid-glass, "liquid glass", "Apple glass", "iOS 26 glass", "real glass UI", "refractive UI", "glass lens / loupe", or when glassmorphism (blur plus a white border) looks fake and should look like a solid piece of glass.
---

# Liquid glass

Turns ordinary HTML into real glass. The elements stay HTML: selectable, focusable, clickable. A canvas behind them draws the solid.

**Do not write a glass shader from scratch, and do not fake it with `backdrop-filter`, gradients and a white border.** Use `runtime/`. It is tuned and tested; a fresh one will look worse and cost more.

## 1. Decide what is glass

Glass is for controls that float over something worth seeing: bars, docks, transport buttons, a slider thumb, one panel, a lens.

- Never put glass on glass. A panel cannot see another panel through itself. Inside a panel use a flat fill: `color-mix(in srgb, currentColor 15%, transparent)`.
- Content (articles, tables, forms, long lists) stays solid. If everything is glass, nothing is.
- It needs a backdrop with detail and contrast: film, photography, a colour field with structure. Over flat white or grey there is nothing to bend, so say so and suggest a backdrop or a solid surface.
- One coloured piece of glass per view, for the main action.

## 2. Add it

Copy the `runtime/` files into the project (`liquid-glass.js`, `optics.js`, `shaders.js`, `under.js`, `liquid-glass.css`; for React also `LiquidStage.tsx` and `liquid-glass.d.ts`).

```html
<section data-liquid-stage>
  <video data-liquid-backdrop src="film.mp4" poster="film.jpg" autoplay muted loop playsinline></video>
  <h1 data-liquid-under>Text the glass should bend</h1>
  <nav data-liquid="regular" style="border-radius:32px">…links…</nav>
  <button data-liquid="clear" style="border-radius:32px">Play</button>
</section>
<script type="module">
  import { liquidGlass } from './liquid-glass.js';
  window.stage = liquidGlass(document.querySelector('[data-liquid-stage]'));
</script>
```

| attribute | meaning |
|---|---|
| `data-liquid-backdrop` | one `<video>`, `<img>` or `<canvas>`. `object-fit` and `object-position` are honoured. Must be same-origin or CORS-enabled |
| `data-liquid-under` | HTML that sits below the glass and must be seen through it: headlines, slider tracks, a scrolling page |
| `data-liquid="…"` | a panel: `clear`, `regular` (frosted, for text), `thick`, `bead` (a full dome, for lenses) |
| `data-liquid-options='{…}'` | per-panel changes, see [references/materials.md](references/materials.md) |
| `data-liquid-group="name"` | panels sharing a name melt together as they get close. `data-liquid-fuse` is the reach in px |
| `data-liquid-press` | swells under the finger. Automatic on buttons, links and sliders |

**Order matters.** In the stage: backdrop, then `under` content, then glass. The canvas is inserted before the first child that holds a panel.

Converting an existing component: remove its background, `backdrop-filter`, borders and box-shadows; keep its size, padding and `border-radius` (the runtime reads the radius); add `data-liquid`. The stylesheet supplies the fallback look.

## 3. Shape it like glass

- **Radius decides the edge.** The curved edge is never wider than the corner radius. Give panels 28 px or more, or use capsules. A 12 px radius makes a thin, dull edge.
- Keep inner fills and icons 10 px or more from the edge, so they do not cover the bright rim.
- Text on glass: `regular`, 15 px or larger, weight 500 or more. The runtime picks light or dark ink and adds only as much smoke or haze as 4.5:1 needs. Style with `currentColor` so everything follows.
- One light for the whole page. Move it with `stage.setLight({ azimuth })`, never per panel.
- Animate the element (CSS transitions, transforms, drag). The glass follows, since moving and resizing need no new tracing. Do not animate `thickness`, `bezel`, `gap`, `ior`, `curve` or `equator`: each new value is a new trace of about 20 ms. `tint`, `density`, `frost`, `iridescence`, `flow` and all light settings except `elevation` and `size` are free.

## 4. Check it

Serve with byte ranges (video cannot seek without them) and run the checker, from a folder where the `playwright` package resolves (Google Chrome must be installed). `SKILL` is the folder holding this file:

```bash
node $SKILL/scripts/serve.mjs <folder> 4178
node $SKILL/scripts/check.mjs http://127.0.0.1:4178/page.html
node $SKILL/scripts/shot.mjs http://127.0.0.1:4178/page.html out.png --size 1440x900
```

It covers drawing, sleeping when still, contrast measured from rendered pixels at three moments of the film, the CSS fallback, reduced motion, a lost GPU context, 390 px, and GPU time. For the fallback check, pass `forceFallback: location.search.includes('fallback')`.

**Then look at the screenshot, zoomed in on a corner.** You should see: the backdrop squeezed and bent at the edge, thin light on the lit side and a fainter one opposite, a sharp clean outline, slight colour fringing on high-contrast detail, and a soft shadow with brighter light inside it. If it looks like a blurred box with an outline, the radius is too small or the backdrop too plain.

## Limits, to state plainly

- A web page cannot read its own pixels, so glass bends only the backdrop and what is marked `data-liquid-under`. The under painter handles text, solid boxes, borders and images; not gradients, shadows, SVG, or form controls.
- Panels cannot be rotated or skewed; corners share one radius. Up to 8 panels per group.
- Each stage uses one WebGL context and browsers allow roughly 8 to 16, so use one stage per page region, not one per component.
- This is not RTX. Browsers have no access to hardware ray tracing. The rays are traced on the CPU, once.
- Without hardware WebGL2, or with reduced transparency or high contrast switched on, people get the CSS version.

## References

- [references/materials.md](references/materials.md): every setting, what it does to the picture, and recipes.
- [references/how-it-works.md](references/how-it-works.md): the optics, why WebGL2 over WebGPU and SVG filters, measurements. Read before changing the runtime, then run `scripts/validate-optics.mjs`.
- `examples/demo.html`: a draggable lens, fused buttons and a frosted control bar over a backdrop drawn in code.
