import { JSONParser } from "@streamparser/json";
import { haversineKm, type LatLng } from "../geo";
import { REWIND_YEAR, YEAR_END, YEAR_START } from "./period";

type Sample = LatLng & { time: number; path?: number };
type Activity = { start: number; end: number; flight: boolean; points: Sample[] };
export type Vertex = Sample & { km: number; country?: string };
export type Leg = { points: Vertex[]; flight: boolean; km: number };
export type Trip = { start: number; end: number; km: number; legs: Leg[] };
type Row = Record<string, unknown>;
const minute = 60_000;
const gap = 45 * minute;

function object(value: unknown): Row {
  return value && typeof value === "object" ? value as Row : {};
}

function timestamp(value: unknown) {
  if (typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value))) {
    return new Date(Number(value)).getTime();
  }
  return typeof value === "string" ? Date.parse(value) : NaN;
}

function sample(value: unknown, time: number): Sample | null {
  // Filter before measuring or merging, including paths that cross New Year.
  if (!Number.isFinite(time) || time < YEAR_START || time >= YEAR_END) return null;
  const row = object(value);
  const text = row.latLng ?? row.point ?? row.placeLocation ?? value;
  let lat, lon;
  if (typeof text === "string") {
    const pair = text.replace(/^geo:/i, "").replaceAll("°", "").split(",");
    if (!pair[0]?.trim() || !pair[1]?.trim()) return null;
    lat = Number(pair[0]);
    lon = Number(pair[1]);
  } else {
    const a = row.latitudeE7 ?? row.latE7;
    const b = row.longitudeE7 ?? row.lngE7;
    if (typeof a !== "number" || typeof b !== "number") return null;
    lat = a / 1e7;
    lon = b / 1e7;
  }
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon, time } : null;
}

function collect(row: Row, activities: Activity[], paths: Sample[], raw: Sample[]) {
  if (row.latitudeE7 !== undefined) {
    const point = sample(row, timestamp(row.timestamp ?? row.timestampMs));
    if (point) raw.push(point);
    return;
  }
  const activity = object(row.activity ?? row.activitySegment);
  const duration = object(activity.duration);
  const start = timestamp(row.startTime ?? duration.startTimestamp ?? duration.startTimestampMs);
  const end = timestamp(row.endTime ?? duration.endTimestamp ?? duration.endTimestampMs);
  if (Array.isArray(row.timelinePath)) {
    const path = paths.length;
    for (const item of row.timelinePath) {
      const entry = object(item);
      const time = entry.time ?? entry.timestamp ?? entry.timestampMs;
      if (time == null && entry.durationMinutesOffsetFromStartTime == null) continue;
      const point = sample(entry, time == null
        ? start + Number(entry.durationMinutesOffsetFromStartTime) * minute
        : timestamp(time));
      if (point) {
        point.path = path;
        paths.push(point);
      }
    }
  }
  if (!(end > start) || end < YEAR_START || start >= YEAR_END || !(row.activity || row.activitySegment)) return;
  const mode = String(object(activity.topCandidate).type ?? activity.activityType ?? "");
  const points: Sample[] = [];
  const first = sample(activity.start ?? activity.startLocation, start);
  const last = sample(activity.end ?? activity.endLocation, end);
  if (first) points.push(first);
  const intermediate = object(activity.simplifiedRawPath).points ?? object(activity.waypointPath).waypoints;
  if (Array.isArray(intermediate)) {
    intermediate.forEach((item, index) => {
      const entry = object(item);
      const time = entry.timestamp ?? entry.timestampMs;
      // Old Takeout waypoints give only order within the activity.
      const point = sample(entry, time == null
        ? start + (end - start) * (index + 1) / (intermediate.length + 1)
        : timestamp(time));
      if (point && point.time >= start && point.time <= end) points.push(point);
    });
  }
  if (last) points.push(last);
  activities.push({ start, end, flight: /fly|flight|airplane/i.test(mode), points });
}

const byTime = (a: Sample, b: Sample) => a.time - b.time;

// Drop isolated spikes, but split at a sustained discontinuity instead of
// drawing a line between two unrelated stretches of GPS history.
function impossible(a: Sample, b: Sample) {
  return haversineKm(a, b) > 0.1 + 1300 * (b.time - a.time) / 3_600_000;
}

function clean(points: Sample[], continuous: boolean): Sample[][] {
  const runs: Sample[][] = [];
  let run: Sample[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const last = run.at(-1);
    if (last) {
      if (p.time === last.time) continue;
      if (impossible(last, p)) {
        const next = points[i + 1];
        if (next && !impossible(last, next)) continue;
        run = [];
      } else if (!continuous && (p.path !== last.path || (p.path === undefined && p.time - last.time >= gap))) {
        run = [];
      }
    }
    if (!run.length) runs.push(run);
    run.push(p);
  }
  return runs;
}

// Collapse dwell noise. Retain the measured arrival and departure separately
// so a stop contributes no mileage and its duration counts toward the merge gap.
function withoutStays(points: Sample[]) {
  const runs: Sample[][] = [];
  let begin = 0;
  for (let i = 0; i < points.length - 1; i++) {
    let j = i + 1;
    while (j < points.length && haversineKm(points[i], points[j]) <= 0.3) j++;
    if (points[j - 1].time - points[i].time >= 20 * minute) {
      if (i > begin) runs.push(points.slice(begin, i + 1));
      begin = j - 1;
      i = j - 1;
    }
  }
  if (begin < points.length - 1) runs.push(points.slice(begin));
  return runs;
}

// Iterative Douglas-Peucker in local km. Work in bounded blocks even on a
// multi-year trace, and keep the unsimplified cumulative haversine distances.
function simplify(points: Vertex[]) {
  const keep = new Uint8Array(points.length);
  const stack: number[] = [];
  for (let i = 0; i < points.length - 1; i += 512) {
    stack.push(i, Math.min(i + 512, points.length - 1));
  }
  while (stack.length) {
    const end = stack.pop()!;
    const start = stack.pop()!;
    keep[start] = keep[end] = 1;
    const a = points[start];
    const scale = 111.2 * Math.cos(a.lat * Math.PI / 180);
    const dx = deltaLongitude(points[end].lon, a.lon) * scale;
    const dy = (points[end].lat - a.lat) * 111.2;
    const length = dx * dx + dy * dy;
    let best = 0.02 ** 2;
    let pivot = -1;
    for (let j = start + 1; j < end; j++) {
      const x = deltaLongitude(points[j].lon, a.lon) * scale;
      const y = (points[j].lat - a.lat) * 111.2;
      const t = length ? Math.max(0, Math.min(1, (x * dx + y * dy) / length)) : 0;
      const d = (x - t * dx) ** 2 + (y - t * dy) ** 2;
      if (d > best) { best = d; pivot = j; }
    }
    if (pivot !== -1) stack.push(start, pivot, pivot, end);
  }
  return points.filter((_, i) => keep[i]);
}

function deltaLongitude(lon: number, origin: number) {
  return (lon - origin + 540) % 360 - 180;
}

const hours = (a: Sample, b: Sample) => (b.time - a.time) / 3_600_000;

// Timeline often misses a flight altogether, or loses it halfway, yet has
// clear fixes in both cities. Join those stops, never two passing glitches:
// each side must have recorded movement, with enough time to fly between them.
function fillGaps(legs: Leg[], fixes: Sample[]) {
  const result: Leg[] = [];
  const near = (a: Sample, b: Sample) => haversineKm(a, b) < 60;
  function stayed(at: Sample, direction: 1 | -1) {
    let i = direction === 1 ? fixes.findIndex(p => p.time >= at.time) : fixes.findLastIndex(p => p.time <= at.time);
    for (; i >= 0 && i < fixes.length && near(fixes[i], at); i += direction) {
      if (Math.abs(fixes[i].time - at.time) > 180 * minute) return true;
    }
    return false;
  }
  for (const next of legs) {
    const last = result.at(-1);
    const from = last?.points.at(-1), to = next.points[0];
    if (last && from && haversineKm(from, to) > 150 && to.time > from.time) {
      // Narrow the gap to the final fix at one end and the first at the other.
      let low = 0, high = fixes.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (fixes[middle].time <= from.time) low = middle + 1;
        else high = middle;
      }
      let left: Sample = from, reached: Sample = to;
      for (let i = low; i < fixes.length && fixes[i].time < to.time; i++) {
        if (near(fixes[i], to)) {
          reached = fixes[i];
          break;
        }
        if (near(fixes[i], from)) left = fixes[i];
      }
      const km = haversineKm(from, to);
      const flight = km > 400 || km / hours(left, reached) > 200;
      // Signal lost in the air: the recorded end was never a stop.
      const cutShort = flight && last.flight && left.time - from.time < 20 * minute && haversineKm(last.points[0], to) > 150;
      const joinedLate = flight && next.flight && !cutShort && to.time - reached.time < 20 * minute && haversineKm(from, next.points.at(-1)!) > 150;
      const start = cutShort ? last.points[0] : from, end = joinedLate ? next.points.at(-1)! : to;
      const length = haversineKm(start, end);
      const typical = (flight ? length / 800 + 0.5 : length / 60) * 3_600_000;
      const arrive = joinedLate ? end.time : reached.time;
      let depart = cutShort ? start.time : Math.max(left.time, arrive - typical);
      let possible = length / ((arrive - depart) / 3_600_000) <= 1100;
      // A stale fix can linger from before take-off. Allow for that only when
      // hours of fixes on both sides show these were real stays.
      if (!possible && stayed(left, -1) && stayed(reached, 1)) {
        depart = arrive - typical;
        possible = true;
      }
      if (possible) {
        if (cutShort) result.pop();
        result.push({
          flight, km: length,
          points: [{ lat: start.lat, lon: start.lon, time: depart, km: 0 }, { lat: end.lat, lon: end.lon, time: arrive, km: length }],
        });
        if (joinedLate) continue;
      }
    }
    result.push(next);
  }
  return result;
}

function reconstruct(activities: Activity[], paths: Sample[], raw: Sample[]) {
  const legs: Leg[] = [];
  function add(run: Sample[], flight: boolean) {
    if (run.length < 2) return;
    let km = 0;
    const points = run.map((p, i) => {
      if (i) km += haversineKm(run[i - 1], p);
      return { lat: p.lat, lon: p.lon, time: p.time, km };
    });
    if (km > 0) legs.push({ points: simplify(points), km, flight });
  }

  // Timeline paths often live in separate, overlapping records from the
  // activities they describe. Assign each fix once by its absolute timestamp.
  paths.sort(byTime);
  activities.sort((a, b) => a.start - b.start);
  function loose(points: Sample[]) {
    for (const run of clean(points, false)) {
      for (const movement of withoutStays(run)) add(movement, false);
    }
  }
  const fixes = [...paths, ...activities.flatMap(activity => activity.points)].sort(byTime);
  let index = 0;
  let previous: Activity | undefined;
  for (const activity of activities) {
    if (activity.start === previous?.start && activity.end === previous.end) continue;
    previous = activity;
    const from = index;
    while (index < paths.length && paths[index].time < activity.start) index++;
    if (index > from) loose(paths.slice(from, index));
    while (index < paths.length && paths[index].time <= activity.end) {
      activity.points.push(paths[index++]);
    }
    // Some flights are filed as a car or train ride. Nothing else is this fast.
    const [first, last] = [activity.points[0], activity.points.find(p => p.time === activity.end)];
    const km = first && last ? haversineKm(first, last) : 0;
    const speed = km ? km / hours(first, last!) : 0;
    const flight = activity.flight || (km > 400 && speed > 350);
    const runs = clean(activity.points.sort(byTime), true);
    // Stale fixes in the air can split a flight in two; trust its endpoints.
    if (flight && runs.length > 1 && km > 100 && speed < 1300) add([first, last!], true);
    else for (const run of runs) add(run, flight);
  }
  loose(paths.slice(index));
  if (!legs.length) {
    loose(raw.sort(byTime));
    fixes.push(...raw);
  }

  legs.sort((a, b) => a.points[0].time - b.points[0].time);
  const trips: Trip[] = [];
  for (const leg of fillGaps(legs, fixes)) {
    const start = leg.points[0].time;
    const end = leg.points.at(-1)!.time;
    const last = trips.at(-1);
    if (last && start - last.end < gap) {
      last.legs.push(leg);
      last.end = Math.max(last.end, end);
      last.km += leg.km;
    } else {
      trips.push({ start, end, km: leg.km, legs: [leg] });
    }
  }
  return trips.filter(trip => trip.km >= 5);
}

// Only messages created here are safe to display. Third-party parser errors
// can include the actual contents of a location record.
export class TimelineImportError extends Error {}

async function readBlock(file: Blob, start: number, end: number) {
  try {
    return new Uint8Array(await file.slice(start, end).arrayBuffer());
  } catch {
    throw new TimelineImportError("Couldn’t access the file. Save a local copy on this device and select it again.");
  }
}

function decoderFor(bytes: Uint8Array) {
  const [a, b] = bytes;
  if (a === 0x50 && b === 0x4b) {
    throw new TimelineImportError("This file is a ZIP archive. Unzip it and select the Timeline or Records JSON inside.");
  }
  if ((a === 0xff && b === 0xfe) || b === 0) return new TextDecoder("utf-16le");
  if ((a === 0xfe && b === 0xff) || a === 0) return new TextDecoder("utf-16be");
  return new TextDecoder();
}

// Some exports contain trailing commas or non-finite sensor readings. Handle
// only these tokens outside strings; never repair missing coordinates or an
// incomplete document. State spans blocks, including escaped quotes.
function createNormalizer() {
  let quoted = false, escaped = false, comma = false;
  let carry = "";
  return (block: string, final: boolean) => {
    const text = carry + block;
    carry = "";
    let start = 0, output = "";
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === '"') quoted = false;
        continue;
      }
      if (comma) {
        if (/\s/.test(c)) continue;
        if (c !== "}" && c !== "]") output += ",";
        comma = false;
        start = i;
      }
      if (c === '"') quoted = true;
      else if (c === ",") {
        output += text.slice(start, i);
        comma = true;
      } else if (c === "N" || c === "I" || c === "-") {
        // A minus may start an ordinary negative coordinate. Wait until we
        // can distinguish that from -Infinity before consuming it.
        if (!final && i + 10 > text.length) {
          carry = text.slice(i);
          return output + text.slice(start, i);
        }
        const token = c === "N" ? "NaN" : c === "-" ? "-Infinity" : "Infinity";
        if (text.startsWith(token, i) && /[\s,}\]]/.test(text[i + token.length] ?? "")) {
          output += text.slice(start, i) + "null";
          i += token.length - 1;
          start = i + 1;
        }
      }
    }
    return output + (comma ? (final ? "," : "") : text.slice(start));
  };
}

export async function readTimeline(
  file: Blob,
  progress?: (percent: number) => void,
  onPartial?: () => void,
) {
  const activities: Activity[] = [];
  const paths: Sample[] = [];
  const raw: Sample[] = [];
  const normalize = createNormalizer();
  let decoder: TextDecoder | undefined;
  let parser: JSONParser | undefined;
  let percent = 0;
  // Bounded slices also work for file providers that can't stream a File
  // in a worker. TextDecoder preserves partial multibyte characters.
  const blockSize = 1024 * 1024;
  for (let offset = 0; offset < file.size; offset += blockSize) {
    const bytes = await readBlock(file, offset, offset + blockSize);
    if (!bytes.length) throw new TimelineImportError("The file stopped reading. Save a local copy and try again.");
    decoder ??= decoderFor(bytes);
    const final = offset + bytes.length === file.size;
    let text = decoder.decode(bytes, { stream: !final });
    if (!parser) {
      text = text.trimStart();
      if (!text) continue;
      if (!text.startsWith("[") && !text.startsWith("{")) {
        throw new TimelineImportError("This isn’t a JSON export. Choose Timeline.json, location-history.json or Records.json.");
      }
      parser = new JSONParser({
        paths: text.startsWith("[") ? ["$.*"] : ["$.semanticSegments.*", "$.locations.*", "$.timelineObjects.*"],
        keepStack: false,
      });
      parser.onValue = ({ value }) => collect(object(value), activities, paths, raw);
    }
    try {
      parser.write(normalize(text, final));
    } catch (error) {
      if (error instanceof RangeError) throw error;
      const where = Math.floor(offset / file.size * 100);
      throw new TimelineImportError(`Invalid JSON in the block starting at ${where}%. Export Timeline again and wait for the download to finish.`);
    }
    const next = Math.floor((offset + bytes.length) * 100 / file.size);
    if (percent !== next) progress?.(next);
    percent = next;
  }
  if (!parser) throw new TimelineImportError("The file is empty. Download your Timeline again.");
  // onValue emits only closed records. A missing final bracket or a partial
  // last record doesn't invalidate the fixes already collected. Never close
  // an unfinished record ourselves or continue past a syntax error.
  const trips = reconstruct(activities, paths, raw);
  if (!parser.isEnded) {
    if (!trips.length) {
      throw new TimelineImportError(`The file ends before there are enough complete records for a 5 km trip in ${REWIND_YEAR}. Try a fresh Timeline export.`);
    }
    onPartial?.();
  }
  return trips;
}
