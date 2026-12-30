import { MAX_DRIPS } from './drips';
import { MAX_DENSITY } from './fog-model';
import { ART, MAX_STICKERS } from './stickers';

/** Brush segments applied per frame; the rest wait for the next one. */
export const MAX_SEGMENTS = 48;

export const VERTEX = `#version 300 es
in vec2 pos;
out vec2 uv;
void main() { uv = pos * 0.5 + 0.5; gl_Position = vec4(pos, 0.0, 1.0); }`;

const HEAD = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Turning each layer hides the square grid underneath, which shows where fog is thin.
float wisps(vec2 p) {
  mat2 turn = mat2(0.80, 0.60, -0.60, 0.80);
  float sum = 0.0, part = 0.5;
  p = turn * p * 9.0;
  for (int i = 0; i < 4; i++) { sum += part * noise(p); p = turn * p * 2.13 + 5.2; part *= 0.5; }
  return sum / 0.9375;
}`;

/** Advances fog density: evaporate, add breath, then wipe. */
export const SIMULATE = `${HEAD}
uniform sampler2D prev;
uniform sampler2D secret;         // white where a hidden message was written
uniform float reveal;             // 1 while composing: show the message at once
uniform float aspect;
uniform float evaporation;
uniform float creep;            // frost growing in from the frame this frame
uniform vec4 breath;            // x, y, radius, amount
uniform int segmentCount;
uniform vec4 segments[${MAX_SEGMENTS}];
uniform float radii[${MAX_SEGMENTS}];
void main() {
  vec2 p = vec2(uv.x * aspect, 1.0 - uv.y);
  float fog = max(0.0, texture(prev, uv).r - evaporation);
  if (creep > 0.0) {
    // Distance to the frame, shrinking faster in corners, where frost is deepest.
    vec2 side = max(min(p, vec2(aspect, 1.0) - p), 0.001);
    float edge = pow(pow(side.x, -2.0) + pow(side.y, -2.0), -0.5);
    float lobes = noise(p * 4.0 + 3.0);
    float reach = 0.03 + 0.22 * lobes * lobes + 0.10 * noise(p * 13.0) + 0.05 * noise(p * 41.0);
    float ice = 1.1 * smoothstep(reach, reach * 0.3, edge);
    fog = max(fog, min(ice, fog + creep));
  }
  float grease = texture(secret, vec2(uv.x, 1.0 - uv.y)).r;
  if (breath.w > 0.0) {
    vec2 d = (p - breath.xy) / breath.z;
    // Uneven condensation gives the patch a ragged, organic edge.
    float grain = 0.65 + 0.7 * wisps(p);
    fog = min(${MAX_DENSITY.toFixed(2)}, fog + breath.w * grain * exp(-dot(d, d)) * (1.0 - grease));
  }
  float keep = 1.0 - grease * reveal;
  for (int i = 0; i < segmentCount; i++) {
    vec2 a = segments[i].xy, ab = segments[i].zw - a;
    float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0);
    float r = radii[i];
    keep = min(keep, smoothstep(r * 0.72, r * 1.08, distance(p, a + ab * t)));
  }
  color = vec4(fog * keep, 0.0, 0.0, 1.0);
}`;

/** One axis of a 9-tap Gaussian. Reads a mip level so the source never aliases. */
export const BLUR = `${HEAD}
uniform sampler2D source;
uniform vec2 stride;
uniform float lod;
void main() {
  vec3 c = textureLod(source, uv, lod).rgb * 0.227;
  c += (textureLod(source, uv + stride, lod).rgb + textureLod(source, uv - stride, lod).rgb) * 0.1946;
  c += (textureLod(source, uv + stride * 2.0, lod).rgb + textureLod(source, uv - stride * 2.0, lod).rgb) * 0.1216;
  c += (textureLod(source, uv + stride * 3.0, lod).rgb + textureLod(source, uv - stride * 3.0, lod).rgb) * 0.0541;
  c += (textureLod(source, uv + stride * 4.0, lod).rgb + textureLod(source, uv - stride * 4.0, lod).rgb) * 0.0162;
  color = vec4(c, 1.0);
}`;

/** The ice pattern never changes, so it is drawn once per window size and reused. */
export const CRYSTALS = `${HEAD}
uniform float aspect;
// Ice: feathers that branch off a spine, in patches that blend into each other.
float feathers(vec2 p, float scale, float seed) {
  vec2 g = p * scale + 0.9 * vec2(noise(p * 4.0 + seed), noise(p * 4.0 + seed + 9.0));
  vec2 cell = floor(g);
  float sum = 0.0, weight = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 id = cell + vec2(x, y);
    float h = hash(id + seed);
    vec2 q = g - id - vec2(h, hash(id + seed + 31.7));
    float near = exp(-3.5 * dot(q, q));
    float turn = h * 6.2832;
    q = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * q;
    // Barbs sweep back from the spine at a steady angle.
    float barb = 1.0 - abs(2.0 * noise(vec2((q.x - abs(q.y) * 1.6) * 15.0, h * 90.0 + q.y * 1.5)) - 1.0);
    float spine = exp(-abs(q.y) * 26.0);
    sum += near * max(barb * barb, spine);
    weight += near;
  }
  return sum / max(weight, 1e-4);
}
void main() {
  vec2 p = vec2(uv.x * aspect, 1.0 - uv.y);
  color = vec4(vec3(0.6 * feathers(p, 5.0, 0.0) + 0.4 * feathers(p, 13.0, 57.0)), 1.0);
}`;

export const COMPOSITE = `${HEAD}
uniform sampler2D video;
uniform sampler2D blurred;
uniform sampler2D fogMap;
uniform vec2 texel;
uniform float aspect;
uniform float videoAspect;
uniform float frost;
uniform float night;
uniform float time;
uniform sampler2D atlas;
uniform sampler2D crystals;
uniform float stickerSize;
uniform float pixel;               // glass units per screen pixel
uniform int stickerCount;
uniform vec4 stickers[${MAX_STICKERS}];  // x, y, scale, art
uniform vec2 turns[${MAX_STICKERS}];     // cos, sin
uniform int dropCount;
uniform vec4 drops[${MAX_DRIPS}];  // x, y, radius
// Same mapping as videoToGlass() in geometry.ts, inverted.
vec2 toVideo(vec2 p) {
  vec2 q = vec2(p.x / aspect, p.y) - 0.5;
  if (aspect > videoAspect) q.y *= videoAspect / aspect; else q.x *= aspect / videoAspect;
  return vec2(0.5 - q.x, 0.5 + q.y);
}
// The room as this mood lights it.
vec3 grade(vec3 c) {
  c = mix(c, c * vec3(0.90, 1.0, 1.10) + vec3(0.0, 0.01, 0.025), frost);
  vec3 dark = pow(c, vec3(1.25)) * vec3(0.68, 0.79, 1.06) + vec3(0.0, 0.006, 0.025);
  return mix(c, dark, night);
}
// Stickers sit on the glass, over the reflection and under the fog.
vec3 withStickers(vec3 c, vec2 p, float blur) {
  for (int i = 0; i < stickerCount; i++) {
    vec4 s = stickers[i];
    float size = stickerSize * s.z;
    vec2 q = p - s.xy;
    if (abs(q.x) > size * 1.45 || abs(q.y) > size * 1.45) continue;
    mat2 turn = mat2(turns[i].x, -turns[i].y, turns[i].y, turns[i].x);
    vec2 a = turn * q / size * 0.5 + 0.5;
    vec2 b = turn * (q - vec2(0.0, 0.006 * s.z * s.z)) / size * 0.5 + 0.5;
    float lod = max(0.0, log2(256.0 * pixel / (2.0 * size))) + blur;
    vec2 lo = vec2(0.02), hi = vec2(0.98);
    // The shadow is cut off at the tile, so keep it inside.
    if (b == clamp(b, lo, hi)) {
      c *= 1.0 - 0.38 * textureLod(atlas, vec2((b.x + s.w) / ${ART.length}.0, b.y), lod + 2.5).a;
    }
    if (a == clamp(a, lo, hi)) {
      vec4 t = textureLod(atlas, vec2((a.x + s.w) / ${ART.length}.0, a.y), lod);
      c = c * (1.0 - t.a) + grade(t.rgb) * mix(1.0, 1.25, night);
    }
  }
  return c;
}
// One size of resting raindrops. Returns offset within the drop, and its strength.
vec3 beadsOf(vec2 p, float size, float amount) {
  vec2 id = floor(p / size);
  float h = hash(id + size * 991.0);
  if (h > amount) return vec3(0.0);
  float age = fract(time * 0.035 * (0.5 + h) + hash(id + 3.1));
  float r = size * mix(0.10, 0.27, hash(id + 7.7)) * smoothstep(0.0, 0.06, age);
  vec2 q = (p - (id + 0.3 + 0.4 * vec2(hash(id + 1.3), hash(id + 2.9))) * size) / max(r, 1e-5);
  return vec3(q, smoothstep(1.0, 0.75, length(q)) * smoothstep(1.0, 0.9, age));
}
void main() {
  vec2 p = vec2(uv.x * aspect, 1.0 - uv.y);
  float d = texture(fogMap, uv).r;
  vec2 slope = vec2(
    texture(fogMap, uv + vec2(texel.x, 0)).r - texture(fogMap, uv - vec2(texel.x, 0)).r,
    texture(fogMap, uv - vec2(0, texel.y)).r - texture(fogMap, uv + vec2(0, texel.y)).r);
  float fog = smoothstep(0.0, 0.85, d);

  // Water banked up along a wiped edge bends the reflection a little.
  vec3 clear = withStickers(grade(texture(video, toVideo(p + slope * 0.012)).rgb), p, 0.0);
  vec3 soft = fog > 0.0 ? withStickers(grade(texture(blurred, toVideo(p)).rgb), p, 3.0) : clear;

  // Fog scatters the room's own light, so it is dim in a dark room.
  float room = dot(textureLod(video, vec2(0.5), 12.0).rgb, vec3(0.2126, 0.7152, 0.0722));
  vec3 haze = mix(vec3(0.62, 0.68, 0.71), vec3(0.93, 0.95, 0.96), smoothstep(0.05, 0.6, room));
  float beads = noise(p * 420.0) * 0.6 + noise(p * 190.0) * 0.4 - 0.5;
  haze = mix(haze, vec3(0.80, 0.89, 0.97), frost);
  haze = mix(haze, haze * vec3(0.36, 0.45, 0.60), night);
  vec3 misted = mix(soft, haze, 0.46 + 0.08 * min(d, 1.4)) + beads * 0.055 * (1.0 - frost);
  if (frost > 0.0 && fog > 0.0) {
    float ice = texture(crystals, uv).r;
    misted += (ice - 0.40) * 0.28 * frost;
    // Thin frost breaks up into needles instead of fading evenly.
    fog = mix(fog, smoothstep(0.0, 0.55, d - (1.0 - ice) * 0.35), frost);
  }

  if (night > 0.0) {
    for (int i = 0; i < 2; i++) {
      vec3 b = beadsOf(p + float(i) * 7.31, i == 0 ? 0.075 : 0.032, i == 0 ? 0.32 : 0.45);
      if (b.z <= 0.0) continue;
      vec3 lens = grade(texture(video, toVideo(p - b.xy * 0.10)).rgb) * (0.75 + 0.35 * b.y);
      lens += smoothstep(0.38, 0.1, distance(b.xy, vec2(-0.32, -0.42))) * 0.4;
      clear = mix(clear, lens, b.z * night);
    }
  }
  vec3 c = mix(clear, misted, fog);
  c += clamp(slope.y, -1.0, 1.0) * 0.10 * (0.4 + room);

  for (int i = 0; i < dropCount; i++) {
    vec2 q = (p - drops[i].xy) / drops[i].z;
    q.y *= q.y < 0.0 ? 0.62 : 1.0;               // taller above: a teardrop
    float r = length(q);
    if (r > 1.0) continue;
    // A drop is a tiny lens: it shows the room upside down.
    vec3 lens = grade(texture(video, toVideo(drops[i].xy - q * 0.16)).rgb);
    lens *= 0.72 + 0.4 * smoothstep(-0.9, 0.9, q.y);
    lens += smoothstep(0.34, 0.1, distance(q, vec2(-0.32, -0.42))) * 0.65;
    c = mix(c, lens, smoothstep(1.0, 0.82, r));
  }
  color = vec4(c, 1.0);
}`;
