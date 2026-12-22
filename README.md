# Liquid glass

A skill for Claude Code and other coding agents that turns ordinary HTML into liquid glass. The light is actually traced: the glass bends what is behind it, splits colour at the edges, throws light onto the page and carries a slight soap-bubble sheen. Panels stretch as they move, ripple when touched, and melt together when they get close.

Your buttons, links and text stay real HTML. A canvas behind them draws the glass.

![A satellite dashboard with glass panels over a film of Earth from the Moon](images/dashboard.png)

![Three phone screens with glass controls: mountain weather, sleep sounds and an aurora forecast](images/phones.png)

## Install

```bash
npx skills add BilalA5/liquid-glass
```

Then ask your agent for it, for example: `/liquid-glass turn this toolbar into glass`.

To see it first, clone the repo and run:

```bash
node skills/liquid-glass/scripts/serve.mjs skills/liquid-glass 4178
# open http://127.0.0.1:4178/examples/demo.html
```

## Use it without an agent

Copy `skills/liquid-glass/runtime` into your project. It has no dependencies.

```html
<link rel="stylesheet" href="runtime/liquid-glass.css">

<section data-liquid-stage>
  <video data-liquid-backdrop src="film.mp4" autoplay muted loop playsinline></video>
  <h1 data-liquid-under>Text the glass should bend</h1>
  <nav data-liquid="regular" style="border-radius: 32px">…</nav>
</section>

<script type="module">
  import { liquidGlass } from './runtime/liquid-glass.js';
  liquidGlass(document.querySelector('[data-liquid-stage]'));
</script>
```

There is a React wrapper with types in `LiquidStage.tsx`. Every setting is in [materials.md](skills/liquid-glass/references/materials.md).

## Performance

The rays are traced once per material, in about 20 ms, and stored in a 24 KB table. After that each pixel looks its answer up. The glass redraws only when something changes, so a still page draws nothing.

Measured on an Apple M2 in Chrome, 2880 × 1800 pixels:

| Page | Glass, per redraw | With a new film frame |
|---|---|---|
| Dashboard, four panels, 47% of the screen | 1.8 ms | 2.4 ms |
| Large magnifying lens | 1.1 ms | 1.6 ms |
| Car remote, four panels | 0.7 ms | 1.2 ms |

At 60 frames a second there are 16.7 ms to spend. Wall-clock time and the GPU's own timer agree on these numbers. It is still more work than plain CSS blur: with film playing, the dashboard kept the GPU about 17% busy, against 8% for `backdrop-filter`.

Measure your own page with `node skills/liquid-glass/scripts/bench.mjs <url>` (needs the `playwright` package and Chrome).

## Limits

- Glass can bend the backdrop (one image, video or canvas) and content marked `data-liquid-under`. A web page cannot read the rest of its own pixels.
- It needs something worth bending. Over a flat colour, glass has nothing to show.
- Panels cannot be rotated.
- Tested in Chrome on an Apple M2. Not yet tested in Safari, Firefox, on phones or on other GPUs.
- Without hardware WebGL2, or when someone asks for reduced transparency or higher contrast, it falls back to CSS blur.

## How it works

[how-it-works.md](skills/liquid-glass/references/how-it-works.md) covers the optics, what is physical and what is styled, and why it uses WebGL2 rather than WebGPU.

## License

MIT. The film clips in the pictures are not part of this repository.
