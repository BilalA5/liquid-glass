/** GLSL for liquid glass. One quad per group of panels; no scene, no extra passes. */

export const VERT = `#version 300 es
uniform vec4 uQuad;   // x0 y0 x1 y1, CSS px, y down
uniform vec2 uStage;
out vec2 vP;
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vP = mix(uQuad.xy, uQuad.zw, c);
  vec2 n = vP / uStage * 2.0 - 1.0;
  gl_Position = vec4(n.x, -n.y, 0.0, 1.0);
}`;

export const FRAG = (o) => `#version 300 es
precision highp float;
precision highp sampler2D;
#define MAX_SHAPES 8
#define TAPS ${o.taps}
#define RIM ${o.rim}
${o.under ? '#define UNDER' : ''}
in vec2 vP;
out vec4 outColor;
uniform vec2 uStage;
uniform float uPx;                 // device px per CSS px
uniform sampler2D uBack, uUnder, uView, uLight;
uniform vec4 uCover;               // stage px -> backdrop uv: scale, offset
uniform vec2 uBackSize;            // backdrop texels
uniform int uCount;
uniform vec4 uShape[MAX_SHAPES];   // centre, half size
uniform float uRadius[MAX_SHAPES];
uniform float uFuse;
uniform float uDepth, uReach, uThick, uGap, uIor, uCorner;
uniform float uFrost;                // mip level, 0 for clear glass
uniform vec3 uTint; uniform float uDensity, uBody;
uniform vec2 uTone;                // x: neutral density (multiply), y: white haze
uniform float uSaturate;
uniform vec3 uSunDir, uSunColor; uniform float uSunPower, uSunSize;
uniform float uSky, uCaustic, uShadow, uFar;
uniform vec3 uRoom;                // average colour of the backdrop, used as the light in the room
uniform vec4 uPress;               // centre, height, radius
uniform vec3 uWave;                // the ring a touch sends out: radius, strength in px, width
uniform vec3 uFlow;                // slow drift of the surface: strength in px, time, iridescence
uniform vec2 uFlat;                // light through, and reflected by, a plain pane

vec3 lin(vec3 c) { return c * c * (c * 0.305306011 + 0.682171111) + c * 0.012522878; }
vec3 gam(vec3 c) { c = clamp(c, 0.0, 1.0); return max(1.055 * pow(c, vec3(0.4166667)) - 0.055, 0.0); }

// Distance to the panels, and its gradient (pointing out). Panels in one group melt together.
vec3 boxSd(vec2 p, vec4 s, float r) {
  vec2 q = p - s.xy, a = abs(q) - s.zw + r, sg = vec2(q.x < 0.0 ? -1.0 : 1.0, q.y < 0.0 ? -1.0 : 1.0);
  float l = length(max(a, 0.0));
  if (a.x > 0.0 && a.y > 0.0) return vec3(l - r, sg * a / max(l, 1e-4));
  return a.x > a.y ? vec3(a.x - r, sg.x, 0.0) : vec3(a.y - r, 0.0, sg.y);
}
vec3 map(vec2 p) {
  vec3 m = boxSd(p, uShape[0], uRadius[0]);
  for (int i = 1; i < uCount; i++) {
    vec3 b = boxSd(p, uShape[i], uRadius[i]);
    if (uFuse > 0.0) {
      float h = clamp(0.5 + 0.5 * (b.x - m.x) / uFuse, 0.0, 1.0);
      vec2 g = mix(b.yz, m.yz, h);
      m = vec3(mix(b.x, m.x, h) - uFuse * h * (1.0 - h), g);
    } else if (b.x < m.x) m = b;
  }
  // Left unnormalised on purpose: where two panels melt together the slopes cancel, and the bend should too.
  return m;
}

vec3 pageAt(vec2 p, float lod) {
  vec3 c = textureLod(uBack, p * uCover.xy + uCover.zw, lod).rgb;
  #ifdef UNDER
  vec4 u = textureLod(uUnder, p / uStage, max(lod + log2(float(textureSize(uUnder, 0).x) / (uStage.x * uCover.x * uBackSize.x)), 0.0));
  c = u.rgb + c * (1.0 - u.a);
  #endif
  return lin(c);
}
// Frosted lookup: a cubic B-spline over a coarse mip. Smooth like a wide Gaussian, for four taps.
vec3 pageSoft(vec2 p, float lod) {
  // Whole mip levels only: the spline has to line up with the texels it reads or it leaves faint boxes.
  vec2 cell = 1.0 / (abs(uCover.xy) * vec2(textureSize(uBack, int(lod))));
  vec2 shift = uCover.zw / uCover.xy, q = (p + shift) / cell - 0.5, f = fract(q), i = floor(q);
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 a = w0 + w1, b = w2 + w3, o0 = (i - 0.5 + w1 / a) * cell - shift, o1 = (i + 1.5 + w3 / b) * cell - shift;
  return a.y * (a.x * pageAt(vec2(o0.x, o0.y), lod) + b.x * pageAt(vec2(o1.x, o0.y), lod))
       + b.y * (a.x * pageAt(vec2(o0.x, o1.y), lod) + b.x * pageAt(vec2(o1.x, o1.y), lod));
}
vec3 page(vec2 p, float lod) { return uFrost > 0.0 ? pageSoft(p, lod) : pageAt(p, lod); }

// Light reaching the page at p: 1 in the open, less in shadow, more where the glass focuses it.
vec3 lightAt(vec3 m) {
  float c = dot(-m.yz, uSunDir.xy) / max(length(uSunDir.xy) * length(m.yz), 1e-4);
  vec3 e = textureLod(uLight, vec2(0.5 - 0.5 * m.x / uReach, (acos(clamp(c, -1.0, 1.0)) / 3.14159265 * ${o.cH - 1}.0 + 0.5) / ${o.cH}.0), 0.0).rgb;
  // Deeper in than the corner radius the nearest edge flips along the diagonals, so let the effect go before that.
  float keep = smoothstep(1.0, 0.7, m.x / uReach) * (1.0 - smoothstep(0.15 * uCorner, 0.85 * uCorner, -m.x));
  // Where two panels melt together the slope passes through zero and its direction means nothing.
  return mix(vec3(1.0), e, uCaustic * keep * smoothstep(0.0, 0.9, length(m.yz)));
}

// What the glass reflects. A photographer lights glass with long softboxes, because a point light
// only ever makes dots: one long box low on the key side, a dimmer one opposite, and the key itself.
// Everything else it sees is the page around it, far out of focus.
vec3 sky(vec2 p, vec3 d) {
  float flat_ = length(d.xy), side = flat_ > 1e-3 ? dot(d.xy, -uSunDir.xy) / (flat_ * length(uSunDir.xy)) : 0.0;
  float key = exp((dot(d, -uSunDir) - 1.0) * uSunSize);
  float band = (d.z - 0.34) / 0.17, box = exp(-band * band);
  float strips = box * smoothstep(0.0, 0.75, flat_) * (smoothstep(0.2, 1.0, side) + 0.3 * smoothstep(0.3, 1.0, -side));
  vec3 around = mix(uRoom, pageAt(p + d.xy * 140.0, uFar), 0.65);
  return around * uSky * (0.45 + 0.55 * d.z) + uSunColor * uSunPower * (0.55 * key + strips);
}

// A liquid surface is never quite flat. Three long waves, as the slope they give the surface.
vec2 flow(vec2 p) {
  float t = uFlow.y;
  return uFlow.x * (vec2(0.8, 0.6) * cos(dot(p, vec2(0.0264, 0.0198)) + t * 0.9)
    + vec2(-0.5, 0.86) * cos(dot(p, vec2(-0.0205, 0.0353)) - t * 0.7)
    + vec2(0.95, -0.3) * 0.6 * cos(dot(p, vec2(0.0494, -0.0156)) + t * 1.3));
}
// Thin-film interference, the colour in a soap bubble: light off the top and bottom of a film a few
// hundred nanometres thick cancels at some wavelengths, and which ones depends on the angle.
// Scaled to keep its brightness, so it colours a reflection without adding light.
vec3 film(vec2 p, float cosI) {
  float nm = 430.0 + 90.0 * sin(dot(p, vec2(0.0091, 0.0137)) + uFlow.y * 0.35) + 45.0 * sin(dot(p, vec2(-0.0231, 0.0112)) - uFlow.y * 0.5);
  float path = 2.0 * 1.33 * nm * sqrt(1.0 - (1.0 - cosI * cosI) / 1.7689);
  vec3 i = 0.6 - 0.4 * cos(6.2831853 * path / vec3(640.0, 535.0, 450.0));
  return i / max(dot(i, vec3(0.2126, 0.7152, 0.0722)), 0.3);
}

vec3 finish(vec3 col, vec3 add, float path, float lit, float through) {
  // Beer-Lambert: coloured glass is deeper where the light travels further.
  col *= exp(-(1.0 - uTint) * uDensity * path / uThick);
  // Pigment in the glass scatters some light back, which is what lets a coloured button stay its colour.
  col = mix(col, uTint * (0.55 + 0.45 * lit) * through, uBody);
  float y = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3(y), col, uSaturate), 0.0) * uTone.x;
  col += (1.0 - min(col, 1.0)) * uTone.y;
  add = 1.0 - exp(-add);
  return col + add * (1.0 - clamp(col, 0.0, 1.0) * 0.6);
}

// The flat middle: nothing bends, both faces reflect the same patch of room. Most pixels end here.
vec3 flatGlass(vec2 p, float d, vec2 g, float lod) {
  vec3 e = d < uCorner ? lightAt(vec3(-d, -g)) : vec3(1.0);
  vec3 room = mix(uRoom, lin(textureLod(uBack, p * uCover.xy + uCover.zw, uFar).rgb), 0.65) * uSky;
  if (uFlow.x > 0.0) p += flow(p) * smoothstep(0.0, 14.0, d - uDepth);
  return finish(page(p, lod) * e * uFlat.x, room * uFlat.y, uThick, e.g, uFlat.x);
}

vec3 glass(vec2 p, float d, vec2 g, vec2 bend, float baseLod) {
  float u = sqrt(clamp(d / uDepth, 0.0, 1.0)), rim = step(d, uDepth);
  if (rim < 0.5) u = 1.0;
  vec4 a = textureLod(uView, vec2(u, 0.125), 0.0), b = textureLod(uView, vec2(u, 0.375), 0.0);
  vec4 c = textureLod(uView, vec2(u, 0.625), 0.0), e = textureLod(uView, vec2(u, 0.875), 0.0);
  float lod = uFrost > 0.0 ? baseLod : baseLod + log2(max(e.y, 1.0)) * 0.7;
  vec3 seen;
  // Under frosting, colours a few px apart blur back together, so there one lookup does the work of six.
  if (abs(a.x - a.z) * rim < (uFrost > 0.0 ? 2.5 : 0.12) && dot(bend, bend) < 0.01) {
    seen = page(p + g * a.y * rim, lod);
  } else {
    // Several wavelengths, each landing where its own index of refraction sends it.
    vec3 sum = vec3(0.0), wsum = vec3(0.0);
    for (int i = 0; i < TAPS; i++) {
      float w = float(i) / float(TAPS - 1);
      float o = w < 0.5 ? mix(a.x, a.y, w * 2.0) : mix(a.y, a.z, w * 2.0 - 1.0);
      vec3 k = vec3(max(0.0, 1.0 - 1.6 * w), max(0.0, 1.0 - abs(2.0 * w - 1.0) * 1.25), max(0.0, 1.6 * w - 0.6));
      sum += k * page(p + g * o * rim + bend * (1.0 + (w - 0.5) * 0.08), lod); wsum += k;
    }
    seen = sum / wsum;
  }
  // The page under the glass is lit through the glass, so its bright lines are refracted too.
  if (d < uReach) seen *= lightAt(rim > 0.0 ? map(p + g * a.y) : vec3(-d, -g));
  vec3 col = seen * a.w;
  vec3 N = normalize(vec3(-g * b.w, sqrt(max(1.0 - b.w * b.w, 0.0))) - vec3(bend * 0.012, 0.0));
  vec3 R = reflect(vec3(0.0, 0.0, -1.0), N);
  vec3 add = mix(sky(p, R), pageAt(p + g * b.x, baseLod + 1.0), b.y) * b.z;
  add += sky(p, vec3(g * c.x, sqrt(max(1.0 - c.x * c.x, 0.0)))) * c.y;
  add += sky(p, vec3(g * c.z, sqrt(max(1.0 - c.z * c.z, 0.0)))) * c.w;
  // Strongest where the surface turns away from the eye, nothing at all in the flat middle.
  float turn = smoothstep(0.06, 0.7, b.w) * uFlow.z;
  if (turn > 0.0) {
    vec3 f = film(p, N.z);
    add = add * mix(vec3(1.0), f, turn) + f * uRoom * turn * 0.14;
  }
  return finish(col, add, e.x, uBody > 0.0 ? lightAt(vec3(-d, -g)).g : 1.0, a.w);
}

void main() {
  vec3 m = map(vP);
  float cover = clamp(0.5 - m.x * uPx, 0.0, 1.0);
  float baseLod = max(0.0, log2(max(uCover.x * uBackSize.x / uPx, 1e-3)));
  vec4 res = vec4(0.0);
  if (cover < 1.0 && m.x < uReach) {
    // Outside: only change the page where light was moved. Darker goes to alpha, brighter is added.
    vec3 e = lightAt(m);
    float soft = uShadow * exp(-max(m.x, 0.0) * max(m.x, 0.0) / (uReach * uReach * 0.16));
    e *= 1.0 - soft;
    float dark = min(1.0, dot(e, vec3(0.3333)));
    vec3 back = pageAt(vP, baseLod);
    vec3 want = gam(back * max(e, vec3(dark))), base = gam(back) * pow(dark, 0.4166667);
    res = vec4(max(want - base, 0.0), 1.0 - pow(dark, 0.4166667));
  }
  if (cover > 0.0) {
    float d = max(-m.x, 0.0);
    float lod = baseLod;
    if (uFrost > 0.0) lod = uFrost;
    vec2 bend = vec2(0.0);
    bool touched = uPress.z != 0.0 || uWave.y != 0.0;
    if (touched) {
      vec2 q = vP - uPress.xy; float r2 = uPress.w * uPress.w, h = uPress.z * exp(-dot(q, q) / r2);
      // A shallow swell in the top face bends rays by (n - 1) * slope over the distance to the page.
      bend = -2.0 * q / r2 * h * (uIor - 1.0) * (uThick + uGap) * smoothstep(0.0, uDepth * 0.6, d);
      float r = sqrt(max(dot(q, q), 1e-3)), x = (r - uWave.x) / uWave.z;
      bend += q / r * uWave.y * x * exp(-x * x) * smoothstep(0.0, uDepth * 0.5, d) * smoothstep(0.0, uWave.z, r);
    }
    vec3 col = vec3(0.0);
    if (d > uDepth && !touched) col = flatGlass(vP, d, -m.yz, lod);
    else if (d < 4.0) {
      // The rim turns through ninety degrees in a few pixels, so average across the pixel there.
      // Only the part of the pixel that is glass counts, or the outline breaks into dashes.
      float lo = max(-m.x - 0.5 / uPx, 0.35), hi = max(-m.x + 0.5 / uPx, lo + 0.15);
      for (int i = 0; i < RIM; i++) {
        col += glass(vP, mix(lo, hi, (float(i) + 0.5) / float(RIM)), -m.yz, bend, lod);
      }
      col /= float(RIM);
    } else col = glass(vP, d, -m.yz, bend, lod);
    if (uPress.z != 0.0) { vec2 q = vP - uPress.xy; col += abs(uPress.z) / uPress.w * 0.55 * exp(-dot(q, q) / (uPress.w * uPress.w * 1.4)) * (1.0 - min(col, 1.0)); }
    // One step of dither keeps wide frosted gradients from banding.
    float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
    vec4 inside = vec4(clamp(gam(col) + n / 255.0, 0.0, 1.0), 1.0);
    res = mix(res, inside, cover);
  }
  outColor = res;
}`;

/** A 64 by 36 thumbnail of the page, read back to choose ink colour and light the room. */
export const PROBE_FRAG = (o) => `#version 300 es
${o.under ? '#define UNDER' : ''}
precision highp float;
in vec2 vP; out vec4 o;
uniform vec2 uStage; uniform vec4 uCover; uniform float uLod, uUnderLod;
uniform sampler2D uBack, uUnder;
vec3 at(vec2 p, float finer) {
  vec3 c = textureLod(uBack, p * uCover.xy + uCover.zw, max(uLod - finer, 0.0)).rgb;
  #ifdef UNDER
  vec4 u = textureLod(uUnder, p / uStage, max(uUnderLod - finer, 0.0)); c = u.rgb + c * (1.0 - u.a);
  #endif
  return c;
}
void main() {
  // Colour is the average of the cell. Alpha is its brightest ninth, so a small highlight cannot hide.
  float top = 0.0;
  for (int i = 0; i < 9; i++) {
    vec3 c = at(vP + (vec2(i % 3, i / 3) - 1.0) / 3.0 * uStage / vec2(64.0, 36.0), 1.6);
    top = max(top, dot(c * c, vec3(0.2126, 0.7152, 0.0722)));
  }
  o = vec4(at(vP, 0.0), sqrt(top));
}`;
