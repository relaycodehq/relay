// Kobayashi's phase-field model of dendritic solidification (1993), with
// three additions that turn lone snowflakes into window frost:
// - every crystal has its own lattice direction, handed on from texel to
//   texel as it freezes and bent a little on the way, so fronds curve;
// - the glass has a temperature of its own (`glass.r`), cold at the frame;
// - ice that has been there a while sets, so the gaps between barbs stay open.
//
// ice:   r = how frozen (0..1), g = temperature, b = lattice angle, a = how set
// trace: r = meltwater, g = thickness, b = heat, a = which crystal

const COMMON = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 uv;
uniform sampler2D ice;
uniform vec2 cell;
vec4 cellAt(sampler2D what, vec2 where) { return textureLod(what, where, 0.0); }
uniform float DX;
`;

/** The anisotropic part of the flux, needed at the neighbours for the next pass. */
export const FLUX = `${COMMON}
out vec4 flux;
uniform float ridge;
uniform float EPS;
void main() {
  float l = cellAt(ice, uv - vec2(cell.x, 0)).r, r = cellAt(ice, uv + vec2(cell.x, 0)).r;
  float d = cellAt(ice, uv - vec2(0, cell.y)).r, u = cellAt(ice, uv + vec2(0, cell.y)).r;
  vec2 g = vec2(r - l, u - d) / (2.0 * DX);
  // On flat ground there is no direction, and atan(0, 0) is NaN on some cards.
  float way = dot(g, g) < 1e-9 ? 0.0 : atan(g.y, g.x);
  float turn = 6.0 * (way - cellAt(ice, uv).b);
  float e = EPS * (1.0 + ridge * cos(turn));
  float de = -EPS * 6.0 * ridge * sin(turn);
  flux = vec4(e * de * g.y, e * de * g.x, e * e, 0.0);
}`;

export const GROW = `${COMMON}
layout(location = 0) out vec4 nextIce;
layout(location = 1) out vec4 nextTrace;
uniform sampler2D flux, trace, glass;
uniform float dt, latent, noise, seed, setting, loss, bend, drive;
uniform vec4 heat[6];
uniform vec2 size;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  vec4 c = cellAt(ice, uv);
  vec4 t = cellAt(trace, uv);
  vec4 g = cellAt(glass, uv);
  vec2 ox = vec2(cell.x, 0), oy = vec2(0, cell.y);
  vec4 n[8];
  n[0] = cellAt(ice, uv - ox); n[1] = cellAt(ice, uv + ox);
  n[2] = cellAt(ice, uv - oy); n[3] = cellAt(ice, uv + oy);
  n[4] = cellAt(ice, uv - ox - oy); n[5] = cellAt(ice, uv + ox - oy);
  n[6] = cellAt(ice, uv - ox + oy); n[7] = cellAt(ice, uv + ox + oy);

  // Nine-point Laplacians: the five-point one favours the grid's own axes.
  vec4 near = n[0] + n[1] + n[2] + n[3], far = n[4] + n[5] + n[6] + n[7];
  vec4 lap = (4.0 * near + far - 20.0 * c) / (6.0 * DX * DX);

  vec4 fl = cellAt(flux, uv - ox), fr = cellAt(flux, uv + ox);
  vec4 fd = cellAt(flux, uv - oy), fu = cellAt(flux, uv + oy);
  vec2 dp = vec2(n[1].r - n[0].r, n[3].r - n[2].r) / (2.0 * DX);
  vec2 de2 = vec2(fr.z - fl.z, fu.z - fd.z) / (2.0 * DX);
  float e2 = cellAt(flux, uv).z;

  float p = c.r;
  float m = drive / 3.14159265 * atan(10.0 * (1.0 - c.g));
  float rough = noise * (hash(uv * size + seed) - 0.5);
  float push = -(fr.x - fl.x) / (2.0 * DX) + (fu.y - fd.y) / (2.0 * DX)
    + e2 * lap.r + dot(de2, dp)
    + p * (1.0 - p) * (p - 0.5 + m + rough);

  // Heat from the pointer, the caret, a breath or a running drop.
  float warm = 0.0;
  for (int i = 0; i < 6; i++) {
    float d = distance(uv * size, heat[i].xy) / max(heat[i].z, 1.0);
    warm += heat[i].w * exp(-d * d * 2.2);
  }
  float hot = max(t.b * 0.994, min(warm, 1.6));

  // Set ice doesn't move. Warm ice only ever melts, however cold the glass.
  float grown = dt / 0.0003 * push * exp(-c.a * c.a);
  if (hot > 0.05) grown = min(grown, 0.0);
  float next = clamp(p + grown - min(hot, 1.0) * (0.02 + 0.05 * p), 0.0, 1.0);
  float change = next - p;

  float around = (near.r + far.r + p) / 9.0;
  float wide = 0.0;
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 1.0472;
    wide += cellAt(ice, uv + vec2(cos(a), sin(a)) * cell * 5.0).r;
  }
  float set = c.a + dt / setting * smoothstep(0.12, 0.5, wide / 6.0 + around * 0.3);
  // Where it was warm, what's left of the ice can grow again.
  if (hot > 0.05) set = 0.0;
  else if (next < 0.01 && around < 0.004) set *= 0.995;

  float temperature = c.g + dt * lap.g + latent * change + dt * loss * (g.r + hot * 1.5 - c.g);

  // Freshly reached glass takes the lattice of its most frozen neighbour.
  float angle = c.b;
  float crystal = t.a;
  if (p < 0.03) {
    float most = p;
    int from = -1;
    for (int i = 0; i < 8; i++) if (n[i].r > most) { most = n[i].r; from = i; }
    if (from >= 0) {
      vec2 way = from == 0 ? -ox : from == 1 ? ox : from == 2 ? -oy : from == 3 ? oy
        : from == 4 ? -ox - oy : from == 5 ? ox - oy : from == 6 ? -ox + oy : ox + oy;
      angle = n[from].b + (g.b - 0.5) * bend;
      crystal = cellAt(trace, uv + way).a;
    }
  }

  float melted = max(0.0, -change);
  float water = clamp(t.r * 0.9975 + melted * 0.9, 0.0, 1.0) * (1.0 - 0.02 * next);
  float thick = clamp(t.g + dt * 9.0 * next * (1.0 - t.g) - melted, 0.0, 1.0) * smoothstep(0.0, 0.15, next);
  nextIce = vec4(next, clamp(temperature, -0.6, 2.4), angle, set);
  nextTrace = vec4(water, thick, hot, crystal);
}`;
