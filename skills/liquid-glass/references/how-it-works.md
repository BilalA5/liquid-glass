# How it works

## The idea: trace once, look up forever

A panel's top and bottom surfaces depend only on the distance `d` in from its edge. Looking straight down, the ray at any pixel therefore stays in the vertical plane holding the edge normal, on straight edges and round corners alike. Tracing one cross-section solves every pixel of every panel of that material, at any size.

`optics.js` does that on the CPU in double precision: exact Fresnel, refraction in and out, total internal reflection followed up to 8 bounces, the first partial reflection off the lower face, path length for absorption, for three wavelengths. Result: a 256x4 table. A second 128x16 table comes from sending light through the same solid onto the page, by the angle between the light and the edge. That gives the shadow and caustics. Together they are 24 KB.

The shader finds `d` with a rounded-box distance function, reads the tables, and samples the backdrop where each wavelength lands. Moving, resizing and melting panels only change uniforms.

`scripts/validate-optics.mjs` compares the table with a brute-force 3D trace of the same solid: 95% of rays land within about 0.001 px, and under 1% disagree on whether they bounce. Approximate, on purpose: fused panels (their edge normal turns along the ray), corners when the ray runs past the corner's centre, and the press swell (a thin-lens estimate).

## What is physical and what is styled

Physical: refraction, dispersion order, Fresnel, internal reflection, absorption, caustic shape. Styled: dispersion strength is well above real window glass, the iridescence uses the thin-film interference formula but a made-up film on the surface, the stretch and ripple are springs rather than a fluid simulation, the room is two softboxes plus the blurred backdrop, smoke and haze exist for legibility, and `shadow` is an extra contact shadow.

## Why WebGL2

Measured on an Apple M2 in Chrome at 2560x1440, 55% of the screen under glass, milliseconds per draw:

| | WebGL2 | WebGPU |
|---|---|---|
| table lookup | 0.169 | 0.167 |
| tracing every pixel, every frame | 1.24 | 1.19 |

The API made no difference; not re-tracing was about 7 times cheaper. Video upload varied more between runs than between APIs. So WebGL2 wins on reach. SVG `feDisplacementMap` through `backdrop-filter: url()` can bend live HTML but is not available in Firefox, has 8-bit offsets, and no dispersion, reflection or caustics.

When measuring, turn blending on: tile-based GPUs skip hidden opaque layers and report times that are far too good. Timer queries on an idle page read several times too high because the GPU is clocked down; use `stage.benchmark()`.

## Frame rules

- Redraw only on a new video frame, a moved or resized panel, a press, or a settling animation. Otherwise the loop stops.
- The flat middle of a panel takes a short path: one lookup when clear, four when frosted. Six wavelengths are sampled only on the curved edge, and extra samples only in the outermost 4 px.
- Frosting is a cubic B-spline over a whole mip level. Between levels it shows faint boxes.
- Brightness under panels is read back through a fence every 350 ms, so it never stalls the page.
- If frames arrive late for about two seconds and the GPU timer is over `gpuBudgetMs` (4), resolution drops a step. Browsers without GPU timers go by late frames alone.

## Motion

- **Weight.** Each panel has a spring that trails it. The front edge is always exactly where the element is; the back edge catches up, and the shape thins across the direction of travel. Jumps over 240 px are not treated as movement.
- **Touch.** The surface swells under the finger and sends out one ring, gone in 0.6 s.
- With reduced motion, none of this moves.
