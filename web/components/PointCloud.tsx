"use client";

/**
 * The atlas. One buffer of provisions, drawn as light.
 *
 *   void     a slow sky, dim enough that it never competes with the data
 *   bodies   one soft glow at each country's centre, so an island reads as a body
 *   threads  local same-country links in the arms (lib/constellation.ts)
 *   halo     wide faint discs, a little stronger where the cloud is dense
 *   core     small discs in the legend colour
 *
 * Colours stay in sRGB from the legend hex to the screen. The renderer is told the
 * output is already display-referred, and the shader writes the swatch as it is.
 * Light stacks with a screen blend, so a dense heart approaches its own hue instead
 * of summing past white. Bloom then lifts only pixels that are already bright.
 * Switching colour mode eases a uniform; it uploads nothing.
 * Visibility is a per-vertex attribute. The intro eases every star in from a sphere
 * just outside the armillary, so the picture assembles without ever leaving its data.
 */
import { OrbitControls } from "@react-three/drei";
import { Bloom, EffectComposer, Noise, Vignette } from "@react-three/postprocessing";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { BlendFunction } from "postprocessing";
import { useEffect, useMemo, useRef, type Ref, type RefObject } from "react";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import * as THREE from "three";
import { buildRibbons } from "@/lib/constellation";
import type { PointsPayload } from "@/lib/points";
import { lcg } from "@/lib/random";
import { localDensity } from "@/lib/spatial";

export type ColorMode = "country" | "domain";

export type HoverInfo = {
  country: string;
  countryColor: string;
  domain: string;
  domainColor: string;
  confidence: number;
  /** Viewport pixels, relative to the page. */
  x: number;
  y: number;
};

type Atlas = {
  time: number;
  reveal: number;
  /** Country index, or domain index when colouring by domain. -1 when nothing is under the pointer. */
  hoverId: number;
  hoverAmt: number;
  focusOn: number;
  focus: THREE.Vector3;
  reduce: number;
};

const VERT = /* glsl */ `
  attribute vec3 aCountry;
  attribute vec3 aDomain;
  attribute float aCountryId;
  attribute float aDomainId;
  attribute float aVisible;
  attribute float aSize;
  attribute float aDensity;
  attribute float aSeed;
  attribute float aConfidence;
  attribute vec3 aBirth;
  varying vec3 vColor;
  varying float vFade;
  varying float vCore;
  uniform float uMode;
  uniform float uSize;
  uniform float uPixelRatio;
  uniform float uDensityWeight;
  uniform float uProfile;
  uniform float uTime;
  uniform float uReveal;
  uniform float uReduce;
  uniform float uHoverId;
  uniform float uHoverAmt;
  uniform vec3 uFocus;
  uniform float uFocusOn;
  void main() {
    vColor = mix(aCountry, aDomain, uMode);
    float delay = aSeed * 0.62;
    float rt = clamp((uReveal - delay) / 0.38, 0.0, 1.0);
    rt = rt * rt * (3.0 - 2.0 * rt);
    vec3 pos = mix(aBirth, position, rt);
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    float depth = -mv.z;

    float id = mix(aCountryId, aDomainId, uMode);
    float dim = 1.0;
    if (uHoverAmt > 0.001 && uHoverId >= 0.0) {
      float same = 1.0 - step(0.5, abs(id - uHoverId));
      dim = mix(1.0, mix(0.34, 1.0, same), uHoverAmt);
    }
    if (uFocusOn > 0.001) {
      float d = distance(pos, uFocus);
      float near = smoothstep(0.16, 0.0, d);
      dim = mix(dim, 1.12, near * uFocusOn);
    }

    float motion = 1.0 - uReduce;
    float tw = sin(uTime * (0.55 + aSeed * 1.7) + aSeed * 62.83);
    float flicker = 1.0 + motion * tw * mix(0.035, 0.11, aConfidence);

    // The densest pixels already hold many discs. The core spends less energy
    // there; the screen blend then settles on the hue instead of white.
    float pile = aDensity * aDensity;
    float energy = mix(1.0, 0.38, pile);
    vFade = aVisible * rt * dim * (1.0 - 0.22 * smoothstep(2.4, 8.5, depth))
      * mix(1.0, energy, uProfile)
      * mix(1.0, 0.42 + 0.58 * aDensity, uDensityWeight);
    vCore = uProfile;
    float px = uSize * aSize * flicker * uPixelRatio * (2.7 / max(depth, 0.35));
    gl_PointSize = (aVisible > 0.5 && rt > 0.002) ? min(px, 160.0 * uPixelRatio) : 0.0;
  }
`;

const FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vFade;
  varying float vCore;
  uniform float uAlpha;
  void main() {
    if (vFade <= 0.0) discard;
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(c, c);
    if (r2 > 1.0) discard;
    float r = sqrt(r2);
    float halo = exp(-r2 * 2.05) * (1.0 - r2);
    float body = exp(-r2 * 4.4);
    float core = exp(-r2 * 18.0);
    float shape = mix(halo, body * 0.82 + core * 0.22, vCore);
    float a = min(shape * uAlpha * vFade, 0.72);
    if (a < 0.002) discard;
    gl_FragColor = vec4(vColor * a, a);
  }
`;

const RIBBON_VERT = /* glsl */ `
  attribute vec3 aPos0;
  attribute vec3 aPos1;
  attribute float aAlong;
  attribute float aSide;
  attribute vec3 aColor;
  attribute float aSeed;
  attribute float aVisible;
  varying vec3 vColor;
  varying float vAlong;
  varying float vAcross;
  varying float vSeed;
  varying float vFade;
  uniform vec2 uResolution;
  uniform float uReveal;
  void main() {
    vec4 c0 = projectionMatrix * modelViewMatrix * vec4(aPos0, 1.0);
    vec4 c1 = projectionMatrix * modelViewMatrix * vec4(aPos1, 1.0);
    vec2 s0 = c0.xy / max(abs(c0.w), 1e-4);
    vec2 s1 = c1.xy / max(abs(c1.w), 1e-4);
    vec2 dir = s1 - s0;
    float len = length(dir);
    dir = len < 1e-5 ? vec2(1.0, 0.0) : dir / len;
    vec2 nrm = vec2(-dir.y, dir.x);
    vec4 clip = mix(c0, c1, aAlong);
    // A thread a little over a pixel wide, constant on screen.
    clip.xy += nrm * aSide * 1.9 * (2.0 / uResolution.y) * clip.w;
    gl_Position = clip;
    vColor = aColor;
    vAlong = aAlong;
    vAcross = aSide;
    vSeed = aSeed;
    vFade = aVisible * smoothstep(0.45, 0.92, uReveal);
  }
`;

const RIBBON_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vAlong;
  varying float vAcross;
  varying float vSeed;
  varying float vFade;
  uniform float uTime;
  uniform float uReduce;
  uniform float uAlpha;
  void main() {
    if (vFade <= 0.0) discard;
    float across = 1.0 - smoothstep(0.0, 1.0, abs(vAcross));
    float motion = 1.0 - uReduce;
    float travel = fract(vSeed + uTime * 0.042 * motion);
    float d = abs(vAlong - travel);
    float head = smoothstep(0.13, 0.0, d) * motion;
    float tail = smoothstep(0.4, 0.0, d) * 0.4 * motion;
    float a = across * across * (0.16 + tail + head * 1.15) * uAlpha * vFade;
    if (a < 0.003) discard;
    vec3 col = mix(vColor, vec3(1.0), head * 0.55);
    gl_FragColor = vec4(col * a, a);
  }
`;

const BODY_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute float aVisible;
  attribute float aSeed;
  attribute float aScale;
  varying vec3 vColor;
  varying float vFade;
  uniform float uPixelRatio;
  uniform float uTime;
  uniform float uReveal;
  uniform float uReduce;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float depth = -mv.z;
    float breathe = 1.0 + (1.0 - uReduce) * 0.05 * sin(uTime * 0.32 + aSeed * 6.28318);
    float px = 110.0 * aScale * breathe * uPixelRatio * (2.6 / max(depth, 0.45));
    gl_PointSize = aVisible > 0.5 ? min(px, 480.0) : 0.0;
    vColor = aColor;
    vFade = aVisible * smoothstep(0.15, 0.7, uReveal);
  }
`;

const BODY_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vFade;
  void main() {
    if (vFade <= 0.0) discard;
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(c, c);
    if (r2 > 1.0) discard;
    float a = exp(-r2 * 1.7) * 0.07 * vFade;
    gl_FragColor = vec4(vColor * a, a);
  }
`;

const VOID_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const VOID_FRAG = /* glsl */ `
  varying vec3 vDir;
  uniform float uTime;
  float hash(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1.0, 0.0, 0.0)), f.x),
          mix(hash(i + vec3(0.0, 1.0, 0.0)), hash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
      mix(mix(hash(i + vec3(0.0, 0.0, 1.0)), hash(i + vec3(1.0, 0.0, 1.0)), f.x),
          mix(hash(i + vec3(0.0, 1.0, 1.0)), hash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
      f.z);
  }
  void main() {
    vec3 d = normalize(vDir);
    float t = uTime * 0.012;
    float n = noise(d * 1.7 + vec3(t, 0.0, -t));
    float n2 = noise(d * 3.1 + vec3(0.0, t, t * 0.4));
    float lift = pow(max(dot(d, normalize(vec3(0.2, 0.45, 0.85))), 0.0), 1.6);
    float warm = pow(max(dot(d, normalize(vec3(-0.55, -0.75, 0.15))), 0.0), 2.2);
    vec3 col = vec3(0.012, 0.014, 0.022);
    col += vec3(0.045, 0.06, 0.12) * n * lift;
    col += vec3(0.08, 0.035, 0.015) * n2 * warm * 0.55;
    // A star is a disc inside its cell, not the cell itself. Filling the cell
    // draws a grid of squares.
    vec3 g = d * 520.0;
    vec3 cell = floor(g);
    vec3 f = fract(g) - 0.5;
    float h = hash(cell);
    vec3 jitter = vec3(hash(cell + 1.7), hash(cell + 2.9), hash(cell + 4.1)) - 0.5;
    float sd = length(f - jitter * 0.65);
    float star = smoothstep(0.042, 0.0, sd) * step(0.974, h);
    float bright = step(0.996, h);
    float tw = 0.65 + 0.35 * sin(uTime * (0.5 + hash(cell + 8.0) * 2.2) + h * 40.0);
    col += star * tw * mix(vec3(0.55, 0.62, 0.8), vec3(0.95, 0.93, 0.86), bright) * mix(0.28, 0.85, bright);
    gl_FragColor = vec4(col, 1.0);
  }
`;

/** Screen-like stack: each disc adds light, then further discs of the same hue
 *  approach that hue instead of running past it into white. The shader writes
 *  premultiplied rgb. */
function asLight(material: THREE.ShaderMaterial): THREE.ShaderMaterial {
  material.transparent = true;
  material.premultipliedAlpha = false;
  material.depthWrite = false;
  material.depthTest = false;
  material.toneMapped = false;
  material.blending = THREE.CustomBlending;
  material.blendEquation = THREE.AddEquation;
  material.blendSrc = THREE.OneFactor;
  material.blendDst = THREE.OneMinusSrcColorFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneFactor;
  return material;
}

/** "#rrggbb" as sRGB components in [0, 1]. The renderer does not re-encode these. */
function srgb(hex: string): [number, number, number] {
  const v = Number.parseInt(hex.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

const NEUTRAL = srgb("#7a8294");

function birthAt(i: number, n: number, rand: () => number): [number, number, number] {
  const y = 1 - (i / Math.max(1, n - 1)) * 2;
  const ring = Math.sqrt(Math.max(0, 1 - y * y));
  const theta = Math.PI * (3 - Math.sqrt(5)) * i;
  const radius = 1.42 + rand() * 0.72;
  return [Math.cos(theta) * ring * radius, y * radius, Math.sin(theta) * ring * radius];
}

type Prepared = {
  geometry: THREE.BufferGeometry;
  ribbons: THREE.BufferGeometry;
  ribbonEnds: Uint32Array;
  ribbonLinks: number;
  bodies: THREE.BufferGeometry;
  islands: Island[];
};

export type Island = {
  index: number;
  name: string;
  color: string;
  centroid: THREE.Vector3;
  /** Far enough from the other masses, or the larger of a close pair that is. */
  named: boolean;
};

function prepare(data: PointsPayload): Prepared {
  const n = data.sample;
  const positions = Float32Array.from(data.xyz);
  const density = localDensity(positions, n);
  const rand = lcg(1234567);
  const countryPalette = data.countries.map((c) => srgb(c.color));
  const domainPalette = data.domains.map((d) => srgb(d.color));

  const byCountry = new Float32Array(n * 3);
  const byDomain = new Float32Array(n * 3);
  const sizes = new Float32Array(n);
  const seeds = new Float32Array(n);
  const confidence = new Float32Array(n);
  const countryId = new Float32Array(n);
  const domainId = new Float32Array(n);
  const birth = new Float32Array(n * 3);
  const sum = new Float64Array(data.countries.length * 3);
  const count = new Uint32Array(data.countries.length);

  for (let i = 0; i < n; i++) {
    const ci = data.country[i];
    byCountry.set(countryPalette[ci], i * 3);
    const hue = domainPalette[data.domain[i]];
    const t = 0.3 + 0.7 * data.confidence[i];
    for (let c = 0; c < 3; c++) byDomain[i * 3 + c] = NEUTRAL[c] + (hue[c] - NEUTRAL[c]) * t;
    sizes[i] = 0.78 + rand() * 0.44;
    seeds[i] = rand();
    confidence[i] = data.confidence[i];
    countryId[i] = ci;
    domainId[i] = data.domain[i];
    const b = birthAt(i, n, rand);
    birth[i * 3] = b[0];
    birth[i * 3 + 1] = b[1];
    birth[i * 3 + 2] = b[2];
    sum[ci * 3] += positions[i * 3];
    sum[ci * 3 + 1] += positions[i * 3 + 1];
    sum[ci * 3 + 2] += positions[i * 3 + 2];
    count[ci]++;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aCountry", new THREE.BufferAttribute(byCountry, 3));
  geometry.setAttribute("aDomain", new THREE.BufferAttribute(byDomain, 3));
  geometry.setAttribute("aCountryId", new THREE.BufferAttribute(countryId, 1));
  geometry.setAttribute("aDomainId", new THREE.BufferAttribute(domainId, 1));
  geometry.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute("aDensity", new THREE.BufferAttribute(density, 1));
  geometry.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
  geometry.setAttribute("aConfidence", new THREE.BufferAttribute(confidence, 1));
  geometry.setAttribute("aBirth", new THREE.BufferAttribute(birth, 3));
  geometry.setAttribute("aVisible", new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
  geometry.computeBoundingSphere();

  const ribbonsRaw = buildRibbons(positions, data.country, byCountry, density, n);
  const ribbons = new THREE.BufferGeometry();
  ribbons.setAttribute("aPos0", new THREE.BufferAttribute(ribbonsRaw.pos0, 3));
  ribbons.setAttribute("aPos1", new THREE.BufferAttribute(ribbonsRaw.pos1, 3));
  ribbons.setAttribute("aAlong", new THREE.BufferAttribute(ribbonsRaw.along, 1));
  ribbons.setAttribute("aSide", new THREE.BufferAttribute(ribbonsRaw.side, 1));
  ribbons.setAttribute("aColor", new THREE.BufferAttribute(ribbonsRaw.color, 3));
  ribbons.setAttribute("aSeed", new THREE.BufferAttribute(ribbonsRaw.seed, 1));
  ribbons.setAttribute("aVisible", new THREE.BufferAttribute(new Float32Array(ribbonsRaw.links * 6).fill(1), 1));
  // The ribbon shader places vertices from aPos0/aPos1. A dummy position keeps bounds sane.
  ribbons.setAttribute("position", new THREE.BufferAttribute(ribbonsRaw.pos0, 3));
  ribbons.computeBoundingSphere();

  const centroids: THREE.Vector3[] = [];
  for (let i = 0; i < data.countries.length; i++) {
    const k = Math.max(1, count[i]);
    centroids.push(new THREE.Vector3(sum[i * 3] / k, sum[i * 3 + 1] / k, sum[i * 3 + 2] / k));
  }
  const TWIN = 0.16;
  const FAR = 0.22;
  const islands: Island[] = data.countries.map((c, i) => {
    let nearest = Infinity;
    let twin = -1;
    let outsider = Infinity;
    for (let j = 0; j < centroids.length; j++) {
      if (j === i) continue;
      const d = centroids[i].distanceTo(centroids[j]);
      if (d < nearest) nearest = d;
      if (d < TWIN && (twin < 0 || count[j] > count[twin])) twin = j;
      if (d >= TWIN && d < outsider) outsider = d;
    }
    const dominant = twin < 0 || count[i] >= count[twin];
    const named = dominant && (nearest >= FAR || outsider >= FAR);
    return { index: i, name: c.name, color: c.color, centroid: centroids[i], named };
  });

  const maxCount = Math.max(1, ...count);
  const bPos = new Float32Array(data.countries.length * 3);
  const bCol = new Float32Array(data.countries.length * 3);
  const bSeed = new Float32Array(data.countries.length);
  const bScale = new Float32Array(data.countries.length);
  const bVis = new Float32Array(data.countries.length).fill(1);
  for (let i = 0; i < data.countries.length; i++) {
    bPos.set([centroids[i].x, centroids[i].y, centroids[i].z], i * 3);
    bCol.set(countryPalette[i] ?? NEUTRAL, i * 3);
    bSeed[i] = i * 0.37;
    // A glow on every country would stack six of them in the shared centre and blow it out.
    // Only an island that stands apart gets a body.
    bScale[i] = islands[i].named ? 0.55 + 0.45 * Math.sqrt(count[i] / maxCount) : 0;
  }
  const bodies = new THREE.BufferGeometry();
  bodies.setAttribute("position", new THREE.BufferAttribute(bPos, 3));
  bodies.setAttribute("aColor", new THREE.BufferAttribute(bCol, 3));
  bodies.setAttribute("aSeed", new THREE.BufferAttribute(bSeed, 1));
  bodies.setAttribute("aScale", new THREE.BufferAttribute(bScale, 1));
  bodies.setAttribute("aVisible", new THREE.BufferAttribute(bVis, 1));
  bodies.computeBoundingSphere();

  return { geometry, ribbons, ribbonEnds: ribbonsRaw.ends, ribbonLinks: ribbonsRaw.links, bodies, islands };
}

function focusOf(data: PointsPayload, visible: Uint8Array): { center: THREE.Vector3; radius: number } {
  let x = 0, y = 0, z = 0, n = 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < data.sample; i++) {
    if (!visible[i]) continue;
    const X = data.xyz[i * 3], Y = data.xyz[i * 3 + 1], Z = data.xyz[i * 3 + 2];
    x += X; y += Y; z += Z; n++;
    if (X < minX) minX = X;
    if (X > maxX) maxX = X;
    if (Y < minY) minY = Y;
    if (Y > maxY) maxY = Y;
    if (Z < minZ) minZ = Z;
    if (Z > maxZ) maxZ = Z;
  }
  if (!n) return { center: new THREE.Vector3(0, -0.12, 0), radius: 3.5 };
  const cx = x / n, cy = y / n, cz = z / n;
  const dist = new Float64Array(n);
  let k = 0;
  for (let i = 0; i < data.sample; i++) {
    if (!visible[i]) continue;
    const dx = data.xyz[i * 3] - cx, dy = data.xyz[i * 3 + 1] - cy, dz = data.xyz[i * 3 + 2] - cz;
    dist[k++] = Math.hypot(dx, dy, dz);
  }
  dist.sort();
  const reach = dist[Math.min(n - 1, Math.floor(0.93 * (n - 1)))];
  const aabb = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5;
  // A few provisions sit far from their island. Framing that box would leave
  // the island small, so a gap between the body and the box means we frame the body.
  // The wide shot has no such gap, and stays near 2.1 so the three named islands share it.
  const stray = reach * 2.8 < aabb;
  const radius = stray
    ? Math.min(2.55, Math.max(0.42, reach * 2.8 + 0.12))
    : Math.min(2.55, Math.max(0.42, aabb * 1.38 + 0.2));
  return { center: new THREE.Vector3(cx, cy, cz), radius };
}

function useAtlas(reduce: boolean) {
  const atlas = useRef<Atlas>({
    time: 0,
    reveal: reduce ? 1 : 0,
    hoverId: -1,
    hoverAmt: 0,
    focusOn: 0,
    focus: new THREE.Vector3(),
    reduce: reduce ? 1 : 0,
  });
  useFrame((_, dt) => {
    const a = atlas.current;
    const step = Math.min(dt, 0.05);
    a.time += step;
    if (reduce) a.reveal = 1;
    else a.reveal = Math.min(1, a.time / 4.6);
    const want = a.hoverId >= 0 ? 1 : 0;
    const k = 1 - Math.exp(-step * 7);
    a.hoverAmt += (want - a.hoverAmt) * k;
    a.focusOn += (want - a.focusOn) * k;
  });
  return atlas;
}

function easedReveal(reveal: number): number {
  return reveal < 1 ? reveal * reveal * (3 - 2 * reveal) : 1;
}

function applyHover(material: THREE.ShaderMaterial, atlas: Atlas, mode: ColorMode, dpr: number, dt: number) {
  const u = material.uniforms;
  u.uTime.value = atlas.time;
  u.uReveal.value = easedReveal(atlas.reveal);
  u.uReduce.value = atlas.reduce;
  u.uHoverId.value = atlas.hoverId;
  u.uHoverAmt.value = atlas.hoverAmt;
  u.uFocus.value.copy(atlas.focus);
  u.uFocusOn.value = atlas.focusOn;
  u.uPixelRatio.value = dpr;
  const target = mode === "domain" ? 1 : 0;
  u.uMode.value += (target - u.uMode.value) * (1 - Math.exp(-dt * 8));
}

function Layer({
  geometry,
  atlas,
  mode,
  size,
  alpha,
  densityWeight,
  profile,
  pointsRef,
}: {
  geometry: THREE.BufferGeometry;
  atlas: RefObject<Atlas | null>;
  mode: ColorMode;
  size: number;
  alpha: number;
  densityWeight: number;
  profile: number;
  pointsRef?: Ref<THREE.Points>;
}) {
  const dpr = useThree((s) => s.viewport.dpr);
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: {
          uMode: { value: mode === "domain" ? 1 : 0 },
          uSize: { value: size },
          uAlpha: { value: alpha },
          uDensityWeight: { value: densityWeight },
          uPixelRatio: { value: dpr },
          uProfile: { value: profile },
          uTime: { value: 0 },
          uReveal: { value: 0 },
          uReduce: { value: 0 },
          uHoverId: { value: -1 },
          uHoverAmt: { value: 0 },
          uFocus: { value: new THREE.Vector3() },
          uFocusOn: { value: 0 },
        },
      }),
    // Uniforms are written every frame; the material itself is created once.
    [],
  );
  asLight(material);
  useEffect(() => () => material.dispose(), [material]);
  useFrame((_, dt) => {
    const a = atlas.current;
    if (!a) return;
    applyHover(material, a, mode, dpr, Math.min(dt, 0.05));
    material.uniforms.uSize.value = size;
    material.uniforms.uAlpha.value = alpha;
    material.uniforms.uDensityWeight.value = densityWeight;
    material.uniforms.uProfile.value = profile;
  });
  return <points ref={pointsRef} geometry={geometry} material={material} frustumCulled={false} />;
}

function Threads({
  geometry,
  ends,
  links,
  visible,
  atlas,
}: {
  geometry: THREE.BufferGeometry;
  ends: Uint32Array;
  links: number;
  visible: Uint8Array;
  atlas: RefObject<Atlas | null>;
}) {
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: RIBBON_VERT,
        fragmentShader: RIBBON_FRAG,
        uniforms: {
          uResolution: { value: new THREE.Vector2(1, 1) },
          uReveal: { value: 0 },
          uTime: { value: 0 },
          uReduce: { value: 0 },
          uAlpha: { value: 0.85 },
        },
        side: THREE.DoubleSide,
      }),
    [],
  );
  asLight(material);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => {
    const attr = geometry.getAttribute("aVisible") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let s = 0; s < links; s++) {
      const on = visible[ends[s * 2]] && visible[ends[s * 2 + 1]] ? 1 : 0;
      const o = s * 6;
      arr[o] = arr[o + 1] = arr[o + 2] = arr[o + 3] = arr[o + 4] = arr[o + 5] = on;
    }
    attr.needsUpdate = true;
  }, [geometry, ends, links, visible]);
  useFrame(() => {
    const a = atlas.current;
    if (!a) return;
    const u = material.uniforms;
    u.uResolution.value.set(size.width * dpr, size.height * dpr);
    u.uTime.value = a.time;
    u.uReduce.value = a.reduce;
    u.uReveal.value = easedReveal(a.reveal);
  });
  if (links === 0) return null;
  return <mesh geometry={geometry} material={material} frustumCulled={false} />;
}

function Bodies({
  geometry,
  data,
  visible,
  atlas,
}: {
  geometry: THREE.BufferGeometry;
  data: PointsPayload;
  visible: Uint8Array;
  atlas: RefObject<Atlas | null>;
}) {
  const dpr = useThree((s) => s.viewport.dpr);
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: BODY_VERT,
        fragmentShader: BODY_FRAG,
        uniforms: {
          uPixelRatio: { value: dpr },
          uTime: { value: 0 },
          uReveal: { value: 0 },
          uReduce: { value: 0 },
        },
      }),
    [],
  );
  asLight(material);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => {
    const on = new Uint8Array(data.countries.length);
    for (let i = 0; i < data.sample; i++) if (visible[i]) on[data.country[i]] = 1;
    const attr = geometry.getAttribute("aVisible") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let i = 0; i < on.length; i++) arr[i] = on[i];
    attr.needsUpdate = true;
  }, [geometry, data, visible]);
  useFrame(() => {
    const a = atlas.current;
    if (!a) return;
    material.uniforms.uTime.value = a.time;
    material.uniforms.uReveal.value = a.reveal < 1 ? a.reveal * a.reveal * (3 - 2 * a.reveal) : 1;
    material.uniforms.uReduce.value = a.reduce;
    material.uniforms.uPixelRatio.value = dpr;
  });
  return <points geometry={geometry} material={material} frustumCulled={false} />;
}

function Void({ atlas }: { atlas: RefObject<Atlas | null> }) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: VOID_VERT,
        fragmentShader: VOID_FRAG,
        uniforms: { uTime: { value: 0 } },
        side: THREE.BackSide,
        depthWrite: false,
        toneMapped: false,
      }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);
  useFrame(() => {
    const a = atlas.current;
    if (a) material.uniforms.uTime.value = a.time;
  });
  return (
    <mesh material={material} frustumCulled={false} renderOrder={-10}>
      <sphereGeometry args={[48, 32, 20]} />
    </mesh>
  );
}

/** Three rings at the radius the coordinates were normalised to. A quiet scale bar. */
function Armillary() {
  const group = useMemo(() => {
    const g = new THREE.Group();
    const material = new THREE.LineBasicMaterial({
      color: new THREE.Color("#c5d0e6"),
      transparent: true,
      opacity: 0.045,
      depthWrite: false,
      toneMapped: false,
    });
    const N = 192;
    const positions = new Float32Array(N * 3);
    const radius = 1.05;
    // Equator in the XZ plane. The other two rings are this one turned on its side.
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      positions[i * 3] = Math.cos(a) * radius;
      positions[i * 3 + 2] = Math.sin(a) * radius;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    for (const rot of [
      [0, 0, 0],
      [Math.PI / 2, 0, 0],
      [0, 0, Math.PI / 2],
    ] as const) {
      const line = new THREE.LineLoop(geo, material);
      line.rotation.set(rot[0], rot[1], rot[2]);
      line.frustumCulled = false;
      g.add(line);
    }
    g.userData.geo = geo;
    g.userData.material = material;
    return g;
  }, []);
  useEffect(
    () => () => {
      (group.userData.geo as THREE.BufferGeometry).dispose();
      (group.userData.material as THREE.Material).dispose();
    },
    [group],
  );
  return <primitive object={group} />;
}

function prettyName(name: string): string {
  return name.replace(/-/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/** Names live in the DOM so the type stays sharp and the post-process can't bloom them away. */
function SkyNames({
  islands,
  visibleCountries,
  mode,
  atlas,
  skyRef,
}: {
  islands: Island[];
  visibleCountries: Uint8Array;
  mode: ColorMode;
  atlas: RefObject<Atlas | null>;
  skyRef: RefObject<HTMLDivElement | null>;
}) {
  const { camera, size } = useThree();
  const tmp = useMemo(() => new THREE.Vector3(), []);
  const outward = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => {
    const root = skyRef.current;
    if (!root) return;
    root.replaceChildren();
    for (const isle of islands) {
      const el = document.createElement("div");
      el.className = "sky-label";
      el.textContent = prettyName(isle.name);
      el.style.setProperty("--c", isle.color);
      root.appendChild(el);
    }
    return () => root.replaceChildren();
  }, [islands, skyRef]);
  useFrame((_, dt) => {
    const root = skyRef.current;
    const a = atlas.current;
    if (!root || !a) return;
    const reveal = easedReveal(a.reveal);
    const hovered = mode === "country" ? a.hoverId : -1;
    const k = 1 - Math.exp(-Math.min(dt, 0.05) * 5);
    islands.forEach((isle, i) => {
      const el = root.children[i] as HTMLElement | undefined;
      if (!el) return;
      outward.copy(isle.centroid);
      if (outward.lengthSq() < 1e-4) outward.set(0, 1, 0);
      else outward.normalize();
      tmp.copy(isle.centroid).addScaledVector(outward, 0.16);
      tmp.project(camera);
      const shown = visibleCountries[isle.index] === 1 && tmp.z < 1;
      const x = (tmp.x * 0.5 + 0.5) * size.width;
      const y = (-tmp.y * 0.5 + 0.5) * size.height;
      const dist = camera.position.distanceTo(isle.centroid);
      // Stay readable from the wide shot through a country close-up, and step
      // aside only when the camera is inside the cluster itself.
      const near =
        THREE.MathUtils.smoothstep(dist, 0.2, 0.46) *
        (1 - THREE.MathUtils.smoothstep(dist, 7.5, 11));
      let target = 0;
      if (shown && reveal > 0.7 && near > 0.02) {
        if (hovered === isle.index) target = 1;
        else if (hovered >= 0) target = isle.named ? 0.22 : 0;
        else if (isle.named) target = 0.9;
      }
      // Keep a name out from under the control panel.
      if (x < 360) target *= THREE.MathUtils.smoothstep(x, 40, 340);
      const prev = Number(el.dataset.o ?? "0");
      const opacity = prev + (target * near * Math.min(1, (reveal - 0.7) / 0.25) - prev) * k;
      el.dataset.o = String(opacity);
      el.style.opacity = opacity < 0.02 ? "0" : opacity.toFixed(3);
      el.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -130%)`;
    });
  });
  return null;
}

const HOME = new THREE.Vector3(0, -0.08, 0);
const spherical = new THREE.Spherical();
const offset = new THREE.Vector3();

function placeCamera(camera: THREE.Camera, target: THREE.Vector3, radius: number, theta: number, phi: number) {
  spherical.radius = radius;
  spherical.theta = theta;
  spherical.phi = Math.max(0.32, Math.min(Math.PI - 0.32, phi));
  spherical.makeSafe();
  camera.position.setFromSpherical(spherical).add(target);
  camera.lookAt(target);
}

function Rig({
  focus,
  reduce,
}: {
  focus: { center: THREE.Vector3; radius: number };
  reduce: boolean;
}) {
  const ref = useRef<OrbitControlsImpl>(null);
  const { camera, gl } = useThree();
  const idle = useRef(0);
  const intro = useRef(reduce ? 1 : 0);
  const fly = useRef(0);
  const dragging = useRef(false);
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const keyRef = useRef("");
  // Captured on the first resting frame so the drift continues from wherever the user let go.
  const driftPhi = useRef(1.15);

  useEffect(() => {
    const controls = ref.current;
    if (controls) controls.target.copy(reduce ? focusRef.current.center : HOME);
    if (reduce) {
      placeCamera(camera, focusRef.current.center, focusRef.current.radius, 0.35, 1.15);
    }
    const el = gl.domElement;
    const stop = () => {
      idle.current = 0;
      intro.current = 1;
      fly.current = 0;
    };
    el.addEventListener("wheel", stop, { passive: true });
    return () => el.removeEventListener("wheel", stop);
  }, [camera, gl, reduce]);

  // Before OrbitControls' own update, so a new focus carries the camera with it.
  // A pan the viewer made themselves is left alone; only the intro and a filter change pull.
  useFrame((_, dt) => {
    const c = ref.current;
    if (!c || dragging.current) return;
    const f = focusRef.current;
    const key = `${f.center.x.toFixed(3)}:${f.center.y.toFixed(3)}:${f.radius.toFixed(2)}`;
    if (keyRef.current && keyRef.current !== key) fly.current = 1;
    keyRef.current = key;
    if (intro.current >= 1 && fly.current <= 0) return;
    const step = Math.min(dt, 0.05);
    const gain = intro.current < 1 ? 0.7 : 4.4;
    c.target.lerp(f.center, 1 - Math.exp(-step * gain));
  }, -2);

  // After OrbitControls' update. Writing the position here sticks, because the next
  // frame rebuilds its spherical from wherever the camera already is, and there is
  // no leftover rotate delta to apply twice.
  useFrame((_, dt) => {
    const c = ref.current;
    if (!c || dragging.current) return;
    const step = Math.min(dt, 0.05);
    idle.current += step;
    const f = focusRef.current;

    offset.copy(camera.position).sub(c.target);
    spherical.setFromVector3(offset);
    if (spherical.radius < 0.05) return;

    if (!reduce && intro.current < 1) {
      intro.current = Math.min(1, intro.current + step / 5.1);
      const k = intro.current * intro.current * (3 - 2 * intro.current);
      const desired = THREE.MathUtils.lerp(6.2, f.radius, k);
      const radius = THREE.MathUtils.damp(spherical.radius, desired, 1.5, step);
      placeCamera(camera, c.target, radius, spherical.theta + step * 0.085, spherical.phi);
      driftPhi.current = spherical.phi;
      return;
    }
    if (fly.current > 0 && idle.current > 0.35) {
      const radius = THREE.MathUtils.damp(spherical.radius, f.radius, 3.2, step);
      placeCamera(camera, c.target, radius, spherical.theta, spherical.phi);
      // The dolly settles before the target does. Ending the fly on radius alone
      // leaves the island sitting low in the frame.
      if (Math.abs(radius - f.radius) < 0.02 && c.target.distanceTo(f.center) < 0.015) fly.current = 0;
      return;
    }
    if (!reduce && idle.current > 2.6) {
      const phi = driftPhi.current + Math.sin(idle.current * 0.17) * 0.1;
      placeCamera(camera, c.target, spherical.radius, spherical.theta + step * 0.048, phi);
    }
  }, 1);

  return (
    <OrbitControls
      ref={ref}
      makeDefault
      enableDamping
      dampingFactor={0.085}
      rotateSpeed={0.72}
      zoomSpeed={0.6}
      minDistance={0.35}
      maxDistance={16}
      minPolarAngle={0.28}
      maxPolarAngle={Math.PI - 0.28}
      enablePan
      onStart={() => {
        dragging.current = true;
        idle.current = 0;
        intro.current = 1;
        fly.current = 0;
      }}
      onEnd={() => {
        dragging.current = false;
        idle.current = 0;
        offset.copy(camera.position).sub(ref.current?.target ?? HOME);
        spherical.setFromVector3(offset);
        driftPhi.current = spherical.phi;
      }}
    />
  );
}

function Picker({
  points,
  data,
  visible,
  mode,
  atlas,
  onHover,
}: {
  points: RefObject<THREE.Points | null>;
  data: PointsPayload;
  visible: Uint8Array;
  mode: ColorMode;
  atlas: RefObject<Atlas | null>;
  onHover?: (hit: HoverInfo | null) => void;
}) {
  const { camera, gl } = useThree();
  const raycaster = useMemo(() => {
    const r = new THREE.Raycaster();
    r.params.Points.threshold = 0.03;
    return r;
  }, []);
  const onHoverRef = useRef(onHover);
  onHoverRef.current = onHover;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  useEffect(() => {
    const el = gl.domElement;
    let frame = 0;
    let px = 0;
    let py = 0;
    const clear = () => {
      const a = atlas.current;
      if (!a) return;
      a.hoverId = -1;
      onHoverRef.current?.(null);
      el.style.cursor = "grab";
    };
    const pick = () => {
      frame = 0;
      const a = atlas.current;
      const mesh = points.current;
      if (!a || !mesh || a.reveal < 0.97) {
        clear();
        return;
      }
      const rect = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(((px - rect.left) / rect.width) * 2 - 1, -((py - rect.top) / rect.height) * 2 + 1);
      const dist = camera.position.length();
      raycaster.params.Points.threshold = Math.min(0.085, Math.max(0.014, dist * 0.012));
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObject(mesh);
      const mask = visibleRef.current;
      let index = -1;
      let point: THREE.Vector3 | null = null;
      for (const hit of hits) {
        const i = hit.index ?? -1;
        if (i >= 0 && mask[i]) {
          index = i;
          point = hit.point;
          break;
        }
      }
      if (index < 0 || !point) {
        clear();
        return;
      }
      const countryI = data.country[index];
      const domainI = data.domain[index];
      a.hoverId = modeRef.current === "domain" ? domainI : countryI;
      a.focus.copy(point);
      el.style.cursor = "crosshair";
      const country = data.countries[countryI];
      const domain = data.domains[domainI];
      onHoverRef.current?.({
        country: country?.name ?? "",
        countryColor: country?.color ?? "#ccc",
        domain: domain?.label ?? "",
        domainColor: domain?.color ?? "#ccc",
        confidence: data.confidence[index],
        x: px,
        y: py,
      });
    };
    const onMove = (e: PointerEvent) => {
      px = e.clientX;
      py = e.clientY;
      if (!frame) frame = requestAnimationFrame(pick);
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", clear);
    el.style.cursor = "grab";
    return () => {
      if (frame) cancelAnimationFrame(frame);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", clear);
    };
  }, [atlas, camera, data, gl, points, raycaster]);
  return null;
}

function Scene({
  data,
  visible,
  mode,
  onHover,
  skyRef,
}: {
  data: PointsPayload;
  visible: Uint8Array;
  mode: ColorMode;
  onHover?: (hit: HoverInfo | null) => void;
  skyRef: RefObject<HTMLDivElement | null>;
}) {
  const reduce = useMemo(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );
  const atlas = useAtlas(reduce);
  const prepared = useMemo(() => prepare(data), [data]);
  const focus = useMemo(() => focusOf(data, visible), [data, visible]);
  const core = useRef<THREE.Points>(null);

  useEffect(() => () => {
    prepared.geometry.dispose();
    prepared.ribbons.dispose();
    prepared.bodies.dispose();
  }, [prepared]);

  useEffect(() => {
    const attr = prepared.geometry.getAttribute("aVisible") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let i = 0; i < visible.length; i++) arr[i] = visible[i];
    attr.needsUpdate = true;
  }, [prepared, visible]);

  const visibleCountries = useMemo(() => {
    const on = new Uint8Array(data.countries.length);
    for (let i = 0; i < data.sample; i++) if (visible[i]) on[data.country[i]] = 1;
    return on;
  }, [data, visible]);

  return (
    <>
      <Void atlas={atlas} />
      <Armillary />
      <Bodies geometry={prepared.bodies} data={data} visible={visible} atlas={atlas} />
      <Threads
        geometry={prepared.ribbons}
        ends={prepared.ribbonEnds}
        links={prepared.ribbonLinks}
        visible={visible}
        atlas={atlas}
      />
      <Layer geometry={prepared.geometry} atlas={atlas} mode={mode} size={18} alpha={0.011} densityWeight={0.45} profile={0} />
      <Layer
        geometry={prepared.geometry}
        atlas={atlas}
        mode={mode}
        size={6.2}
        alpha={0.5}
        densityWeight={0}
        profile={1}
        pointsRef={core}
      />
      <SkyNames
        islands={prepared.islands}
        visibleCountries={visibleCountries}
        mode={mode}
        atlas={atlas}
        skyRef={skyRef}
      />
      <Picker points={core} data={data} visible={visible} mode={mode} atlas={atlas} onHover={onHover} />
      <Rig focus={focus} reduce={reduce} />
      <EffectComposer multisampling={0} enableNormalPass={false} frameBufferType={THREE.HalfFloatType}>
        <Bloom intensity={0.24} luminanceThreshold={0.5} luminanceSmoothing={0.22} mipmapBlur radius={0.46} />
        <Vignette offset={0.16} darkness={0.82} />
        <Noise opacity={0.014} blendFunction={BlendFunction.SOFT_LIGHT} />
      </EffectComposer>
    </>
  );
}

export default function PointCloud({
  data,
  visible,
  mode,
  onHover,
  skyRef,
}: {
  data: PointsPayload;
  visible: Uint8Array;
  mode: ColorMode;
  onHover?: (hit: HoverInfo | null) => void;
  skyRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <Canvas
      dpr={[1, 1.75]}
      gl={{
        antialias: false,
        alpha: false,
        powerPreference: "high-performance",
        stencil: false,
        depth: false,
      }}
      camera={{ position: [0.45, 1.55, 7.35], fov: 38, near: 0.01, far: 120 }}
      onCreated={({ gl }) => {
        gl.setClearColor(0x07090f, 1);
        gl.outputColorSpace = THREE.LinearSRGBColorSpace;
        gl.toneMapping = THREE.NoToneMapping;
      }}
    >
      <Scene data={data} visible={visible} mode={mode} onHover={onHover} skyRef={skyRef} />
    </Canvas>
  );
}
