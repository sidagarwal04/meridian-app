import assert from "node:assert/strict";
import test from "node:test";
import { readTimeline, TimelineImportError } from "../src/lib/rewind/timeline";
import { calendarPosition, counterAt, DURATION, filmView, FPS, INTRO, odometer, planFilm, position, routeTiles, TRAVEL, viewAt } from "../src/lib/rewind/film";
import { createCamera, unit, type Vec } from "../src/lib/rewind/camera";

const parse = (value: unknown) => readTimeline(new Blob([JSON.stringify(value)]));
const at = (minutes: number) => new Date(Date.UTC(2026, 0, 15, 0, minutes)).toISOString();
const radius = (v: Vec) => Math.hypot(...v);
const near = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-9;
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
  const flight = (start: number, from: number, to: number) => ({
    startTime: at(start), endTime: at(start + 60),
    activity: { start: `geo:0,${from}`, end: `geo:0,${to}`, topCandidate: { type: "flying" } },
  });
  const trips = await parse([flight(179, 6, 1), flight(74, 1, 6), {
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
    gps(70, 0.2), gps(150, 1.4), gps(160, 1.5),
  ].reverse() });
  assert.deepEqual(trips.map(t => Math.round(t.km * 10)), [111, 111, 111]);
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

test("film takes the short path over the date line and gives longer legs more time", async () => {
  const film = planFilm(await parse({ locations: [
    gps(0, 179.5), gps(30, -179.5), gps(100, -179.5), gps(130, -175.5),
  ] }));
  assert.equal(film.tracks.length, 2);
  assert.ok(film.tracks[0].span < 0.02, "one degree, not a lap of the globe");
  const [a, b] = film.tracks;
  assert.ok(b.end - b.start > a.end - a.start);
  assert.ok(b.start > a.end && b.end < TRAVEL, "pauses at each arrival");
  assert.equal(position(film, a.end).km, a.km);
  assert.equal(position(film, 0).km, 0);
  assert.equal(position(film, DURATION).km, film.km);
  let last = 0;
  for (let i = 0; i < DURATION * FPS; i++) {
    const { km } = position(film, i / FPS);
    assert.ok(km >= last && km <= film.km);
    last = km;
  }
});

test("trip captions follow leg order and top locations count a town once per trip", async () => {
  const trips = await parse({ locations: [
    gps(0, 0), gps(15, 0.5), gps(30, 1),
    gps(120, 1), gps(150, 2),
  ] });
  const film = planFilm(trips, [["Start", 0, 0], ["Passing", 0.5, 0], ["Hub", 1, 0], ["End", 2, 0]]);
  assert.deepEqual(film.captions.map(c => c.label), ["Start → Hub", "Hub → End"]);
  assert.deepEqual(film.top, ["Hub", "Start", "End"]);
  assert.equal(film.captions[0].km, trips[0].km);
  assert.equal(planFilm(trips, [["Far away", 4, 4]]).captions[0].label, "Trip 1");
});

test("multi-leg labels preserve the intermediate stop and find nearby towns over the date line", async () => {
  const trips = await parse([
    { timelinePath: [{ time: at(0), point: "geo:0,179" }, { time: at(15), point: "geo:0,179.96" }] },
    { timelinePath: [{ time: at(20), point: "geo:0,-179.95" }, { time: at(45), point: "geo:0,-179" }] },
  ]);
  const film = planFilm(trips, [["A", 179, 0], ["B", -179.99, 0], ["C", -179, 0]]);
  assert.equal(film.captions[0].label, "A → B → C");
  assert.deepEqual(film.top, ["A", "B", "C"]);
});

test("month rail uses the local calendar and each month's actual length", () => {
  const local = (month: number, day: number) => new Date(2026, month, day).getTime();
  assert.equal(calendarPosition(local(0, 1)), 0);
  assert.equal(calendarPosition(local(1, 15)), 1.5);
  assert.equal(calendarPosition(local(7, 1)), 7);
  assert.ok(calendarPosition(local(12, 1) - 1) < 12);
});

test("odometer carries cleanly, never runs backwards and settles on the exact total", async () => {
  const read = (km: number) => odometer(km, 0.02).map(w => w.digit).reverse().join("");
  assert.equal(read(0), "0");
  assert.equal(read(1999.5), "1999");
  assert.equal(read(2000), "2000");
  const carrying = odometer(1999.95, 0.01);
  assert.ok(carrying.every(w => w.roll > 0.4), "all wheels turn together into 2,000");
  assert.ok(odometer(1950, 0.01).slice(2).every(w => !w.roll), "slow wheels hold still");
  assert.equal(odometer(52000, 120)[0].rush, 1);
  assert.equal(odometer(52000, 120)[4].rush, 0);
  const film = planFilm(await parse({ locations: [gps(0, 0), gps(30, 5), gps(60, 10)] }));
  let last = 0;
  for (let i = 0; i < DURATION * FPS; i++) {
    const { km } = position(film, i / FPS - INTRO);
    assert.ok(km >= last);
    last = km;
  }
  assert.equal(last, film.km);
});

test("an airborne jet follows a raised great circle, easing into and out of the actual airports", async () => {
  const trips = await parse([{
    startTime: at(0), endTime: at(180),
    activity: { start: "geo:0,175", end: "geo:0,-175", topCandidate: { type: "flying" } },
  }]);
  const film = planFilm(trips);
  const { start: departed, end: landed } = film.tracks[0];
  const during = (t: number) => position(film, departed + (landed - departed) * t);
  const start = during(0), middle = during(0.5), end = during(1);
  assert.equal(trips[0].legs[0].points.length, 2);
  assert.ok(film.tracks[0].points.length > 2);
  assert.ok(near(start.v, unit(175, 0)) && near(end.v, unit(-175, 0)));
  assert.ok(radius(middle.v) > 1.005);
  assert.ok(middle.v[0] < -1 && Math.abs(middle.v[1]) < 1e-6, "short path across the date line");
  assert.ok(during(0.1).km < film.km * 0.1);
  assert.ok(during(0.9).km > film.km * 0.9);
  assert.equal(middle.date, Date.parse(at(90)));
  assert.equal(end.km, trips[0].km);
  assert.deepEqual(during(0.5), middle);
});

test("flight interpolation preserves recorded waypoints and does not lift ground travel", async () => {
  const trips = await parse([{
    startTime: at(0), endTime: at(120),
    activity: { start: "geo:0,0", end: "geo:0,10", topCandidate: { type: "flying" } },
    timelinePath: [{ point: "geo:1,5", time: at(60) }],
  }, {
    startTime: at(130), endTime: at(145),
    activity: { start: "geo:0,10", end: "geo:0,10.1" },
  }]);
  const [air, road] = planFilm(trips).tracks;
  const waypoint = air.points.find(p => p.time === Date.parse(at(60)));
  assert.ok(waypoint && radius(waypoint.v) > 1);
  assert.equal(waypoint.km, trips[0].legs[0].points[1].km);
  assert.ok(near(air.points.at(-1)!.v, road.points[0].v));
  assert.ok(road.points.every(p => Math.abs(radius(p.v) - 1) < 1e-9));
});

test("camera centres its target, puts north up and hides the far side of the globe", () => {
  for (const [lon, lat] of [[77, 28], [-179.9, -40], [10, 89]]) {
    const camera = createCamera({ target: unit(lon, lat), dist: 0.35, pitch: 0.8 });
    const p = camera.project(unit(lon, lat));
    assert.ok(Math.abs(p.x - 540) < 1e-6 && Math.abs(p.y - 900) < 1e-6 && p.visible);
    assert.ok(camera.project(unit(lon, lat + 0.5)).y < p.y);
    assert.ok(camera.project(unit(lon + 0.5, lat)).x > p.x);
    assert.equal(camera.project(unit(lon + 180, -lat)).visible, false);
  }
});

test("the camera never jumps, keeps the traveller in frame and climbs for flights", async () => {
  const hop = (start: number, a: string, b: string, type: string) => ({
    startTime: at(start), endTime: at(start + 300), activity: { start: `geo:${a}`, end: `geo:${b}`, topCandidate: { type } },
  });
  const film = planFilm(await parse([
    hop(0, "28.6,77.2", "25.3,83", "IN_TRAIN"), hop(400, "25.3,83", "28.6,77.2", "IN_TRAIN"),
    hop(800, "28.6,77.2", "-8.7,115.2", "FLYING"), hop(1200, "-8.7,115.2", "28.6,77.2", "FLYING"),
  ]));
  let previous = createCamera(filmView(film, 0));
  for (let i = 1; i < DURATION * FPS; i++) {
    const camera = createCamera(filmView(film, i / FPS));
    const step = Math.hypot(...camera.eye.map((v, k) => v - previous.eye[k]));
    assert.ok(step < 0.09 * (0.3 + camera.altitude), `jump at frame ${i}: ${step}`);
    previous = camera;
    const time = i / FPS - INTRO;
    if (time < 0.5 || time > TRAVEL - 0.5) continue;
    const p = camera.project(position(film, time).v);
    assert.ok(p.visible && p.x > 60 && p.x < 1020 && p.y > 300 && p.y < 1500, `traveller at ${p.x},${p.y}, frame ${i}`);
  }
  const middle = (i: number) => viewAt(film, (film.tracks[i].start + film.tracks[i].end) / 2).dist;
  assert.ok(middle(2) > middle(0) * 1.8);
});

test("a north-south domestic flight is filmed from the side and the closing frame is not a hairline", async () => {
  const flight = (a: string, b: string) => ({
    startTime: at(0), endTime: at(180),
    activity: { start: `geo:${a}`, end: `geo:${b}`, topCandidate: { type: "FLYING" } },
  });
  const shotOf = async (a: string, b: string) => {
    const film = planFilm(await parse([flight(a, b)]));
    const track = film.tracks[0];
    const camera = createCamera(viewAt(film, (track.start + track.end) / 2));
    const projected = track.points.map(p => camera.project(p.v)).filter(p => p.visible);
    const xs = projected.map(p => p.x), ys = projected.map(p => p.y);
    return { film, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  };
  const delhi = await shotOf("12.97,77.59", "28.61,77.21");
  assert.ok(delhi.width > 400, `Bengaluru–Delhi travel shot is ${Math.round(delhi.width)}px wide`);
  const closing = createCamera(delhi.film.overview);
  const end = delhi.film.tracks[0].points.map(p => closing.project(p.v));
  const endWidth = Math.max(...end.map(p => p.x)) - Math.min(...end.map(p => p.x));
  assert.ok(end.every(p => p.visible && p.x > 90 && p.x < 990 && p.y > 690 && p.y < 1330), "closing frame keeps the route in the caption band");
  assert.ok(endWidth > 150, `closing frame is ${Math.round(endWidth)}px wide`);

  // A long east-west flight still uses the small swing, not a spin toward the meridian.
  const east = await shotOf("12.97,77.59", "1.35,103.82");
  const view = viewAt(east.film, (east.film.tracks[0].start + east.film.tracks[0].end) / 2);
  assert.ok(view.heading > 0.25 && view.heading < 0.55, `east-west heading ${view.heading}`);
});

test("detailed terrain covers every stop within the GPU limit", async () => {
  const film = planFilm(await parse([{
    startTime: at(0), endTime: at(300),
    activity: { start: "geo:28.6,77.2", end: "geo:-8.7,115.2", topCandidate: { type: "flying" } },
  }]));
  const tiles = routeTiles(film, 5);
  assert.ok(tiles.length <= 5);
  assert.equal(routeTiles(film, 2).length, 2);
  assert.ok(tiles.includes(17) && tiles.includes(28));
});

test("repeat flights fan out between the same airports without changing mileage", async () => {
  const flight = (start: number, a: string, b: string) => ({
    startTime: at(start), endTime: at(start + 200), activity: { start: `geo:${a}`, end: `geo:${b}`, topCandidate: { type: "FLYING" } },
  });
  const trips = await parse([flight(0, "19,72.8", "25.2,55.3"), flight(300, "25.2,55.3", "19,72.8"), flight(600, "19,72.8", "25.2,55.3")]);
  const film = planFilm(trips);
  const [a, b, c] = film.tracks.map(track => position(film, (track.start + track.end) / 2).v);
  const gap = (p: Vec, q: Vec) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  assert.ok(gap(a, b) > 0.01 && gap(a, c) > 0.01 && gap(b, c) > 0.02);
  assert.ok(near(film.tracks[1].points[0].v, unit(55.3, 25.2)) && near(film.tracks[1].points.at(-1)!.v, unit(72.8, 19)));
  assert.equal(film.km, trips.reduce((sum, trip) => sum + trip.km, 0));
});

test("a year of hundreds of trips becomes a few steady scenes with every kilometre counted", async () => {
  const places: Record<string, string> = {
    home: "12.97,77.59", office: "12.78,77.7", airport: "13.2,77.71", dubai: "25.25,55.36", singapore: "1.36,103.99",
    delhi: "28.56,77.1", mumbai: "19.09,72.87", tokyo: "35.77,140.39", manila: "14.51,121.02", berlin: "52.36,13.5",
    copenhagen: "55.62,12.65", seoul: "37.46,126.44", bangkok: "13.69,100.75",
  };
  const route: string[] = ["home"];
  for (const [i, away] of [["dubai"], ["singapore"], ["delhi", "mumbai"], ["manila"], ["singapore"], ["tokyo", "delhi"], ["mumbai"],
    ["dubai"], ["berlin", "copenhagen"], ["mumbai"], ["seoul", "singapore"], ["delhi"], ["bangkok"], ["mumbai"]].entries()) {
    for (let k = 0; k < 10 + i % 3; k++) route.push("office", "home");
    route.push("airport", ...away, "airport", "home");
  }
  const local = new Set(["home", "office", "airport"]);
  const segments = route.slice(1).map((to, i) => ({
    startTime: at(i * 1000), endTime: at(i * 1000 + 400),
    activity: { start: `geo:${places[route[i]]}`, end: `geo:${places[to]}`, topCandidate: { type: local.has(route[i]) && local.has(to) ? "IN_BUS" : "FLYING" } },
  }));
  const trips = await parse(segments);
  assert.ok(trips.length > 300);
  const film = planFilm(trips, [["Bengaluru", 77.59, 12.97], ["Dubai", 55.3, 25.2], ["Singapore", 103.8, 1.35], ["Delhi", 77.2, 28.6],
    ["Mumbai", 72.87, 19.07], ["Tokyo", 139.7495, 35.687], ["Manila", 121, 14.6], ["Berlin", 13.4, 52.5], ["Seoul", 127, 37.5], ["Bangkok", 100.5, 13.75], ["Copenhagen", 12.57, 55.68]]);
  assert.equal(film.home?.name, "Bengaluru");
  assert.ok(film.beats.length >= 8 && film.beats.length <= 18);
  assert.ok(film.beats.every(i => film.tracks[i].end - film.tracks[i].start > 0.65));
  assert.ok(film.chapters.some(chapter => chapter.label.startsWith("Bengaluru → ")));
  assert.ok(film.chapters.every(chapter => chapter.label.includes(" → ") && !chapter.label.includes("Home")), `every caption names its cities: ${film.chapters.map(c => c.label).join(" | ")}`);
  assert.equal(position(film, TRAVEL).km, trips.reduce((sum, trip) => sum + trip.km, 0));

  let captions = 0, label = "";
  let previous = createCamera(filmView(film, INTRO)), turns = 0, direction = 0;
  for (let i = 1; i <= (TRAVEL - 0.7) * FPS; i++) {
    const time = i / FPS;
    const view = filmView(film, INTRO + time), camera = createCamera(view);
    const head = position(film, time);
    const chapter = film.chapters.findLast(c => c.first <= head.beat)!;
    if (chapter.label !== label) captions++;
    label = chapter.label;
    const track = film.tracks[head.index];
    if (time >= track.start && time <= track.end) {
      const p = camera.project(head.v);
      assert.ok(p.visible && p.x > 100 && p.x < 980 && p.y > 480 && p.y < 1400, `traveller lost at ${time}: ${p.x},${p.y}`);
    }
    const climb = Math.sign(camera.altitude - previous.altitude);
    if (climb && direction && climb !== direction) turns++;
    direction = climb || direction;
    previous = camera;
  }
  assert.ok(captions <= 18, `${captions} captions`);
  assert.ok(turns / TRAVEL < 1.6, `camera changes height ${turns} times`);
});

test("the closing counter shows the page's rounded total with every wheel at rest", async () => {
  const totals = new Set<number>();
  for (let i = 0; i < 60; i++) {
    const film = planFilm(await parse({ locations: [gps(0, 0), gps(30, 5), gps(60, 10 + i * 0.0071)] }));
    const { wheels } = counterAt(film, DURATION - INTRO);
    assert.ok(wheels.every(wheel => wheel.roll === 0 && wheel.rush === 0), `stuck mid-turn at ${film.km}`);
    const shown = Number(wheels.map(wheel => wheel.digit).reverse().join(""));
    assert.equal(shown, Math.round(film.km));
    totals.add(shown % 10);
  }
  assert.equal(totals.size, 10, "covers every final digit, including 9");
});

const sgp = [1.36, 103.99], bkk = [13.69, 100.75], mnl = [14.51, 121.02], blr = [12.97, 77.59];
const ride = (from: number[], to: number[], start: number, end: number, type = "FLYING") => ({
  startTime: at(start), endTime: at(end), activity: { start: `geo:${from}`, end: `geo:${to}`, topCandidate: { type } },
});
const stay = (place: number[], start: number, end: number) => ({
  timelinePath: Array.from({ length: Math.floor((end - start) / 30) + 1 }, (_, i) => ({ point: `geo:${place}`, time: at(start + i * 30) })),
});
const ends = (trips: Awaited<ReturnType<typeof parse>>) => trips.flatMap(trip => trip.legs)
  .map(leg => [leg.points[0], leg.points.at(-1)!].map(p => [p.lat, p.lon]));

test("a flight Timeline missed is restored from the stays on either side", async () => {
  const trips = await parse([ride(blr, sgp, 0, 280), stay(sgp, 280, 700), stay(bkk, 1000, 3000), ride(bkk, mnl, 3000, 3190)]);
  assert.deepEqual(ends(trips), [[blr, sgp], [sgp, bkk], [bkk, mnl]]);
  const missing = trips.flatMap(trip => trip.legs)[1];
  assert.ok(missing.flight && Math.abs(missing.km - 1418) < 5);
  assert.equal(missing.points[1].time, Date.parse(at(1000)), "lands by the first fix in the new city");
  assert.ok(missing.points[0].time >= Date.parse(at(700)));
});

test("a flight filed as a car ride survives stale fixes in the air", async () => {
  const tokyo = [35.77, 140.39];
  const trips = await parse([ride(blr, tokyo, 0, 600, "IN_PASSENGER_VEHICLE"),
    { timelinePath: [{ point: `geo:${blr}`, time: at(560) }, { point: `geo:${tokyo}`, time: at(590) }] }]);
  assert.deepEqual(ends(trips), [[blr, tokyo]]);
  assert.equal(trips[0].legs[0].flight, true);
});

test("a flight that lost signal continues to where the traveller reappears", async () => {
  const frankfurt = [50.04, 8.56], berlin = [52.36, 13.5];
  const trips = await parse([ride(blr, [15.15, 76.9], 0, 215), stay(frankfurt, 575, 700), ride(frankfurt, berlin, 710, 780)]);
  assert.deepEqual(ends(trips), [[blr, frankfurt], [frankfurt, berlin]]);
});

test("a stale fix before landing is forgiven between real stays, but a brief glitch adds no flight", async () => {
  const bom = [19.09, 72.87], dxb = [25.25, 55.36];
  const real = await parse([ride(blr, bom, 0, 110), stay(bom, 110, 1000), stay(dxb, 1020, 2000), ride(dxb, blr, 2000, 2240)]);
  assert.deepEqual(ends(real), [[blr, bom], [bom, dxb], [dxb, blr]]);
  const glitch = await parse([ride(blr, bom, 0, 110), stay(bom, 110, 1000),
    ride(dxb, [25.4, 55.5], 1010, 1020, "IN_BUS"), stay(bom, 1030, 2000), ride(bom, blr, 2000, 2110)]);
  assert.ok(!ends(glitch).some(([from, to]) => String(from) === String(bom) && String(to) === String(dxb)));
});

test("a featured journey never departs from a city it did not arrive in", async () => {
  const hop = (i: number, from: number[], to: number[]) => ride(from, to, i * 2000, i * 2000 + 800);
  const office = [12.78, 77.7], segments = [];
  let i = 0;
  for (const [a, b, c] of [[sgp, bkk, mnl], [[25.25, 55.36], [55.95, -3.37], [52.36, 13.5]], [[35.77, 140.39], [37.46, 126.44], [28.56, 77.1]]]) {
    for (let k = 0; k < 10; k++) segments.push(ride(blr, office, i * 2000, i++ * 2000 + 60, "IN_BUS"), ride(office, blr, i * 2000, i++ * 2000 + 60, "IN_BUS"));
    segments.push(hop(i++, blr, a), hop(i++, a, b), hop(i++, b, c), hop(i++, c, blr));
  }
  const film = planFilm(await parse(segments), [["Bengaluru", 77.59, 12.97]]);
  assert.ok(film.beats.length < film.tracks.length);
  film.beats.slice(1).forEach((index, k) => {
    const [from, to] = [film.tracks[film.beats[k]].points.at(-1)!.v, film.tracks[index].points[0].v];
    assert.ok(Math.hypot(...from.map((v, axis) => v - to[axis])) < 0.025, `scene ${k + 1} starts somewhere new`);
  });
});

test("scenes spread over the year, and every journey starts at home or where the last scene ended", async () => {
  const at = (month: number, day: number, hour = 0) => new Date(Date.UTC(2026, month, day, hour)).toISOString();
  const leg = (from: number[], to: number[], month: number, day: number) => ({
    startTime: at(month, day, 3), endTime: at(month, day, 14), activity: { start: `geo:${from}`, end: `geo:${to}`, topCandidate: { type: "FLYING" } },
  });
  const dubai = [25.25, 55.36], edinburgh = [55.95, -3.37], tokyo = [35.77, 140.39], seoul = [37.46, 126.44];
  const routes: number[][][] = [[dubai, edinburgh], [sgp], [bkk, mnl], [tokyo], [dubai], [seoul], [bkk], [sgp], [dubai], [mnl], [seoul, sgp], [dubai]];
  const segments = routes.flatMap((stops, month) => [...stops, blr].map((to, i) => leg(i ? stops[i - 1] : blr, to, month, 6 + i * 4)));
  const film = planFilm(await parse(segments), [["Bengaluru", 77.59, 12.97], ["Dubai", 55.3, 25.2], ["Edinburgh", -3.2, 55.95],
    ["Tokyo", 139.75, 35.69], ["Seoul", 127, 37.5], ["Singapore", 103.8, 1.35], ["Bangkok", 100.5, 13.75], ["Manila", 121, 14.6]]);
  assert.ok(film.beats.length < film.tracks.length);
  const months = new Set(film.beats.map(i => new Date(film.tracks[i].points[0].time).getMonth()));
  assert.ok(months.size >= 10, `covers ${[...months]}`);
  film.beats.forEach((index, k) => {
    if (!k || film.directions[index].leaving) return;
    assert.equal(film.stops[index].from.name, film.stops[film.beats[k - 1]].to.name);
  });
  const landings = film.beats.filter(i => film.directions[i].returning);
  assert.ok(landings.length >= 3, `${landings.length} landings at home`);
  assert.equal(landings.at(-1), film.beats.at(-1), "the year ends at home");
  for (const name of ["Edinburgh", "Manila", "Tokyo", "Seoul"]) assert.ok(film.labels.some(l => l.label === name), name);
});

test("the way home skips a side trip that came back to the same city", async () => {
  const day = 1440, delhi = [28.56, 77.1], dausa = [26.89, 76.33], far = [[25.25, 55.36], sgp, bkk, mnl, [35.77, 140.39], [37.46, 126.44]];
  const segments = far.flatMap((place, i) => [ride(blr, place, i * 40 * day, i * 40 * day + 700), ride(place, blr, (i * 40 + 5) * day, (i * 40 + 5) * day + 700)]);
  const t = 300 * day;
  segments.push(ride(blr, delhi, t, t + 170), ride(delhi, dausa, t + 2 * day, t + 2 * day + 240, "IN_BUS"),
    ride(dausa, delhi, t + 4 * day, t + 4 * day + 240, "IN_BUS"), ride(delhi, blr, t + 9 * day, t + 9 * day + 170));
  // Enough everyday travel that the film has to choose.
  for (let i = 0; i < 20; i++) segments.push(ride(blr, [12.78, 77.5], (10 + i) * day, (10 + i) * day + 60, "IN_BUS"), ride([12.78, 77.5], blr, (10 + i) * day + 600, (10 + i) * day + 660, "IN_BUS"));
  const trips = await parse(segments);
  for (const { points } of trips.flatMap(trip => trip.legs)) {
    for (const p of [points[0], points.at(-1)!]) p.country = p.lon > 70 && p.lon < 90 ? "IN" : "XX";
  }
  const film = planFilm(trips, [["Bengaluru", 77.59, 12.97], ["Delhi", 77.2, 28.6], ["Dausa", 76.33, 26.89]]);
  const scenes = film.beats.slice(-2).map(i => [film.stops[i].from.name, film.stops[i].to.name]);
  assert.deepEqual(scenes, [["Bengaluru", "Delhi"], ["Delhi", "Bengaluru"]]);
});
