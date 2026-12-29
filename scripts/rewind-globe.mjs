// One-time asset preparation: node scripts/rewind-globe.mjs (see README).
// Sources are public domain and cached in the git-ignored .data/nasa folder.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import sharp from "sharp";

const IMAGES = "https://assets.science.nasa.gov/content/dam/science/esd/eo/images";
const NASA = `${IMAGES}/bmng`;
const cache = ".data/nasa";
const out = "public/rewind";
const COLS = 10, ROWS = 5, SIZE = 2160, GUTTER = 4, PAD = 16;
const W = COLS * SIZE, H = ROWS * SIZE;
const big = { limitInputPixels: false };

function source(name, url) {
  const file = `${cache}/${name}`;
  if (!existsSync(file)) {
    console.log("Downloading", url);
    execFileSync("curl", ["-fsSL", "--retry", "2", "-o", file, url]);
  }
  return file;
}

mkdirSync(cache, { recursive: true });
rmSync(`${out}/tiles`, { recursive: true, force: true });
mkdirSync(`${out}/tiles`, { recursive: true });
const day = source("day.jpg", `${NASA}/bmng-topography-bathymetry/july/world.topo.bathy.200407.3x21600x10800.jpg`);
const elev = source("elev.tif", `${NASA}/topography/gebco_08_rev_elev_21600x10800.tif`);
const night = source("lights.jpg", `${IMAGES}/imagerecords/144000/144897/BlackMarble_2016_3km_gray.jpg`);

const colour = await sharp(day, big).removeAlpha().raw().toBuffer();
const height = await sharp(elev, big).extractChannel(0).raw().toBuffer();
const lights = await sharp(night, big).resize(W, H, { fit: "fill", kernel: "cubic" }).extractChannel(0).raw().toBuffer();

// Padded, longitude-wrapped window, so shading and gutters match across tiles.
function heights(x0, y0, size) {
  const window = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const row = Math.min(H - 1, Math.max(0, y0 + y)) * W;
    for (let x = 0; x < size; x++) window[y * size + x] = height[row + (x0 + x + W) % W];
  }
  return window;
}

function blur(input, size, sigma) {
  const radius = Math.ceil(sigma * 3);
  const kernel = Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma ** 2)));
  const sum = kernel.reduce((a, b) => a + b);
  let from = input;
  for (const step of [1, size]) {
    const to = new Float32Array(from.length);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const at = step === 1 ? x : y;
        let value = 0;
        for (let k = -radius; k <= radius; k++) {
          const clamped = Math.min(size - 1, Math.max(0, at + k));
          value += kernel[k + radius] * from[y * size + x + (clamped - at) * step];
        }
        to[y * size + x] = value / sum;
      }
    }
    from = to;
  }
  return from;
}

const inner = SIZE + GUTTER * 2;
const full = inner + PAD * 2;
for (let row = 0; row < ROWS; row++) {
  for (let col = 0; col < COLS; col++) {
    const x0 = col * SIZE - GUTTER, y0 = row * SIZE - GUTTER;
    const raw = heights(x0 - PAD, y0 - PAD, full);
    const fine = blur(raw, full, 0.9), broad = blur(raw, full, 3.2);
    const pixels = Buffer.alloc(inner * inner * 3);
    for (let y = 0; y < inner; y++) {
      const sy = Math.min(H - 1, Math.max(0, y0 + y));
      const shrink = 1 / Math.max(0.25, Math.cos((0.5 - sy / H) * Math.PI));
      for (let x = 0; x < inner; x++) {
        const i = (y + PAD) * full + x + PAD;
        const slope = (map, d) => ((map[i + d] - map[i - d]) * shrink + (map[i + d * full] - map[i - d * full])) / (2 * d);
        // Sun from the north-west. Compress the response so the Himalaya
        // doesn't clip while low hills in the plains still read clearly.
        const light = slope(fine, 1) * 0.3 + slope(broad, 2) * 0.42;
        const shade = 1 + 0.62 * Math.tanh(light);
        const from = (sy * W + (x0 + x + W) % W) * 3, to = (y * inner + x) * 3;
        const r = colour[from], g = colour[from + 1], b = colour[from + 2];
        const sea = raw[i] < 1 && b > r * 1.25 ? 1 : 0;
        // Dusk: mute and cool the land, lift the sea to a clear blue, then
        // lay warm city lights over both.
        const grey = r * 0.3 + g * 0.59 + b * 0.11;
        const land = (v, tint, base) => (grey + (v - grey) * 0.62) * tint * shade + base;
        const glow = Math.max(0, lights[from / 3] - 26) / 229;
        const lamp = Math.min(1, glow ** 0.9 * 1.4);
        const dim = 1 - 0.5 * lamp;
        const graded = sea ? [r * 0.55 + 10, g * 0.86 + 16, b * 0.78 + 28]
          : [land(r, 0.66, 8), land(g, 0.74, 14), land(b, 0.84, 20)];
        pixels[to] = Math.min(255, Math.max(0, graded[0] * dim + lamp * 236));
        pixels[to + 1] = Math.min(255, Math.max(0, graded[1] * dim + lamp * 184));
        pixels[to + 2] = Math.min(255, Math.max(0, graded[2] * dim + lamp * 108));
      }
    }
    await sharp(pixels, { raw: { width: inner, height: inner, channels: 3 } })
      .webp({ quality: 74, effort: 5 }).toFile(`${out}/tiles/${row * COLS + col}.webp`);
  }
  console.log(`Tiles ${(row + 1) * COLS}/${ROWS * COLS}`);
}

// The whole-globe texture comes from the same shaded tiles, so the dive from
// orbit into the detailed terrain doesn't change colour.
const width = 4096, cell = Math.ceil(width / COLS);
const parts = [];
for (let i = 0; i < ROWS * COLS; i++) {
  const input = await sharp(`${out}/tiles/${i}.webp`)
    .extract({ left: GUTTER, top: GUTTER, width: SIZE, height: SIZE }).resize(cell, cell).toBuffer();
  parts.push({ input, left: (i % COLS) * cell, top: Math.floor(i / COLS) * cell });
}
const mosaic = await sharp({ create: { width: cell * COLS, height: cell * ROWS, channels: 3, background: "#000" } })
  .composite(parts).png().toBuffer();
await sharp(mosaic).resize(width, width / 2, { fit: "fill" }).webp({ quality: 82 }).toFile(`${out}/earth.webp`);
await sharp(elev, big).extractChannel(0).resize(width, width / 2, { fit: "fill" }).blur(0.8)
  .webp({ quality: 88 }).toFile(`${out}/height.webp`);
