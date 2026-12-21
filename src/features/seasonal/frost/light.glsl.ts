// Lights the grown ice: relief from how frozen and how thick it is, facets
// that catch the light crystal by crystal, hoar between them, and meltwater.

export const LIGHT = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 uv;
out vec4 color;
uniform sampler2D ice, trace, glass, fog;
uniform vec2 cell, size, sun;
uniform float time, dark, ratio, foggy;
uniform vec4 drops[6];

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

/** Blurs of the ice stacked up: crests along the middle of every barb. */
float relief(vec2 at) {
  return textureLod(ice, at, 0.0).r * 0.22 + textureLod(ice, at, 1.0).r * 0.3
    + textureLod(ice, at, 2.0).r * 0.3 + textureLod(ice, at, 3.2).r * 0.28
    + textureLod(trace, at, 1.0).g * 0.5;
}

/** Meltwater beads: domes on a jittered grid, as wide as the water allows. */
vec3 beads(vec2 at, float water, float grid) {
  vec2 id = floor(at / grid);
  vec3 best = vec3(0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 k = id + vec2(x, y);
    vec2 middle = (k + 0.2 + 0.6 * vec2(hash(k), hash(k + 7.7))) * grid;
    float r = grid * 0.52 * hash(k + 3.1) * smoothstep(0.0, 0.55, water);
    vec2 d = (at - middle) / max(r, 0.001);
    float dome = 1.0 - dot(d, d);
    if (dome > 0.0 && dome > best.z) best = vec3(d, dome);
  }
  return best;
}

void main() {
  vec4 i = texture(ice, uv);
  vec4 t = texture(trace, uv);
  vec4 g = texture(glass, uv);
  vec2 at = uv * size / ratio;
  float frozen = smoothstep(0.25, 0.75, i.r);

  vec2 slope = vec2(relief(uv + vec2(cell.x, 0)) - relief(uv - vec2(cell.x, 0)),
                    relief(uv + vec2(0, cell.y)) - relief(uv - vec2(0, cell.y)));
  float pick = hash(vec2(t.a * 91.7, 4.2));
  vec2 lean = vec2(cos(i.b * 3.0 + pick * 6.28), sin(i.b * 3.0 + pick * 6.28)) * (0.1 + 0.16 * pick);
  vec3 n = normalize(vec3(-slope * 4.6 - lean, 1.0));

  vec3 toSun = normalize(vec3((sun - at) / 260.0, 0.75));
  vec3 halfway = normalize(toSun + vec3(0, 0, 1));
  float shine = pow(max(dot(n, halfway), 0.0), 46.0);
  // Light from the upper left, only ever adding: ice has no black side.
  float lit = max(dot(n, normalize(vec3(-0.4, -0.7, 0.6))), 0.0);
  float crest = clamp(relief(uv) - 0.25, 0.0, 1.0);
  // Barbs are thin at their rims and bend the light most there.
  float rim = clamp(length(vec2(textureLod(ice, uv + vec2(cell.x, 0), 0.6).r - textureLod(ice, uv - vec2(cell.x, 0), 0.6).r,
                                textureLod(ice, uv + vec2(0, cell.y), 0.6).r - textureLod(ice, uv - vec2(0, cell.y), 0.6).r)) * 1.5, 0.0, 1.0);

  // Single flakes of hoar flash as the light crosses them.
  vec2 speck = floor(at * 1.35);
  vec2 tilt = vec2(hash(speck), hash(speck + 19.1)) * 2.0 - 1.0;
  float flash = pow(max(0.0, 1.0 - length(tilt - toSun.xy * 0.9 - 0.25 * vec2(sin(time * 0.23), cos(time * 0.19))) * 1.15), 14.0);
  flash *= step(0.62, hash(speck + 4.4));

  float quiet = g.g;
  vec3 tint;
  float a;
  float seen = smoothstep(0.08, 0.6, i.r);
  if (dark > 0.5) {
    tint = mix(vec3(0.4, 0.66, 1.0), vec3(0.9, 0.965, 1.0), clamp(crest * 0.45 + pow(lit, 3.0) * 0.8, 0.0, 1.0));
    a = seen * (0.1 + 0.26 * crest + 0.62 * pow(lit, 4.0) + 0.3 * rim);
    a += seen * shine * 0.5 + frozen * flash * 0.95;
    tint = mix(tint, vec3(1), clamp(shine * 0.8 + flash, 0.0, 1.0));
  } else {
    tint = mix(vec3(0.27, 0.52, 0.82), vec3(0.6, 0.79, 0.96), clamp(lit * 1.1, 0.0, 1.0));
    a = seen * (0.1 + 0.2 * crest + 0.34 * (1.0 - lit) + 0.3 * rim);
    tint = mix(tint, vec3(1), clamp(shine * 0.8 + flash, 0.0, 1.0));
  }

  // Hoar: breath frozen on the glass, eaten away right around the crystals.
  float eaten = textureLod(ice, uv, 4.0).r;
  float cold = smoothstep(1.0, 0.15, g.r) * (1.0 - smoothstep(0.0, 0.3, t.b));
  float grain = noise(at * 2.6) * 0.55 + noise(at * 5.3) * 0.45;
  float mist = noise(at * 0.045 + 3.0) * 0.6 + noise(at * 0.13) * 0.4;
  float hoar = cold * (1.0 - frozen) * (0.035 + 0.1 * mist + 0.05 * grain * mist) * (1.0 - 0.6 * smoothstep(0.1, 0.5, eaten));
  // The ice lights up the glass around it.
  hoar += (1.0 - frozen) * 0.16 * smoothstep(0.0, 0.7, textureLod(ice, uv, 5.0).r);
  vec3 hoarTint = dark > 0.5 ? vec3(0.45, 0.68, 1.0) : vec3(0.42, 0.66, 0.94);
  tint = mix(tint, hoarTint, hoar / max(hoar + a, 0.001));
  a = a + hoar * (1.0 - a);

  a = clamp(a, 0.0, 0.94) * quiet * 0.9;

  // Someone's breath, in droplets too fine to see but not quite.
  if (foggy > 0.5) {
    float breathed = texture(fog, uv).a;
    float fine = 0.82 + 0.3 * grain - 0.12 * hash(floor(at * 1.6));
    float f = smoothstep(0.02, 0.9, breathed * fine) * (dark > 0.5 ? 0.36 : 0.45) * (1.0 - 0.55 * frozen) * g.a;
    vec3 fogTint = dark > 0.5 ? vec3(0.74, 0.84, 0.95) : vec3(0.6, 0.74, 0.88);
    tint = mix(tint, fogTint, f / max(f + a * (1.0 - f), 0.001));
    a = a + f * (1.0 - a);
  }

  // Meltwater.
  vec3 bead = beads(at, t.r, 6.5);
  vec3 small = beads(at + 31.0, t.r, 3.6);
  if (small.z > bead.z) bead = small;
  for (int k = 0; k < 6; k++) {
    if (drops[k].z <= 0.0) continue;
    vec2 d = (at - drops[k].xy) / drops[k].z;
    d.y *= d.y < 0.0 ? 0.62 : 1.0;
    float dome = 1.0 - dot(d, d);
    if (dome > 0.0) bead = vec3(d, dome * 1.4);
  }
  if (bead.z > 0.0) {
    float body = smoothstep(0.0, 0.25, bead.z) * (1.0 - frozen);
    float glint = smoothstep(0.42, 0.1, distance(bead.xy, vec2(-0.34, -0.42)));
    float under = smoothstep(0.15, 0.95, bead.y * 0.8 + bead.x * 0.3);
    vec3 water = dark > 0.5 ? mix(vec3(0.42, 0.62, 0.86), vec3(1), glint) : mix(vec3(0.2, 0.42, 0.7), vec3(1), glint);
    float wa = body * (0.1 + 0.75 * glint + 0.3 * under) * g.a;
    tint = mix(tint, water, wa / max(wa + a * (1.0 - wa), 0.001));
    a = a + wa * (1.0 - a);
  }

  color = vec4(tint * a, a);
}`;
