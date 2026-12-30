import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { labelCountries } from "../src/lib/rewind/countries";
import { planFilm } from "../src/lib/rewind/film";
import { homeBadge, type Place } from "../src/lib/rewind/home";
import { readTimeline } from "../src/lib/rewind/timeline";
import { loadCountries } from "../src/lib/world";

const blr: Place = ["Bengaluru", 77.5946, 12.9716];
const bom: Place = ["Mumbai", 72.8777, 19.076];
const dxb: Place = ["Dubai", 55.2708, 25.2048];
const sin: Place = ["Singapore", 103.8198, 1.3521];
const cities = [blr, bom, dxb, sin];

test("country badges resolve the name and flag", () => {
  assert.deepEqual(homeBadge("IN"), { label: "India", flag: { row: 8, col: 13 } });
  assert.deepEqual(homeBadge("SG"), { label: "Singapore", flag: { row: 18, col: 6 } });
  assert.deepEqual(homeBadge(undefined), { label: "Home", flag: null });
});

async function itinerary(stops: Place[]) {
  const segments = stops.slice(1).map((to, i) => ({
    startTime: Date.UTC(2026, 3, i + 1),
    endTime: Date.UTC(2026, 3, i + 1, 9),
    activity: {
      start: `geo:${stops[i][2]},${stops[i][1]}`,
      end: `geo:${to[2]},${to[1]}`,
      topCandidate: { type: "FLYING" },
    },
  }));
  return readTimeline(new Blob([JSON.stringify(segments)]));
}

test("Bengaluru → Dubai → Bengaluru counts one destination, with both flights and all km", async t => {
  t.mock.method(globalThis, "fetch", async (path: string) =>
    new Response(readFileSync(`public${path.split("?")[0]}`, "utf8")));
  const trips = await itinerary([blr, dxb, blr]);
  labelCountries(trips, await loadCountries());
  const film = planFilm(trips, cities);
  assert.equal(film.home?.name, "Bengaluru");
  assert.equal(film.home?.country, "IN");
  assert.equal(film.destinationCount, 1);
  assert.equal(film.countriesAbroad, 1);
  assert.deepEqual(film.top, ["Dubai"]);
  assert.deepEqual(film.captions.map(c => c.label), ["Bengaluru → Dubai", "Dubai → Bengaluru"]);
  assert.deepEqual(film.chapters.map(c => c.label), ["Bengaluru → Dubai", "Dubai → Bengaluru"]);
  assert.equal(film.count, 2);
  assert.equal(film.km, trips[0].km + trips[1].km);
  assert.ok(film.directions[0].leaving && film.directions[1].returning);
  assert.deepEqual([...new Set(film.labels.map(l => `${l.label} ${l.country}`))].sort(), ["Bengaluru IN", "Dubai AE"]);
});

test("a recurring base wins over the first airport, and other domestic cities remain destinations", async () => {
  const trips = await itinerary([sin, blr, dxb, blr, bom, blr, dxb, blr]);
  const country = (lon: number) => lon > 100 ? "SG" : lon < 60 ? "AE" : "IN";
  for (const trip of trips) {
    for (const p of trip.legs[0].points) p.country = country(p.lon);
  }
  const film = planFilm(trips, cities);
  assert.equal(film.home?.name, "Bengaluru");
  assert.equal(film.destinationCount, 2);
  assert.equal(film.countriesAbroad, 1);
  assert.deepEqual(film.top, ["Dubai", "Mumbai"]);
});

test("no home is inferred from a one-way journey or a single connection", async () => {
  const film = planFilm(await itinerary([blr, dxb, sin]), cities);
  assert.equal(film.home, null);
  assert.equal(film.countriesAbroad, null);
  assert.equal(film.destinationCount, 2);
  assert.deepEqual(film.top, ["Dubai", "Bengaluru", "Singapore"]);
});

test("a return to a nearby airport uses the public city centre, including outside India", async () => {
  const airport: Place = ["Airport", 55.3644, 25.2532];
  const film = planFilm(await itinerary([airport, sin, dxb]), cities);
  assert.deepEqual(film.home, { name: "Dubai", lon: dxb[1], lat: dxb[2], country: undefined });
  assert.deepEqual(film.top, ["Singapore"]);
});

test("seaside airports just off the simplified coastline still belong to their country", async t => {
  t.mock.method(globalThis, "fetch", async (path: string) =>
    new Response(readFileSync(`public${path.split("?")[0]}`, "utf8")));
  const trips = await itinerary([["Panaji", 73.83, 15.49], ["Denpasar", 115.167, -8.748], ["Mid-ocean", 80, -30]]);
  labelCountries(trips, await loadCountries());
  assert.deepEqual(trips.map(trip => [trip.legs[0].points[0].country, trip.legs[0].points.at(-1)!.country]),
    [["IN", "ID"], ["ID", undefined]]);
});

test("airports take the name of the city they serve, not the nearest town", async () => {
  const index: Place[] = JSON.parse(readFileSync("public/rewind/places.json", "utf8"));
  const airports: [string, number, number][] = [
    ["Edinburgh", -3.3725, 55.95], ["Oslo", 11.1004, 60.1976], ["Stockholm", 17.9238, 59.6498], ["Milan", 8.7231, 45.63],
    ["London", -0.4543, 51.47], ["San Francisco", -122.379, 37.6213], ["Amsterdam", 4.7683, 52.3105], ["Dubai", 55.3657, 25.2532],
    ["Delhi", 77.1, 28.5562], ["Panaji", 73.8314, 15.3808], ["Bengaluru", 77.7066, 13.1986],
  ];
  const film = planFilm(await itinerary(airports), index);
  assert.deepEqual([film.stops[0].from.name, ...film.stops.map(stop => stop.to.name)], airports.map(([name]) => name));
  // The same airport, reached by road.
  const drive = await readTimeline(new Blob([JSON.stringify([{
    startTime: Date.UTC(2026, 3, 1), endTime: Date.UTC(2026, 3, 1, 1),
    activity: { start: "geo:55.95,-3.3725", end: "geo:55.9483,-3.2", topCandidate: { type: "IN_BUS" } },
  }])]));
  assert.deepEqual(planFilm(drive, index).stops.map(stop => [stop.from.name, stop.to.name]), [["Edinburgh", "Edinburgh"]]);
});
