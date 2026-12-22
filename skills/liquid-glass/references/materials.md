# Materials and light

Lengths are CSS pixels. Set per panel with `data-liquid-options`, for all panels with `liquidGlass(el, { material })`, or live with `stage.setMaterial(el, {…})`.

## Shape (a new value is traced again, about 20 ms)

| setting | clear | what it does |
|---|---|---|
| `thickness` | 18 | height of the solid. More bends more |
| `bezel` | 28 | width of the curved edge, capped at the corner radius. `"full"` curves all the way to the middle, a lens |
| `gap` | 12 | how far it floats above the page. More means stronger bending and a longer shadow |
| `equator` | 0.26 | where the widest point sits: 0 is flat-bottomed, 0.5 is a pebble. Higher gives a second inner line |
| `curve` | 2.3 | 2 is a circular edge, 3 to 4 stays flat longer and turns down sharply |
| `ior` | 1.5 | 1.33 water, 1.5 glass, 1.8 heavy crystal, 2.4 diamond |
| `dispersion` | 1.4 | colour fringing. 0 none, 1 dense flint, above 3 looks like a toy |

## Colour and legibility (free to change)

| setting | what it does |
|---|---|
| `frost` | blur in px, in steps of a doubling: 3, 7, 14, 28 |
| `tint`, `density` | coloured glass that filters light, deeper where thicker. It can only remove colour, so ruby over a blue sky goes dark |
| `body` | 0 to 1, pigment that scatters light back. Use 0.5 to 0.7 for a button that must keep its colour anywhere |
| `contrast` | ratio to hold for text, 0 for off. 4.5 body text, 3 for icons and large type |
| `ink` | force `"light"` or `"dark"` instead of choosing from the backdrop |
| `iridescence` | 0 to 1, thin-film colour on the reflections, like a soap bubble. 0.3 is a pearl sheen, above 0.6 turns neon |
| `flow` | slow ripple in the flat middle of clear glass, about this many px of bend. It moves only while something else is redrawing, so a still page still sleeps. Off when frosted |
| `saturate`, `shadow` | colour strength seen through it, contact shadow |

## Light, one per stage

`azimuth` 125 (degrees, 90 is from the top), `elevation` 48, `size` 0.16 (bigger is softer), `power` 19, `color`, `sky` 0.5 (how much of the room it reflects), `caustics` 0.36 (share of the light that comes from the lamp: 0 no focused light or directional shadow, 1 a dark room with one lamp).

Match the light to the footage. Low evening sun on the right: `{ azimuth: 35, elevation: 30, color: '#ffd9a8' }`.

## Recipes

- **Navigation or text panel**: `regular`.
- **Icon dock over film**: `clear` with `{"frost":3,"contrast":4.5}`.
- **Main action**: `clear` with `{"tint":"#e0261c","density":1.2,"body":0.62,"contrast":4.5,"ink":"light"}`.
- **Slider thumb**: `clear` with `{"thickness":26,"bezel":30,"gap":6,"dispersion":2.2}`, over a track marked `data-liquid-under`.
- **Loupe**: a circle, `bead` with `{"thickness":74,"gap":34,"equator":0.42}`. Raise `gap` for more magnification.
- **Buttons that pull together**: same `data-liquid-group`, `data-liquid-fuse="30"`, 10 to 14 px apart.
