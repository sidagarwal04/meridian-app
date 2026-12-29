import assert from "node:assert/strict";
import test from "node:test";
import { readTimeline, TimelineImportError } from "../src/lib/rewind/timeline";
import { DURATION, FPS, planFilm, position, TRAVEL } from "../src/lib/rewind/film";

const parse = (value: unknown) => readTimeline(new Blob([JSON.stringify(value)]));
const at = (minutes: number) => new Date(Date.UTC(2026, 0, 15, 0, minutes)).toISOString();
const gps = (minutes: number, lon: number, lat = 0) => ({
  timestamp: at(minutes), longitudeE7: lon * 1e7, latitudeE7: lat * 1e7,
});

test("Rewind includes only 2026 fixes before merging, measuring and planning the film", async () => {
  const point = (year: number, minute: number, lon: number) => ({
    ...gps(0, lon), timestamp: new Date(year, 0, 1, 0, minute).toISOString(),
  });
  const older = [point(2026, -30, -0.2), point(2026, -10, -0.1)];
  const newer = [point(2027, 0, 1), point(2027, 15, 1.1)];
  const included = [point(2026, 0, 0), point(2026, 15, 0.1)];
  assert.deepEqual(await parse({ locations: older }), []);
  assert.deepEqual(await parse({ locations: newer }), []);
  const trips = await parse({ locations: [...older, ...included, ...newer] });
  assert.deepEqual(trips, await parse({ locations: included }));
  const film = planFilm(trips);
  assert.equal(film.years, "2026");
  assert.equal(Math.round(film.km), 11);
});

test("a cross-year activity retains only its recorded 2026 path", async () => {
  const midnight = new Date(2026, 0, 1).getTime();
  const time = (minute: number) => new Date(midnight + minute * 60000).toISOString();
  const segment = {
    startTime: time(-30), endTime: time(20),
    activity: { start: "geo:0,-0.2", end: "geo:0,0.1" },
    timelinePath: [{ point: "geo:0,-0.1", time: time(-10) }, { point: "geo:0,0", time: time(0) }],
  };
  for (const file of [[segment], { semanticSegments: [segment] }]) {
    const [trip] = await parse(file);
    assert.equal(trip.start, midnight);
    assert.equal(Math.round(trip.km), 11);
  }
});

test("Android paths and activities in separate records contribute once, in timestamp order", async () => {
  const activity = {
    startTime: at(0), endTime: at(30),
    activity: { start: { latLng: "0°, 0°" }, end: { latLng: "0°, 0.2°" } },
  };
  const path = {
    timelinePath: [
      { point: "0°, 0.2°", time: at(30) },
      { point: "0.1°, 0.1°", time: at(15) },
    ],
  };
  const trips = await parse({ semanticSegments: [path, activity, path] });
  assert.equal(trips.length, 1);
  assert.equal(trips[0].legs[0].points.length, 3);
  assert.equal(Math.round(trips[0].km), 31);
});

test("iPhone offsets, outlier removal, direct flights and strict 45-minute merge boundary", async () => {
  const flight = (start: number) => ({
    startTime: at(start), endTime: at(start + 60),
    activity: { start: "geo:0,1", end: "geo:0,6", topCandidate: { type: "flying" } },
  });
  const trips = await parse([flight(179), flight(74), {
    startTime: at(0),
    timelinePath: [
      { point: "geo:0,0", durationMinutesOffsetFromStartTime: "0" },
      { point: "geo:50,1", durationMinutesOffsetFromStartTime: "15" },
      { point: "geo:0,1", durationMinutesOffsetFromStartTime: "30" },
    ],
  }]);
  assert.equal(trips.length, 2);
  assert.equal(trips[0].legs.length, 2);
  assert.equal(Math.round(trips[0].km), 667);
  assert.equal(trips[1].legs[0].flight, true);
  assert.equal(trips[1].legs[0].points.length, 2);
});

test("Takeout removes dwell jitter, tiny trips and long recording gaps", async () => {
  const trips = await parse({ locations: [
    gps(0, 0), gps(10, 0.1), gps(20, 0.102), gps(40, 0.098), gps(60, 0.1),
    gps(70, 0.2), gps(150, 5), gps(155, 5.01),
  ].reverse() });
  assert.deepEqual(trips.map(t => Math.round(t.km * 10)), [111, 111]);
});

test("Takeout semantic history respects raw paths and legacy millisecond strings", async () => {
  const activitySegment = {
    duration: { startTimestampMs: String(Date.parse(at(0))), endTimestampMs: String(Date.parse(at(40))) },
    startLocation: gps(0, 0), endLocation: gps(40, 0.2),
    simplifiedRawPath: { points: [{ latE7: 1e6, lngE7: 1e6, timestampMs: Date.parse(at(20)) }] },
  };
  const trips = await parse({ timelineObjects: [{ activitySegment }] });
  assert.equal(Math.round(trips[0].km), 31);
});

test("a large multi-chunk track simplifies after measuring and keeps its endpoints", async () => {
  const locations = Array.from({ length: 15000 }, (_, i) => gps(i, i / 1000));
  const [trip] = await parse({ locations });
  assert.ok(trip.legs[0].points.length < 50);
  assert.equal(Math.round(trip.km), 1668);
  assert.equal(trip.end, Date.parse(at(14999)));
});

test("invalid or empty files never generate a sample route", async () => {
  assert.deepEqual(await parse({ locations: [gps(0, 0), gps(1, 0.1, 123)] }), []);
  assert.deepEqual(await parse({ semanticSegments: [{ visit: {} }] }), []);
  await assert.rejects(readTimeline(new Blob(['{"locations":['])));
});

test("UTF-16 and UTF-8 exports yield the same trips without relying on File.stream", async () => {
  const rows = [{ timelinePath: [
    { point: "0°, -1°", time: at(0) }, { point: "0°, -1.2°", time: at(15) },
  ] }];
  const expected = await parse(rows);
  const text = "\ufeff" + JSON.stringify(rows);
  for (const bytes of [Buffer.from(text), Buffer.from(text, "utf16le"), Buffer.from(text, "utf16le").swap16()]) {
    const file = new Blob([bytes]);
    file.stream = () => { throw new Error("stream not available"); };
    assert.deepEqual(await readTimeline(file), expected);
  }
});

test("trailing commas and non-finite sensor readings do not discard valid fixes", async () => {
  const a = gps(0, -1), b = gps(15, -1.2);
  const text = `{"note":${JSON.stringify('quotes " and ,] or NaN')},
    "locations":[${JSON.stringify(a)},{"timestamp":"${at(5)}","longitudeE7":NaN,"latitudeE7":0},
    ${JSON.stringify(b)}, ], "readings":[-Infinity, Infinity,],}`;
  assert.deepEqual(await readTimeline(new Blob([text])), await parse({ locations: [a, b] }));
});

test("split tokens, quotes and multibyte coordinate symbols survive a block boundary", async () => {
  const rows = [{ timelinePath: [
    { point: "0°, -1°", time: at(0) }, { point: "0°, -1.2°", time: at(15) },
  ] }];
  const expected = await parse(rows);
  const text = JSON.stringify(rows).replace("[{", '[{"note":"a\\"b","sensor":-Infinity,').replace("}]", "}, \n]");
  for (const token of ["\\\"", "-Infinity", "°", ", \n]"]) {
    const prefix = Buffer.byteLength(text.slice(0, text.indexOf(token)));
    const file = new Blob([" ".repeat(1024 * 1024 - prefix - 1), text]);
    assert.deepEqual(await readTimeline(file), expected);
  }
});

test("import errors distinguish file problems without including location data", async () => {
  for (const [content, reason] of [
    ["", /empty/], ["PK\u0003\u0004", /ZIP/], ['{"locations":[', /complete/],
    ['{"locations":[{"timestamp":"private-value" "x":1}]}', /Invalid JSON/],
  ] as const) {
    await assert.rejects(readTimeline(new Blob([content])), (error: unknown) =>
      error instanceof TimelineImportError && reason.test(error.message) && !error.message.includes("private-value"));
  }
});

test("unfinished exports keep only completed records and flag partial totals", async () => {
  const path = { timelinePath: [
    { time: at(0), point: "geo:0,0" }, { time: at(15), point: "geo:0,0.2" },
  ] };
  for (const [full, cut] of [
    [JSON.stringify([path]), `[${JSON.stringify(path)},{"timelinePath":[{"point":"geo:0,1`],
    [JSON.stringify({ semanticSegments: [path] }), `{"semanticSegments":[${JSON.stringify(path)}]`],
    [JSON.stringify({ locations: [gps(0, 0), gps(15, 0.2)] }),
      `{"locations":[${JSON.stringify(gps(0, 0))},${JSON.stringify(gps(15, 0.2))},${JSON.stringify(gps(20, 1)).slice(0, -1)}`],
  ]) {
    let partial = false;
    const importFile = (text: string) => readTimeline(new Blob([text]), undefined, () => { partial = true; });
    const expected = await importFile(full);
    assert.equal(expected.length, 1);
    assert.equal(partial, false);
    assert.deepEqual(await importFile(cut), expected);
    assert.equal(partial, true);
  }
});

test("partial recovery still rejects corrupt records and unusable fragments", async () => {
  const prefix = `{"locations":[${JSON.stringify(gps(0, 0))},${JSON.stringify(gps(15, 0.2))}`;
  await assert.rejects(readTimeline(new Blob([prefix + ",bad]}"])), /Invalid JSON/);
  await assert.rejects(readTimeline(new Blob([`{"locations":[${JSON.stringify(gps(0, 0))},`])), /5 km/);
});

test("sparse paths can span an hour, but merging two records never adds a connector", async () => {
  const trips = await parse([
    { timelinePath: [{ time: at(0), point: "geo:0,0" }, { time: at(60), point: "geo:0,1" }] },
    { timelinePath: [{ time: at(70), point: "geo:0,2" }, { time: at(80), point: "geo:0,3" }] },
  ]);
  assert.equal(trips.length, 1);
  assert.equal(trips[0].legs.length, 2);
  assert.equal(Math.round(trips[0].km), 222);
});

test("film takes the short path over the date line and allocates 25.5 seconds by distance^0.6", async () => {
  const film = planFilm(await parse({ locations: [
    gps(0, 179.5), gps(30, -179.5), gps(100, -179.5), gps(130, -175.5),
  ] }));
  assert.ok(film.scale > 50_000);
  assert.equal(film.tracks.length, 2);
  assert.ok(Math.abs(film.tracks[0].end - TRAVEL / (1 + 4 ** 0.6)) < 1e-8);
  assert.equal(position(film, 0).km, 0);
  assert.equal(position(film, DURATION).km, film.km);
  let last = 0;
  for (let i = 0; i < DURATION * FPS; i++) {
    const { km } = position(film, i / FPS);
    assert.ok(km >= last && km <= film.km);
    last = km;
  }
});
