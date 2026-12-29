import {
  add, blendViews, createCamera, cross, dot, normalize, unit,
  type Camera, type Vec, type View,
} from "./camera";
import { createFlag } from "./flag";
import { cruiseHeight, curvedVertices } from "./flight";
import { createGlobe, RELIEF, TILE_COLS, TILE_ROWS, type GlobeTextures } from "./globe";
import { highlights, type Place } from "./highlights";
import { homeBadge } from "./home";
import type { Trip } from "./timeline";

export const DURATION = 30;
export const INTRO = 4.5;
export const TRAVEL = 22;
export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;
const FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';
const ORBIT = 4.15;
const palette = ["#ffb52e", "#3cc4ff", "#a98bff", "#ff4f7b", "#a6ee3f", "#34dfb6", "#ff8a3d"];
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" });
const clamp = (t: number) => Math.min(1, Math.max(0, t));
const ease = (t: number) => clamp(t) ** 2 * (3 - 2 * clamp(t));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const degrees = (angle: number) => angle * Math.PI / 180;

type Fix = { v: Vec; km: number; time: number };
type Track = {
  points: Fix[]; color: string; trip: number; flight: boolean;
  start: number; end: number; offset: number; km: number; span: number; bearing: number;
};
type Stop = { at: Vec; label: string; home: boolean; from: number; until: number };
export type Atlas = GlobeTextures & { places: Place[]; flags?: CanvasImageSource };

// Compass direction of the first step from one place towards another.
function bearing(from: Vec, to: Vec) {
  const up = normalize(from), way = add(to, from, -1);
  const east = normalize([-up[1], up[0], 0]);
  return Math.atan2(dot(way, east), dot(way, cross(up, east)));
}

// Flights between the same two airports share one great circle. Fan repeats
// out to either side, in the drawing only, so each stays visible.
function sidestep(from: { lon: number; lat: number }, to: { lon: number; lat: number }, repeats: Map<string, number>) {
  const [a, b] = [from, to].map(({ lon, lat }) => ({ id: `${Math.round(lon * 2)},${Math.round(lat * 2)}`, v: unit(lon, lat) }))
    .sort((p, q) => p.id < q.id ? -1 : 1);
  const key = `${a.id}/${b.id}`;
  const count = repeats.get(key) ?? 0;
  repeats.set(key, count + 1);
  const lane = [0, 1, -1, 2, -2][count % 5];
  if (!lane) return null;
  return add([0, 0, 0], normalize(cross(a.v, b.v)), lane * 0.055 * Math.hypot(...add(a.v, b.v, -1)));
}

export function planFilm(trips: Trip[], index: Place[] = []) {
  // Drop transliteration macrons (Kārkala, Tōkyō); keep other accents.
  const places = index.map(([name, lon, lat]): Place => [name.normalize("NFD").replace(/\u0304/g, "").normalize("NFC"), lon, lat]);
  const weight = trips.reduce((sum, t) => sum + t.km ** 0.6, 0);
  // Pause at each arrival, but never spend over a fifth of the film waiting.
  const hold = Math.min(0.6, TRAVEL * 0.2 / trips.length);
  const moving = TRAVEL - hold * trips.length;
  const tracks: Track[] = [];
  const repeats = new Map<string, number>();
  let offset = 0, start = 0, longest = 0;
  for (const [trip, t] of trips.entries()) {
    longest = Math.max(longest, t.km);
    const seconds = moving * t.km ** 0.6 / weight;
    for (const leg of t.legs) {
      const end = start + seconds * leg.km / t.km;
      const bow = leg.flight ? sidestep(leg.points[0], leg.points.at(-1)!, repeats) : null;
      const points = curvedVertices(leg.points, leg.flight).map(({ lon, lat, time, km }) => {
        const v = unit(lon, lat, 1 + (leg.flight ? cruiseHeight(km / leg.km, leg.km) : 0));
        return { v: bow && km && km < leg.km ? add(v, bow, Math.sin(Math.PI * km / leg.km)) : v, time, km };
      });
      const first = points[0].v;
      const span = points.reduce((far, p) => Math.max(far, Math.hypot(...add(p.v, first, -1))), 0);
      tracks.push({ trip, points, color: palette[trip % palette.length], flight: leg.flight, start, end, offset, km: leg.km, span, bearing: bearing(first, points.at(-1)!.v) });
      start = end;
      offset += leg.km;
    }
    start += hold;
  }
  const summary = highlights(trips, places);
  const first = new Date(trips[0].start).getFullYear();
  const last = new Date(trips.at(-1)!.end).getFullYear();
  const film = {
    ...summary, tracks, km: offset, count: trips.length, longest,
    years: first === last ? String(first) : `${first}–${last}`,
    start: tracks[0].points[0].v,
    trips: trips.map(({ start, end, legs }, i) => {
      const own = tracks.filter(track => track.trip === i);
      return {
        start, end, color: own[0].color, from: own[0].start, until: own.at(-1)!.end, offset: own[0].offset,
        flight: legs.some(leg => leg.flight),
      };
    }),
  };
  return { ...film, labels: planLabels(film), overview: planOverview(tracks) };
}

export type Film = ReturnType<typeof planFilm>;

// Name the stops of the current trip, and only for as long as it lasts.
function planLabels(film: ReturnType<typeof highlights> & { tracks: Track[] }) {
  const homeLabel = homeBadge(film.home?.country).label;
  const homeAt = film.home && unit(film.home.lon, film.home.lat);
  const labels: Stop[] = [];
  film.tracks.forEach((track, i) => {
    const { leaving, returning } = film.directions[i];
    const { from, to } = film.stops[i];
    for (const [stop, home, at] of [
      [from, leaving, track.points[0].v], [to, returning, track.points.at(-1)!.v],
    ] as const) {
      const label = home ? homeLabel : stop.name;
      if (!label) continue;
      const window = { from: track.start - 0.3, until: track.end + 0.45 };
      const last = labels.findLast(other => other.label === label);
      // Carry a label through consecutive legs instead of blinking.
      if (last && window.from <= last.until + 0.4) last.until = Math.max(last.until, window.until);
      else labels.push({ label, home, at: home && homeAt ? homeAt : at, ...window });
    }
  });
  return labels;
}

// Step back until every route fits between the headline and the statistics.
function planOverview(tracks: Track[]): View {
  const points = tracks.flatMap(track => {
    const every = Math.max(1, Math.floor(track.points.length / 24));
    return track.points.filter((_, i) => i % every === 0 || i === track.points.length - 1).map(p => p.v);
  });
  let target = normalize(points.reduce((sum, v) => add(sum, v), [0, 0, 0] as Vec));
  const gap = (v: Vec) => Math.hypot(...add(v, target, -1));
  for (let i = 0; i < 80; i++) {
    const far = points.reduce((a, b) => gap(b) > gap(a) ? b : a);
    target = normalize(add(target, add(far, target, -1), 0.5 / (i + 2)));
  }
  let view: View = { target, dist: 0.34, pitch: degrees(42) };
  for (; view.dist < 3.6; view = { target, dist: view.dist * 1.05, pitch: degrees(Math.max(8, 42 - (view.dist - 0.34) * 14)) }) {
    const camera = createCamera(view);
    if (points.every(v => {
      const p = camera.project(v);
      return p.visible && p.x > 90 && p.x < 990 && p.y > 600 && p.y < 1330;
    })) break;
  }
  return view;
}

export function position(film: { tracks: Track[] }, time: number) {
  let lo = 0, hi = film.tracks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (film.tracks[mid].start <= time) lo = mid;
    else hi = mid - 1;
  }
  const track = film.tracks[lo];
  const { points } = track;
  const elapsed = clamp((time - track.start) / (track.end - track.start));
  // Ease out of the airport and slow down on approach. The odometer and
  // date sample this same clock, so neither gets ahead of the aircraft.
  const progress = track.flight ? elapsed - 0.11 * Math.sin(2 * Math.PI * elapsed) : elapsed;
  const km = points.at(-1)!.km * progress;
  let i = 1, j = points.length - 1;
  while (i < j) {
    const mid = (i + j) >> 1;
    if (points[mid].km < km) i = mid + 1;
    else j = mid;
  }
  const a = points[i - 1], b = points[i];
  const t = clamp((km - a.km) / (b.km - a.km || 1));
  return {
    index: lo, point: i, progress, v: add(a.v, add(b.v, a.v, -1), t),
    heading: normalize(add(b.v, a.v, -1)), km: track.offset + km, date: mix(a.time, b.time, t),
  };
}

// Hug the ground on road trips; on flights drop beside the jet, so its curtain
// of light fills the frame, and rise with the length of the journey.
function shot(film: Film, time: number) {
  const head = position(film, time);
  const { span, flight, bearing } = film.tracks[head.index];
  // Turn part of the way towards the route. East and west swing the most;
  // north and south stay put, so the camera never whips through a half turn.
  const heading = Math.sin(bearing) * (flight ? 36 : 40);
  if (!flight) return { v: head.v, zoom: Math.log(Math.min(0.5, Math.max(0.23, span * 1.35))), pitch: 50, heading };
  const high = Math.min(1.05, Math.max(0.36, span * 1.1));
  const climb = Math.sin(Math.PI * head.progress) ** 0.8;
  return { v: head.v, zoom: mix(Math.log(0.25), Math.log(high), climb), pitch: 50 + 5 * climb, heading };
}

export function viewAt(film: Film, time: number): View {
  // A wide, weighted window turns abrupt turns and short trips into one glide.
  const target: Vec = [0, 0, 0];
  let zoom = 0, pitch = 0, total = 0, heading = 0, turns = 0;
  for (let i = -20; i <= 20; i++) {
    const s = shot(film, clamp((time + i * 0.07) / TRAVEL) * TRAVEL);
    const slow = Math.cos(i / 21 * Math.PI / 2) ** 2;
    heading += s.heading * slow;
    turns += slow;
    if (Math.abs(i) > 12) continue;
    const weight = Math.cos(i / 13 * Math.PI / 2) ** 2;
    for (let k = 0; k < 3; k++) target[k] += s.v[k] * weight;
    zoom += s.zoom * weight;
    pitch += s.pitch * weight;
    total += weight;
  }
  return {
    target: normalize(target), dist: Math.exp(zoom / total), pitch: degrees(pitch / total),
    heading: degrees(heading / turns + 9 * Math.sin(time * 0.45)),
  };
}

function spin(v: Vec, angle: number, lat = 1): Vec {
  const c = Math.cos(angle), s = Math.sin(angle);
  return normalize([v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2] * lat]);
}

function introView(start: Vec, seconds: number): View {
  const settle = (1 - clamp(seconds / 3.6)) ** 1.6;
  return { target: spin(start, degrees(-74) * settle, 0.5), dist: ORBIT - 0.7 * ease(seconds / 1.9), pitch: degrees(4) };
}

export function filmView(film: Film, seconds: number): View {
  const time = seconds - INTRO;
  const dive = ease((seconds - 1.35) / 2.85);
  if (dive < 1) return blendViews(introView(film.start, seconds), viewAt(film, time), dive);
  const back = ease((time - TRAVEL - 0.15) / 1.55);
  if (!back) return viewAt(film, time);
  const drift = degrees(2.5) * ease((time - TRAVEL - 0.8) / 2.7);
  return blendViews(viewAt(film, time), { ...film.overview, heading: drift }, back);
}

type Context = CanvasRenderingContext2D;

function disc(ctx: Context, x: number, y: number, radius: number, color: string) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function text(ctx: Context, value: string, x: number, y: number, size: number, weight = 700, color = "#fff", max = 980) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.fillText(value, x, y, max);
}

function titleStyle(ctx: Context) {
  ctx.textAlign = "center";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 5;
  ctx.shadowColor = "#000a";
}

// The title holds through the first half of the dive, then rushes past the
// lens: larger, softer and gone.
function introTitle(ctx: Context, year: string, seconds: number) {
  const show = ease((seconds - 0.4) / 0.4);
  const rush = clamp((seconds - 2.55) / 0.65);
  if (!show || rush === 1) return;
  ctx.save();
  titleStyle(ctx);
  ctx.translate(540, 940);
  ctx.scale(1 + 0.5 * rush ** 2, 1 + 0.5 * rush ** 2);
  if (rush) ctx.filter = `blur(${(rush ** 1.5 * 16 * ctx.canvas.width / WIDTH).toFixed(2)}px)`;
  ctx.globalAlpha = show * (1 - ease(rush));
  text(ctx, year, 0, 76 + 24 * (1 - show), 300, 800);
  ctx.globalAlpha *= ease((seconds - 0.55) / 0.4);
  text(ctx, "My year in motion", 0, 166 + 24 * (1 - show), 66, 600);
  ctx.restore();
}

export function createIntro(textures: GlobeTextures, year: string, longitude = 78, latitude = 22) {
  const globe = createGlobe(textures);
  const start = unit(longitude, latitude);
  return Object.assign((ctx: Context, seconds: number) => {
    ctx.save();
    ctx.scale(ctx.canvas.width / WIDTH, ctx.canvas.height / HEIGHT);
    globe.terrain(ctx, createCamera(introView(start, seconds)), ease(seconds / 0.3));
    introTitle(ctx, year, seconds);
    ctx.restore();
  }, { dispose: globe.dispose });
}

// A flight can cover dozens of km per frame. Roll continuously between
// distance samples over 7–8 frames, with no dwell between consecutive rolls.
export function counterFrame(film: Film, time: number) {
  const ticksPerSecond = 4;
  const tick = Math.min(TRAVEL, Math.max(0, time)) * ticksPerSecond;
  const start = Math.floor(tick);
  return {
    from: number.format(position(film, start / ticksPerSecond).km),
    to: number.format(position(film, (start + 1) / ticksPerSecond).km),
    progress: tick - start,
  };
}

// Digits slide through a window with a hard edge, like a real odometer.
function counter(ctx: Context, film: Film, time: number) {
  const { from, to, progress } = counterFrame(film, time);
  const previous = from.padStart(to.length);
  const width = (char: string) => char === "," ? 44 : 101;
  const total = (value: string) => [...value].reduce((sum, char) => sum + width(char), 0);
  const span = mix(total(from), total(to), ease(progress));
  ctx.save();
  ctx.translate(540, 414);
  const scale = Math.min(1, 930 / (span + 130));
  ctx.scale(scale, scale);
  let right = (span - 128) / 2;
  text(ctx, "km", right + 74, 0, 94);
  ctx.beginPath();
  ctx.rect(-560, -164, 1120, 178);
  ctx.clip();
  for (let i = to.length - 1; i >= 0; i--) {
    const x = right - width(to[i]) / 2;
    if (previous[i] === to[i]) {
      text(ctx, to[i], x, 0, 204, 800);
    } else {
      // The units wheel never stops. Higher places hold still so the figure
      // stays readable, then flip together just before the next sample.
      const roll = i === to.length - 1 ? progress : ease((progress - 0.6) / 0.4);
      if (previous[i] !== " ") text(ctx, previous[i], x, -190 * roll, 204, 800);
      text(ctx, to[i], x, 190 * (1 - roll), 204, 800);
    }
    right -= width(to[i]);
  }
  ctx.restore();
}

export function calendarPosition(timestamp: number) {
  const day = new Date(timestamp);
  const year = day.getFullYear(), month = day.getMonth();
  const start = new Date(year, month, 1).getTime();
  const end = new Date(year, month + 1, 1).getTime();
  return month + (timestamp - start) / (end - start);
}

// Draw the arrows, since the typeface has none and fallbacks look too light.
function routeCaption(ctx: Context, label: string, y: number) {
  const stops = label.split(" → ");
  const gap = 84;
  ctx.save();
  ctx.font = `700 62px ${FONT}`;
  const widths = stops.map(stop => ctx.measureText(stop).width);
  const total = widths.reduce((a, b) => a + b, 0) + gap * (stops.length - 1);
  const scale = Math.min(1, 960 / total);
  ctx.translate(540, y);
  ctx.scale(scale, scale);
  let x = -total / 2;
  stops.forEach((stop, i) => {
    text(ctx, stop, x + widths[i] / 2, 0, 62, 700, "#fff", 2000);
    x += widths[i] + gap;
    if (i === stops.length - 1) return;
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 6;
    ctx.lineJoin = "miter";
    ctx.beginPath();
    ctx.moveTo(x - gap + 18, -21);
    ctx.lineTo(x - 21, -21);
    ctx.moveTo(x - 35, -36);
    ctx.lineTo(x - 19, -21);
    ctx.lineTo(x - 35, -6);
    ctx.stroke();
  });
  ctx.restore();
}

// The rail runs from the first month travelled to December, and fills with
// the colour of whichever trip came last.
function calendar(ctx: Context, film: Film, playhead: number) {
  const left = 111, right = 969, y = 1571;
  const first = Math.min(9, Math.floor(calendarPosition(film.trips[0].start)));
  const step = (right - left) / (12 - first);
  const at = (timestamp: number) => left + Math.max(0, calendarPosition(timestamp) - first) * step;
  const now = at(playhead);
  ctx.save();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = "#ffffff45";
  ctx.beginPath();
  ctx.roundRect(left, y - 4, right - left, 8, 4);
  ctx.fill();
  film.trips.forEach((trip, i) => {
    const x = at(trip.start);
    const end = Math.min(now, i + 1 < film.trips.length ? at(film.trips[i + 1].start) : now);
    if (end <= x) return;
    ctx.fillStyle = trip.color;
    ctx.fillRect(x, y - 4, end - x + 0.5, 8);
  });
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.roundRect(now - 3, y - 14, 6, 28, 3);
  ctx.fill();
  months.slice(first).forEach((name, i) => text(ctx, name, left + (i + 0.5) * step, y + 45, 31, 600, "#ffffffd9", step));
  ctx.restore();
}

function glow(ctx: Context, x: number, y: number, radius: number, color: string, alpha: number) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha *= alpha;
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, color);
  light.addColorStop(0.25, color + "80");
  light.addColorStop(0.55, color + "24");
  light.addColorStop(1, color + "00");
  ctx.fillStyle = light;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  ctx.restore();
}

type Dot = { x: number; y: number };

// Project a route, splitting it wherever it passes behind the horizon.
function runs(points: Vec[], camera: Camera) {
  const result: Dot[][] = [];
  let run: Dot[] | null = null, last: Dot | null = null;
  points.forEach((v, i) => {
    const p = camera.project(v);
    if (!p.visible) return void (run = null);
    if (!run) result.push(run = []);
    else if (i < points.length - 1 && last && Math.hypot(p.x - last.x, p.y - last.y) < 1.5) return;
    run.push(p);
    last = p;
  });
  return result.filter(r => r.length > 1 && r.some(p => p.x > -80 && p.x < WIDTH + 80 && p.y > -80 && p.y < HEIGHT + 80));
}

function neon(ctx: Context, paths: Dot[][], color: string, strength: number, width: number) {
  if (!paths.length) return;
  ctx.save();
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  for (const path of paths) path.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  ctx.globalCompositeOperation = "lighter";
  const alpha = ctx.globalAlpha;
  ctx.strokeStyle = color;
  for (const [size, opacity] of [[34, 0.06], [20, 0.12], [11, 0.26]]) {
    ctx.globalAlpha = alpha * opacity * strength;
    ctx.lineWidth = size * width;
    ctx.stroke();
  }
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = alpha * mix(0.5, 1, strength);
  ctx.lineWidth = 5.5 * width;
  ctx.stroke();
  ctx.globalAlpha = alpha * 0.55 * strength;
  ctx.lineWidth = 2 * width;
  ctx.strokeStyle = "#fff";
  ctx.stroke();
  ctx.restore();
}

// The last stretch behind the traveller burns white-hot and thins with distance.
function comet(ctx: Context, path: Dot[], strength: number) {
  const reach = 300;
  ctx.save();
  ctx.lineCap = "round";
  ctx.globalCompositeOperation = "lighter";
  const alpha = ctx.globalAlpha;
  let gone = 0;
  for (let i = path.length - 1; i > 0 && gone < reach; i--) {
    const a = path[i], b = path[i - 1];
    const length = Math.hypot(a.x - b.x, a.y - b.y);
    const pieces = Math.max(1, Math.ceil(length / 12));
    for (let k = 0; k < pieces && gone < reach; k++) {
      const heat = (1 - gone / reach) ** 1.6;
      ctx.beginPath();
      ctx.moveTo(mix(a.x, b.x, k / pieces), mix(a.y, b.y, k / pieces));
      ctx.lineTo(mix(a.x, b.x, (k + 1) / pieces), mix(a.y, b.y, (k + 1) / pieces));
      ctx.strokeStyle = "#fff";
      ctx.globalAlpha = alpha * heat * 0.75 * strength;
      ctx.lineWidth = 3 + 5 * heat;
      ctx.stroke();
      gone += length / pieces;
    }
  }
  ctx.restore();
}

function ember(ctx: Context, p: Dot, color: string, alpha: number) {
  glow(ctx, p.x, p.y, 96, color, alpha);
  glow(ctx, p.x, p.y, 44, "#ffffff", alpha);
  ctx.save();
  ctx.globalAlpha *= alpha;
  disc(ctx, p.x, p.y, 11, "#fff");
  ctx.restore();
}

// A curtain of light hangs from the flight path to the ground below it.
function curtain(ctx: Context, path: Vec[], camera: Camera, color: string, strength: number) {
  if (strength <= 0) return;
  ctx.save();
  const alpha = ctx.globalAlpha;
  let above = camera.project(path[0]), below = camera.project(normalize(path[0]));
  for (let i = 1; i < path.length; i++) {
    const top = camera.project(path[i]), foot = camera.project(normalize(path[i]));
    const quad = [above, top, foot, below];
    above = top;
    below = foot;
    if (!quad.every(p => p.visible) || quad.every(p => p.x < 0) || quad.every(p => p.x > WIDTH)
      || quad.every(p => p.y < 0) || quad.every(p => p.y > HEIGHT)) continue;
    const middle = (quad[0].x + quad[1].x) / 2, high = (quad[0].y + quad[1].y) / 2;
    const fall = ctx.createLinearGradient(middle, high, (quad[2].x + quad[3].x) / 2, (quad[2].y + quad[3].y) / 2);
    fall.addColorStop(0, color + "b0");
    fall.addColorStop(0.35, color + "70");
    fall.addColorStop(1, color + "26");
    ctx.fillStyle = fall;
    // Alternate the panels, with a slower wave across them, for the pleats.
    ctx.globalAlpha = alpha * strength * (i % 2 ? 0.92 : 0.66) * (0.86 + 0.14 * Math.sin(i * 0.7));
    ctx.beginPath();
    quad.forEach((p, k) => k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.fill();
  }
  ctx.restore();
}

// Rings lie flat on the ground, so they turn into ellipses with the camera.
function ripples(ctx: Context, at: Vec, camera: Camera, color: string, age: number) {
  if (age <= 0 || age >= 1.5) return;
  const up = normalize(at);
  const east = normalize(cross(Math.abs(up[2]) > 0.99 ? [1, 0, 0] : [0, 0, 1], up)), north = cross(up, east);
  const reach = 215 / camera.project(at).scale;
  ctx.save();
  ctx.strokeStyle = color;
  const alpha = ctx.globalAlpha;
  for (let ring = 0; ring < 3; ring++) {
    const t = clamp((age - ring * 0.16) / 1.15);
    if (!t || t === 1) continue;
    const radius = reach * (1 - (1 - t) ** 2.4) * (1 - ring * 0.13);
    ctx.beginPath();
    let open = false;
    for (let i = 0; i <= 72; i++) {
      const angle = i / 72 * Math.PI * 2;
      const p = camera.project(add(add(at, east, Math.cos(angle) * radius), north, Math.sin(angle) * radius));
      if (open) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
      open = true;
    }
    for (const [size, opacity] of [[15, 0.2], [5.5, 0.9]]) {
      ctx.lineWidth = size;
      ctx.globalAlpha = alpha * opacity * (1 - t) ** 0.9;
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function destinationSummary(film: Film) {
  const { destinationCount: count, countriesAbroad: abroad } = film;
  const destinations = `${count} ${count === 1 ? "destination" : "destinations"}`;
  return abroad ? `${destinations} · ${abroad} ${abroad === 1 ? "country" : "countries"} abroad` : destinations;
}

function placeLabel(ctx: Context, p: Dot, stop: { label: string; home: boolean }, flag: ReturnType<typeof createFlag>, time: number, alpha: number) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = "#ffffffc0";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(p.x, p.y - 8);
  ctx.lineTo(p.x, p.y - 62);
  ctx.stroke();
  titleStyle(ctx);
  ctx.shadowBlur = 9;
  ctx.shadowOffsetY = 2;
  ctx.font = `700 42px ${FONT}`;
  const room = stop.home && flag ? 58 : 0;
  const half = (ctx.measureText(stop.label).width + room) / 2;
  const x = Math.min(WIDTH - half - 24, Math.max(half + 24, p.x));
  text(ctx, stop.label, x + room / 2, p.y - 74, 42);
  if (room) ctx.drawImage(flag!.frame(time), x - half, p.y - 111, 48, 45);
  ctx.restore();
}

function statistics(ctx: Context, film: Film, alpha: number) {
  if (!alpha) return;
  const flights = film.tracks.filter(track => track.flight).length;
  const stats: [number, string, string][] = [[film.count, "trip", "trips"]];
  if (flights) stats.push([flights, "flight", "flights"]);
  if (film.countriesAbroad) stats.push([film.countriesAbroad, "country abroad", "countries abroad"]);
  else if (film.destinationCount) stats.push([film.destinationCount, "place", "places"]);
  ctx.save();
  titleStyle(ctx);
  stats.forEach(([value, one, many], i) => {
    const x = 540 + (i - (stats.length - 1) / 2) * 250;
    const show = clamp(alpha * 1.5 - i * 0.2);
    ctx.globalAlpha = show;
    text(ctx, number.format(value), x, 1478 + 20 * (1 - show), 116, 800);
    text(ctx, value === 1 ? one : many, x, 1528 + 20 * (1 - show), 44, 600);
  });
  ctx.restore();
}

// Tiles near the route, closest first. The camera looks north towards the
// horizon, so terrain ahead of each stop matters more than behind it.
export function routeTiles(film: Film, limit: number) {
  const score = new Map<number, number>();
  for (const track of film.tracks) {
    const every = Math.max(1, Math.floor(track.points.length / 12));
    track.points.forEach((p, i) => {
      const end = i === 0 || i === track.points.length - 1;
      if (!end && (track.flight || i % every)) return;
      const lon = Math.atan2(p.v[1], p.v[0]) * 180 / Math.PI;
      const lat = Math.asin(clamp(p.v[2] / Math.hypot(...p.v) * 0.5 + 0.5) * 2 - 1) * 180 / Math.PI;
      const stretch = 1 / Math.max(0.3, Math.cos(degrees(lat)));
      for (const [dx, dy, weight] of [[0, 0, 8], [0, 9, 4], [-8, 5, 3], [8, 5, 3], [-7, -5, 2], [7, -5, 2], [0, -8, 2], [-11, 14, 1], [11, 14, 1]]) {
        const col = Math.floor(((lon + dx * stretch + 540) % 360) / 360 * TILE_COLS);
        const row = Math.min(TILE_ROWS - 1, Math.max(0, Math.floor((90 - lat - dy) / 180 * TILE_ROWS)));
        const index = row * TILE_COLS + col;
        score.set(index, (score.get(index) ?? 0) + weight);
      }
    });
  }
  return [...score].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([index]) => index);
}

// Rest ground routes on the exaggerated terrain, not inside the mountains.
function terrainHeight(image: TexImageSource) {
  const canvas = document.createElement("canvas");
  const width = canvas.width = 2048, height = canvas.height = 1024;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image as CanvasImageSource, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  return (v: Vec) => {
    const x = Math.floor((Math.atan2(v[1], v[0]) / (2 * Math.PI) + 0.5) * width) % width;
    const y = Math.min(height - 1, Math.floor((0.5 - Math.asin(clamp(v[2] * 0.5 + 0.5) * 2 - 1) / Math.PI) * height));
    return data[(y * width + x) * 4] / 255 * RELIEF;
  };
}

// Preview and export use the same deterministic clock, so seeking, playing
// and encoding all show the same moment at the same time.
export function createRenderer(film: Film, atlas: Atlas) {
  const globe = createGlobe(atlas);
  const heightAt = terrainHeight(atlas.height);
  const rest = (v: Vec) => add([0, 0, 0], v, 1.0004 + heightAt(normalize(v)));
  const routes = film.tracks.map(track => track.points.map(p => rest(p.v)));
  const badge = homeBadge(film.home?.country);
  const flag = createFlag(atlas.flags, badge.flag);
  // Many overlapping trips add up to white; dim older ones on busy years.
  const density = Math.min(1, Math.sqrt(16 / film.tracks.length));

  // Choose the closing labels once, from the final framing, so they don't
  // swap places while the camera is still moving.
  const closing: Stop[] = [];
  const wide = createCamera(film.overview);
  for (const stop of [...film.labels].sort((a, b) => Number(b.home) - Number(a.home))) {
    const p = wide.project(rest(stop.at));
    if (closing.length === 9 || closing.some(other => {
      const q = wide.project(rest(other.at));
      return other.label === stop.label || (Math.abs(p.x - q.x) < 170 && Math.abs(p.y - q.y) < 62);
    })) continue;
    closing.push(stop);
  }

  // Average a few moments of a fast move, like a camera shutter would.
  function terrain(ctx: Context, camera: Camera, seconds: number) {
    const shutter = 0.6 / FPS;
    const from = createCamera(filmView(film, seconds - shutter));
    const probe = normalize(add(camera.eye, camera.forward, 1.05 * camera.altitude + 0.1));
    const shift = Math.max(...[probe, normalize(add(probe, camera.right, camera.altitude * 0.25)), normalize(add(probe, camera.right, -camera.altitude * 0.25))].map(v => {
      const a = camera.project(v), b = from.project(v);
      return Math.hypot(a.x - b.x, a.y - b.y);
    }));
    const samples = Math.min(ctx.canvas.width >= WIDTH ? 8 : 4, Math.max(1, Math.ceil(shift / 3.5)));
    const fade = ease(seconds / 0.3);
    for (let i = 0; i < samples; i++) {
      ctx.globalAlpha = 1 / (i + 1);
      globe.terrain(ctx, i ? createCamera(filmView(film, seconds - shutter * i / samples)) : camera, fade);
    }
    ctx.globalAlpha = 1;
  }

  return Object.assign((ctx: Context, seconds: number) => {
    const time = seconds - INTRO;
    const camera = createCamera(filmView(film, seconds));
    ctx.save();
    ctx.scale(ctx.canvas.width / WIDTH, ctx.canvas.height / HEIGHT);
    terrain(ctx, camera, seconds);

    const head = position(film, time);
    const track = film.tracks[head.index];
    const trip = film.trips[track.trip];
    const hud = ease((time + 0.3) / 0.45);
    const arrived = ease((time + 0.7) / 0.4);
    const finish = ease((time - TRAVEL - 0.1) / 0.6);
    // Shade the type at top and bottom, but leave the journey clear.
    if (hud) {
      const shade = ctx.createLinearGradient(0, 0, 0, HEIGHT);
      for (const [stop, opacity] of [[0, 0.62], [0.2, 0.42], [0.34, 0], [0.62, 0], [0.76, 0.42], [1, 0.72]]) {
        shade.addColorStop(stop, `rgba(5,12,20,${opacity * hud})`);
      }
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
    introTitle(ctx, film.years, seconds);

    // Thin the lines as the camera pulls back, so the map stays legible.
    const width = mix(1, 0.72, ease((camera.altitude - 0.6) / 1.6));
    if (arrived) {
      ctx.globalAlpha = arrived;
      const tip = track.flight ? head.v : rest(head.v);
      const line = [...routes[head.index].slice(0, head.point), tip];
      for (let i = 0; i < head.index; i++) {
        const old = film.tracks[i];
        // The curtain of a finished flight lingers, then thins to its path.
        if (old.flight) curtain(ctx, routes[i], camera, old.color, 1 - ease((time - old.end) / 1.6));
      }
      for (let i = 0; i < head.index; i++) {
        const recent = 1 - ease((time - film.tracks[i].end) / 2);
        neon(ctx, runs(routes[i], camera), film.tracks[i].color, Math.max(mix(0.45, 0.85, finish) * density, recent), width);
      }
      const settled = ease((time - track.end - 0.2) / 1.4);
      if (track.flight && time >= 0) curtain(ctx, line, camera, track.color, 1 - 0.75 * settled);
      const live = runs(line, camera);
      if (time >= 0) neon(ctx, live, track.color, 1, width);

      film.tracks.forEach((leg, i) => {
        if (i > head.index) return;
        const starts = i === 0 || film.tracks[i - 1].trip !== leg.trip;
        if (starts) ripples(ctx, routes[i][0], camera, leg.color, time - leg.start + (i ? 0.05 : 0.3));
        ripples(ctx, routes[i].at(-1)!, camera, leg.color, time - leg.end);
      });

      const p = camera.project(tip);
      const moving = time > track.start && time < track.end;
      const near = Math.min(time - track.start, track.end - time);
      const airborne = track.flight && moving ? ease(near / Math.min(0.3, (track.end - track.start) / 4)) : 0;
      if (p.visible && finish < 1) {
        const tail = live.at(-1);
        if (tail && time >= 0) comet(ctx, tail, (1 - finish) * (moving ? 1 : ease(1 - (time - track.end) / 0.4)));
        ember(ctx, p, track.color, (1 - finish) * (1 - 0.6 * airborne));
        if (airborne) {
          const later = position(film, Math.min(track.end - 1e-3, time + 0.25)).heading;
          const turn = dot(add(later, head.heading, -1), camera.right);
          globe.airliner(ctx, camera, tip, head.heading, mix(30, 62, airborne), Math.max(-0.4, Math.min(0.4, -turn * 3)), airborne);
        }
      }
      ctx.globalAlpha = 1;
      const here = camera.project(tip);
      for (const stop of finish < 1 ? film.labels : []) {
        const alpha = ease((time - stop.from) / 0.3) * (1 - ease((time - stop.until + 0.3) / 0.3)) * (1 - finish) * arrived;
        const q = alpha ? camera.project(rest(stop.at)) : here;
        if (!alpha || !q.visible) continue;
        // Fade near the headline and caption, never cut.
        const clear = ease((q.y - 610) / 70) * ease((1400 - q.y) / 70) * ease((q.x + 30) / 60) * ease((WIDTH + 30 - q.x) / 60);
        if (clear) placeLabel(ctx, q, stop, flag, time + 2, alpha * clear);
      }
      const names = ease((time - TRAVEL - 1.25) / 0.45);
      for (const stop of names ? closing : []) {
        const q = camera.project(rest(stop.at));
        if (q.visible) placeLabel(ctx, q, stop, flag, time + 2, names);
      }
    }

    if (hud) {
      titleStyle(ctx);
      ctx.globalAlpha = hud;
      counter(ctx, film, time);
      const recap = ease((time - TRAVEL - 0.45) / 0.35);
      ctx.globalAlpha = hud * (1 - recap);
      if (recap < 1) text(ctx, date.format(head.date), 540, 503, 62);
      ctx.globalAlpha = recap;
      if (recap) text(ctx, `${day.format(film.trips[0].start)} to ${date.format(film.trips.at(-1)!.end)}`, 540, 503, 62);
      // Each trip's caption fades in with its colour as the journey begins.
      const swap = Math.min(0.22, (trip.until - trip.from) / 5);
      const caption = track.trip ? ease((time - trip.from) / swap) : 1;
      ctx.globalAlpha = hud * caption * (1 - ease((time - TRAVEL - 0.1) / 0.35));
      if (ctx.globalAlpha) {
        routeCaption(ctx, film.captions[track.trip].label, 1432);
        text(ctx, `+${number.format(head.km - trip.offset)} km`, 540, 1522, 86, 800, trip.color);
      }
      ctx.globalAlpha = hud;
      let playhead = 0;
      for (let i = -3; i <= 3; i++) playhead += position(film, time + i * 0.065).date * (4 - Math.abs(i)) / 16;
      calendar(ctx, film, playhead);
      statistics(ctx, film, ease((time - TRAVEL - 0.9) / 0.6));
    }
    ctx.restore();
  }, { dispose: globe.dispose });
}
