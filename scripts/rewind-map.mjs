// One-time place index: node scripts/rewind-map.mjs (see README).
// The browser downloads the same local file regardless of route.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import towns from "all-the-cities";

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
