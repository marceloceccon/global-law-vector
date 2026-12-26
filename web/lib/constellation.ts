/**
 * Threads between nearby provisions of the same country.
 *
 * Only the quieter parts of the cloud are linked. Dense cores stay pure light; the edges
 * and the arms pick up a thread to their nearest same-country neighbour, which is what
 * makes an island read as a body instead of a spray of dots. Links never cross a country
 * boundary and never reach farther than a few mean spacings, so a thread is a local
 * similarity, the same claim the layout itself makes.
 */
import { lcg } from "./random";

const MAX_CELLS = 96;
const MAX_LINKS = 4200;

export type Ribbons = {
  /** Six vertices per link, as a triangle list facing the camera in the shader. */
  pos0: Float32Array;
  pos1: Float32Array;
  along: Float32Array;
  side: Float32Array;
  color: Float32Array;
  seed: Float32Array;
  /** The two point indices of each link, so a visibility change can drop the thread. */
  ends: Uint32Array;
  links: number;
};

const CORNERS: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, -1],
  [1, 1],
  [0, -1],
  [1, 1],
  [0, 1],
];

export function buildRibbons(
  xyz: ArrayLike<number>,
  country: ArrayLike<number>,
  rgb: ArrayLike<number>,
  density: Float32Array,
  n: number,
): Ribbons {
  const empty = (): Ribbons => ({
    pos0: new Float32Array(0),
    pos1: new Float32Array(0),
    along: new Float32Array(0),
    side: new Float32Array(0),
    color: new Float32Array(0),
    seed: new Float32Array(0),
    ends: new Uint32Array(0),
    links: 0,
  });
  if (n < 2) return empty();

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = xyz[i * 3], y = xyz[i * 3 + 1], z = xyz[i * 3 + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const spanX = maxX - minX, spanY = maxY - minY, spanZ = maxZ - minZ;
  const span = Math.max(spanX, spanY, spanZ, 1e-6);
  const volume = Math.max(spanX * spanY * spanZ, (span / MAX_CELLS) ** 3);
  const radius = Math.max(Math.cbrt(volume / n) * 2.15, span / MAX_CELLS);
  const r2 = radius * radius;

  const gx = Math.min(MAX_CELLS, Math.floor(spanX / radius) + 1);
  const gy = Math.min(MAX_CELLS, Math.floor(spanY / radius) + 1);
  const gz = Math.min(MAX_CELLS, Math.floor(spanZ / radius) + 1);
  const cell = (v: number, min: number, g: number) => Math.min(g - 1, Math.max(0, Math.floor((v - min) / radius)));
  const cellId = (x: number, y: number, z: number) =>
    cell(x, minX, gx) + gx * (cell(y, minY, gy) + gy * cell(z, minZ, gz));

  const start = new Int32Array(gx * gy * gz + 1);
  const cellOf = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const c = cellId(xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]);
    cellOf[i] = c;
    start[c + 1]++;
  }
  for (let c = 0; c < start.length - 1; c++) start[c + 1] += start[c];
  const fill = new Int32Array(start.length);
  const items = new Int32Array(n);
  for (let i = 0; i < n; i++) items[start[cellOf[i]] + fill[cellOf[i]]++] = i;

  const rand = lcg(20261101);
  const candidates: number[] = [];
  for (let i = 0; i < n; i++) {
    const d = density[i];
    // Cores stay a pure glow. Threads belong to the arms, with a few inside the mid-density.
    const keep = d < 0.42 ? rand() < 0.8 : d < 0.68 ? rand() < 0.16 : false;
    if (keep) candidates.push(i);
  }

  const chosen: number[] = [];
  const seen = new Uint8Array(n);
  const used = new Set<string>();
  for (let k = 0; k < candidates.length && chosen.length < MAX_LINKS; k++) {
    const i = candidates[k];
    const x = xyz[i * 3], y = xyz[i * 3 + 1], z = xyz[i * 3 + 2];
    const cx = cell(x, minX, gx), cy = cell(y, minY, gy), cz = cell(z, minZ, gz);
    const mine = country[i];
    let best = -1;
    let bestD = r2;
    for (let zz = Math.max(0, cz - 1); zz <= Math.min(gz - 1, cz + 1); zz++) {
      for (let yy = Math.max(0, cy - 1); yy <= Math.min(gy - 1, cy + 1); yy++) {
        for (let xx = Math.max(0, cx - 1); xx <= Math.min(gx - 1, cx + 1); xx++) {
          const c = xx + gx * (yy + gy * zz);
          for (let p = start[c]; p < start[c + 1]; p++) {
            const j = items[p];
            if (j === i || country[j] !== mine) continue;
            const dx = xyz[j * 3] - x, dy = xyz[j * 3 + 1] - y, dz = xyz[j * 3 + 2] - z;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < bestD && d2 > 1e-8) {
              bestD = d2;
              best = j;
            }
          }
        }
      }
    }
    if (best < 0) continue;
    // One thread per unordered pair, and at most a few threads leaving the same star.
    const lo = i < best ? i : best;
    const hi = i < best ? best : i;
    const key = `${lo}:${hi}`;
    if (used.has(key) || seen[lo] > 2) continue;
    used.add(key);
    seen[lo]++;
    chosen.push(lo, hi);
  }

  const links = chosen.length / 2;
  const verts = links * 6;
  const pos0 = new Float32Array(verts * 3);
  const pos1 = new Float32Array(verts * 3);
  const along = new Float32Array(verts);
  const side = new Float32Array(verts);
  const color = new Float32Array(verts * 3);
  const seed = new Float32Array(verts);
  const ends = new Uint32Array(links * 2);

  for (let s = 0; s < links; s++) {
    const a = chosen[s * 2];
    const b = chosen[s * 2 + 1];
    ends[s * 2] = a;
    ends[s * 2 + 1] = b;
    const cr = rgb[a * 3] * 0.7 + 0.3;
    const cg = rgb[a * 3 + 1] * 0.7 + 0.3;
    const cb = rgb[a * 3 + 2] * 0.7 + 0.3;
    const sd = rand();
    const ax = xyz[a * 3], ay = xyz[a * 3 + 1], az = xyz[a * 3 + 2];
    const bx = xyz[b * 3], by = xyz[b * 3 + 1], bz = xyz[b * 3 + 2];
    for (let v = 0; v < 6; v++) {
      const o = s * 6 + v;
      pos0[o * 3] = ax;
      pos0[o * 3 + 1] = ay;
      pos0[o * 3 + 2] = az;
      pos1[o * 3] = bx;
      pos1[o * 3 + 1] = by;
      pos1[o * 3 + 2] = bz;
      along[o] = CORNERS[v][0];
      side[o] = CORNERS[v][1];
      color[o * 3] = cr;
      color[o * 3 + 1] = cg;
      color[o * 3 + 2] = cb;
      seed[o] = sd;
    }
  }

  return { pos0, pos1, along, side, color, seed, ends, links };
}
