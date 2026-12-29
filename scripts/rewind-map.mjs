// One-time asset preparation: node scripts/rewind-map.mjs (see README).
// The browser downloads the same local files regardless of route.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import towns from "all-the-cities";
import sharp from "sharp";

function download(path) {
  console.log("Loading", path);
  return execFileSync("curl", ["-fsSL", "--compressed", "--max-time", "60", "--retry", "2", `https://raw.githubusercontent.com/${path}`], {
    maxBuffer: 96 * 1024 ** 2,
  });
}

function naturalEarth(layer) {
  return JSON.parse(download(`nvkelso/natural-earth-vector/master/geojson/ne_10m_${layer}.geojson`)).features;
}

const dir = "public/rewind";
mkdirSync(dir, { recursive: true });
const cities = naturalEarth("populated_places_simple")
  .sort((a, b) => b.properties.pop_max - a.properties.pop_max)
  .map(({ properties, geometry: { coordinates: [lon, lat] } }) => [
    properties.name, +lon.toFixed(4), +lat.toFixed(4),
  ]);
// Keep Natural Earth first for the overview labels. Add smaller GeoNames
// towns for the much closer matching needed by the trip captions.
for (const { name, population, loc: { coordinates: [lon, lat] } } of towns) {
  if (population >= 15000 && Number.isFinite(lon) && Number.isFinite(lat)) {
    cities.push([name, +lon.toFixed(4), +lat.toFixed(4)]);
  }
}
writeFileSync(`${dir}/places.json`, JSON.stringify(cities));

const image = download("vasturiano/three-globe/master/example/img/earth-blue-marble.jpg");
const size = 4096;
const source = await sharp(image).resize(size, size / 2).removeAlpha().sharpen({ sigma: 1.1 }).raw().toBuffer();
const night = await sharp(download("vasturiano/three-globe/master/example/img/earth-night.jpg"))
  .resize(size, size / 2).removeAlpha().raw().toBuffer();
// Isolate the lights from the blue night terrain, then warm them up.
for (let i = 0; i < source.length; i += 3) {
  const light = Math.max(0, night[i] - 16) * 2.7;
  source[i] = Math.min(255, source[i] * 0.91 + light);
  source[i + 1] = Math.min(255, source[i + 1] * 0.94 + light * 0.82);
  source[i + 2] = Math.min(255, source[i + 2] + light * 0.53 + 8);
}
await sharp(source, { raw: { width: size, height: size / 2, channels: 3 } })
  .webp({ quality: 90 }).toFile(`${dir}/earth.webp`);
const mercator = Buffer.alloc(size * size * 3);
for (let row = 0; row < size; row++) {
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (row + 0.5) / size)));
  const y = (0.5 - lat / Math.PI) * size / 2 - 0.5;
  const offset = Math.floor(y) * size * 3;
  for (let i = 0; i < size * 3; i++) {
    const a = source[offset + i];
    const b = source[offset + i + size * 3];
    mercator[row * size * 3 + i] = Math.round(a + (b - a) * (y % 1));
  }
}

const layers = [
  ["rivers_lake_centerlines", "#66b5e6", 0.55, 0.45],
  ["admin_1_states_provinces_lines", "#a6c9ef", 0.65, 0.48],
  ["admin_0_boundary_lines_land", "#c5dcf4", 1.05, 0.72],
];
const overlays = [];
for (const [layer, color, width, opacity] of layers) {
  let path = "";
  for (const { geometry } of naturalEarth(layer)) {
    if (!geometry || !["LineString", "MultiLineString"].includes(geometry.type)) continue;
    const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates;
    for (const line of lines) {
      let last;
      path += '<path d="';
      for (const [lon, lat] of line) {
        const x = (lon / 360 + 0.5) * size;
        const y = (0.5 - Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI)) * size;
        if (last !== undefined && Math.hypot(x - last.x, y - last.y) < 0.28) continue;
        path += `${!last || Math.abs(x - last.x) > size / 2 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
        last = { x, y };
      }
      path += '"/>';
    }
  }
  overlays.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <g fill="none" stroke="${color}" stroke-width="${width}" stroke-opacity="${opacity}">${path}</g></svg>`) });
}
console.log("Rendering atlas");
await sharp(mercator, { raw: { width: size, height: size, channels: 3 } })
  .linear([0.78, 0.92, 1.02], [0, 10, 22])
  .composite(overlays).webp({ quality: 92 }).toFile(`${dir}/atlas.webp`);
