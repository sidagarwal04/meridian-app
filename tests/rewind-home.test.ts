import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { labelCountries } from "../src/lib/rewind/countries";
import { closingLabels, planFilm, travelStats } from "../src/lib/rewind/film";
import { createCamera } from "../src/lib/rewind/camera";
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

test("the recap counts unique cities, clubbing everyday drives and ignoring brief stops", async () => {
  const hour = 3_600_000, start = Date.UTC(2026, 3, 1);
  const drive = (from: Place, to: Place, at: number, hours: number, type = "IN_BUS") => ({
    startTime: start + at * hour, endTime: start + (at + hours) * hour,
    activity: { start: `geo:${from[2]},${from[1]}`, end: `geo:${to[2]},${to[1]}`, topCandidate: { type } },
  });
  const office: Place = ["Office", 77.7, 12.9], marina: Place = ["Marina", 55.14, 25.08], mysuru: Place = ["Mysuru", 76.65, 12.3];
  const segments = [];
  for (let day = 0; day < 20; day++) segments.push(drive(blr, office, day * 24, 1), drive(office, blr, day * 24 + 10, 1));
  // Half an hour in Mysuru, then two stays in Dubai with drives around it.
  segments.push(drive(blr, mysuru, 480, 3), drive(mysuru, blr, 483.8, 3));
  for (const day of [25, 40]) {
    segments.push(drive(blr, dxb, day * 24, 4, "FLYING"), drive(dxb, marina, day * 24 + 6, 1), drive(marina, dxb, day * 24 + 12, 1), drive(dxb, blr, day * 24 + 30, 4, "FLYING"));
  }
  const trips = await readTimeline(new Blob([JSON.stringify(segments)]));
  const film = planFilm(trips, [...cities, mysuru]);
  assert.ok(film.count > 40);
  // Bengaluru counts once, with Dubai. The half hour in Mysuru does not, and the office drives stay in Bengaluru.
  assert.deepEqual(travelStats(film).slice(0, 2), [{ value: 2, label: "cities" }, { value: 4, label: "flights" }]);
  assert.equal(film.km, trips.reduce((sum, trip) => sum + trip.km, 0), "everyday drives still count towards the distance");
});

test("a year with no trip outside the home country never says 0 countries", async t => {
  t.mock.method(globalThis, "fetch", async (path: string) =>
    new Response(readFileSync(`public${path.split("?")[0]}`, "utf8")));
  const delhi: Place = ["Delhi", 77.209, 28.6139];
  const goa: Place = ["Panaji", 73.8278, 15.4909];
  const jaipur: Place = ["Jaipur", 75.7873, 26.9124];
  const hour = 3_600_000, start = Date.UTC(2026, 0, 10);
  const hop = (from: Place, to: Place, at: number, hours: number, type = "FLYING") => ({
    startTime: start + at * hour, endTime: start + (at + hours) * hour,
    activity: { start: `geo:${from[2]},${from[1]}`, end: `geo:${to[2]},${to[1]}`, topCandidate: { type } },
  });
  const segments = [
    hop(blr, delhi, 0, 3), hop(delhi, blr, 80, 3),
    hop(blr, bom, 400, 12, "IN_TRAIN"), hop(bom, goa, 430, 8, "IN_PASSENGER_VEHICLE"), hop(goa, blr, 500, 2),
    // Jaipur is reached and left only by train. It still counts as a city.
    hop(blr, jaipur, 900, 8, "IN_TRAIN"), hop(jaipur, blr, 980, 10, "IN_TRAIN"),
  ];
  const trips = await readTimeline(new Blob([JSON.stringify(segments)]));
  labelCountries(trips, await loadCountries());
  const film = planFilm(trips, [...cities, delhi, goa, jaipur]);
  assert.equal(film.home?.name, "Bengaluru");
  assert.equal(film.home?.country, "IN");
  assert.equal(film.countriesAbroad, 0);
  assert.equal(film.cityCount, 5);
  assert.equal(film.flightCount, 3);
  assert.deepEqual([...new Set(film.labels.map(stop => stop.label))].sort(), ["Bengaluru", "Delhi", "Jaipur", "Mumbai", "Panaji"]);
  assert.ok(film.chapters.some(chapter => chapter.label.includes("Jaipur")));
  const placed = closingLabels(film.labels, v => createCamera(film.overview).project(v));
  assert.deepEqual(placed.map(({ stop }) => stop.label).sort(), ["Bengaluru", "Delhi", "Jaipur", "Mumbai", "Panaji"]);
  const project = (stop: (typeof placed)[number]) => {
    const p = createCamera(film.overview).project(stop.stop.at);
    return { x: p.x + stop.x, y: p.y + stop.y, label: stop.stop.label };
  };
  const spots = placed.map(project);
  for (let i = 0; i < spots.length; i++) {
    for (let j = i + 1; j < spots.length; j++) {
      const a = spots[i], b = spots[j];
      const wide = a.label.length * 9.5 + 38 + b.label.length * 9.5 + 38;
      assert.ok(Math.abs(a.x - b.x) >= wide || Math.abs(a.y - b.y) >= 78, `${a.label} covers ${b.label}`);
    }
  }
  const stats = travelStats(film);
  assert.ok(stats.length > 0);
  assert.ok(stats.every(stat => Number.isFinite(stat.value) && stat.value > 0 && !stat.label.includes("country")));
  assert.ok(film.chapters.every(chapter => chapter.label.includes("→")));
  assert.ok([film.overview.dist, film.overview.pitch, film.km].every(Number.isFinite));
});

test("a single domestic flight does not invent a country count", async () => {
  const delhi: Place = ["Delhi", 77.209, 28.6139];
  const film = planFilm(await itinerary([blr, delhi]), [...cities, delhi]);
  assert.equal(film.home, null);
  assert.equal(film.countriesAbroad, null);
  assert.equal(film.chapters[0].label, "Bengaluru → Delhi");
  assert.deepEqual(travelStats(film).map(stat => stat.label), ["city", "flight"]);
  assert.ok(travelStats(film).every(stat => Number.isFinite(stat.value) && stat.value > 0));
  assert.ok(Number.isFinite(film.overview.dist) && Number.isFinite(film.km));
});
