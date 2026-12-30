import {
  add, blendViews, createCamera, cross, dot, normalize, unit,
  type Camera, type Vec, type View,
} from "./camera";
import { createFlag } from "./flag";
import { cruiseHeight, curvedVertices } from "./flight";
import { createGlobe, RELIEF, TILE_COLS, TILE_ROWS, type GlobeTextures } from "./globe";
import { highlights, type Place } from "./highlights";
import { chooseLegs, schedule } from "./story";
import { homeBadge } from "./home";
import type { Trip } from "./timeline";

export const DURATION = 30;
export const INTRO = 4.3;
export const TRAVEL = 22.9;
export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;
const FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';
const ORBIT = 4.15;
const palette = ["#ffb52e", "#3cc4ff", "#a98bff", "#ff4f7b", "#a6ee3f", "#34dfb6", "#ff8a3d"];
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });
const clamp = (t: number) => Math.min(1, Math.max(0, t));
const ease = (t: number) => clamp(t) ** 2 * (3 - 2 * clamp(t));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const degrees = (angle: number) => angle * Math.PI / 180;

type Fix = { v: Vec; km: number; time: number };
// Featured legs are animated. The rest appear quietly between them.
export type Track = {
  points: Fix[]; color: string; trip: number; flight: boolean; featured: boolean;
  start: number; end: number; offset: number; km: number; span: number; bearing: number;
};
type Chapter = { first: number; from: number; color: string; stops: string[]; label: string; date: number };
type Stop = { at: Vec; label: string; country?: string; home: boolean; from: number; until: number };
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
  const tracks: Track[] = [];
  const repeats = new Map<string, number>();
  let offset = 0, longest = 0;
  for (const [trip, t] of trips.entries()) {
    longest = Math.max(longest, t.km);
    for (const leg of t.legs) {
      const bow = leg.flight ? sidestep(leg.points[0], leg.points.at(-1)!, repeats) : null;
      const points = curvedVertices(leg.points, leg.flight).map(({ lon, lat, time, km }) => {
        const v = unit(lon, lat, 1 + (leg.flight ? cruiseHeight(km / leg.km, leg.km) : 0));
        return { v: bow && km && km < leg.km ? add(v, bow, Math.sin(Math.PI * km / leg.km)) : v, time, km };
      });
      const first = points[0].v;
      const span = points.reduce((far, p) => Math.max(far, Math.hypot(...add(p.v, first, -1))), 0);
      tracks.push({
        trip, points, color: "", flight: leg.flight, featured: false, start: 0, end: 0,
        offset, km: leg.km, span, bearing: bearing(first, points.at(-1)!.v),
      });
      offset += leg.km;
    }
  }
  const summary = highlights(trips, places);
  const featured = chooseLegs(tracks, summary, TRAVEL);
  const beats = schedule(tracks, featured, TRAVEL);
  // Featured legs of one trip share a caption, a colour and a running total.
  const chapters: Chapter[] = [];
  beats.forEach((index, i) => {
    const track = tracks[index];
    const { leaving, returning } = summary.directions[index];
    const from = leaving ? summary.home?.name : summary.stops[index].from.name;
    const to = returning ? summary.home?.name : summary.stops[index].to.name;
    let chapter = chapters.at(-1);
    if (!chapter || tracks[beats[i - 1]].trip !== track.trip) {
      chapter = { first: i, from: track.start, color: palette[chapters.length % palette.length], stops: [], label: "", date: track.points[0].time };
      chapters.push(chapter);
    }
    track.color = chapter.color;
    for (const name of [from, to]) if (name && name !== chapter.stops.at(-1)) chapter.stops.push(name);
  });
  for (const chapter of chapters) {
    const { stops } = chapter;
    const route = stops.length <= 3 ? stops : [stops[0], stops[Math.floor(stops.length / 2)], stops.at(-1)!];
    chapter.label = route.filter((name, i) => name !== route[i - 1]).join(" → ");
  }
  let color = palette[0];
  for (const track of tracks) {
    if (track.featured) color = track.color;
    else track.color = color;
  }
  const first = new Date(trips[0].start).getFullYear();
  const last = new Date(trips.at(-1)!.end).getFullYear();
  const film = {
    ...summary, tracks, beats, chapters, km: offset, count: trips.length, longest,
    years: first === last ? String(first) : `${first}–${last}`,
    start: tracks[beats[0]].points[0].v,
    began: trips[0].start, ended: trips.at(-1)!.end,
  };
  return { ...film, labels: planLabels(film), overview: planOverview(tracks) };
}

export type Film = ReturnType<typeof planFilm>;

// Name the stops of the current journey, and only for as long as it lasts.
function planLabels(film: ReturnType<typeof highlights> & { tracks: Track[]; beats: number[] }) {
  const homeAt = film.home && unit(film.home.lon, film.home.lat);
  const labels: Stop[] = [];
  film.beats.forEach(i => {
    const track = film.tracks[i];
    const { leaving, returning } = film.directions[i];
    const { from, to } = film.stops[i];
    for (const [stop, home, at] of [
      [from, leaving, track.points[0].v], [to, returning, track.points.at(-1)!.v],
    ] as const) {
      const label = home ? film.home?.name : stop.name;
      const country = home ? film.home?.country : stop.country;
      if (!label) continue;
      const window = { from: track.start - 0.3, until: track.end + 0.45 };
      const last = labels.findLast(other => other.label === label);
      // Carry a label through consecutive legs instead of blinking.
      if (last && window.from <= last.until + 0.4) {
        last.until = Math.max(last.until, window.until);
        last.country ??= country;
      } else labels.push({ label, country, home, at: home && homeAt ? homeAt : at, ...window });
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
  // Points have to sit between the headline and the statistics.
  const framed = (candidate: View) => {
    const camera = createCamera(candidate);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const v of points) {
      const p = camera.project(v);
      if (!p.visible || p.x <= 90 || p.x >= 990 || p.y <= 690 || p.y >= 1330) return null;
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    return { width: maxX - minX, height: maxY - minY };
  };
  let view: View = { target, dist: 0.34, pitch: degrees(42) };
  for (; view.dist < 3.6; view = { target, dist: view.dist * 1.05, pitch: degrees(Math.max(8, 42 - (view.dist - 0.34) * 14)) }) {
    if (framed(view)) break;
  }
  // North stays up, so a route that runs along a meridian projects as a
  // hairline. Yaw just enough to give it width, and stop before it leaves the band.
  const box = framed(view);
  if (box && box.width < 140 && box.height > box.width * 3) {
    let best = box.width;
    for (let step = 1; step <= 9; step++) {
      const tilted = { ...view, heading: degrees(step * 4) };
      const next = framed(tilted);
      if (!next || next.width <= best) break;
      view = tilted;
      best = next.width;
      if (best > 180) break;
    }
  }
  return view;
}

export function position(film: Pick<Film, "tracks" | "beats" | "km">, time: number) {
  const { tracks, beats } = film;
  let beat = 0;
  while (beat < beats.length - 1 && tracks[beats[beat + 1]].start <= time) beat++;
  const index = beats[beat], track = tracks[index];
  const { points } = track;
  const elapsed = clamp((time - track.start) / (track.end - track.start));
  // Ease out of each stop and slow down on approach. The odometer and date
  // sample this same clock, so neither gets ahead of the traveller.
  const progress = elapsed - 0.14 * Math.sin(2 * Math.PI * elapsed);
  const along = points.at(-1)!.km * progress;
  let i = 1, j = points.length - 1;
  while (i < j) {
    const mid = (i + j) >> 1;
    if (points[mid].km < along) i = mid + 1;
    else j = mid;
  }
  const a = points[i - 1], b = points[i];
  const t = clamp((along - a.km) / (b.km - a.km || 1));
  let v = add(a.v, add(b.v, a.v, -1), t), km = track.offset + along, date = mix(a.time, b.time, t), leap = 0;
  // Between featured legs, count the quieter trips and glide to the next start.
  if (time < track.start) {
    km *= ease(time / track.start);
  } else if (time > track.end) {
    const next = tracks[beats[beat + 1]];
    const wait = ease((time - track.end) / ((next?.start ?? track.end + 0.5) - track.end));
    km = mix(km, next?.offset ?? film.km, wait);
    date = mix(date, next?.points[0].time ?? tracks.at(-1)!.points.at(-1)!.time, wait);
    if (next) {
      const gap = Math.hypot(...add(next.points[0].v, v, -1));
      v = normalize(add(v, add(next.points[0].v, v, -1), wait));
      leap = gap * Math.sin(Math.PI * wait);
    }
  }
  return { beat, index, point: i, progress, v, heading: normalize(add(b.v, a.v, -1)), km, date, leap };
}

// Hug the ground on road trips; on flights drop beside the jet, so its curtain
// of light fills the frame, and rise with the length of the journey.
function shot(film: Film, time: number) {
  const head = position(film, time);
  const { span, flight, bearing, start, end } = film.tracks[head.index];
  // Look across the route, never along it, but never through more than 24°.
  // East and west already sit across the view. A north–south leg used to keep
  // a heading of 0, so a domestic flight up the meridian was edge-on and its
  // curtain collapsed to a line.
  const east = Math.sin(bearing);
  const meridional = Math.max(0, 1 - Math.abs(east) / 0.35);
  const heading = east * 24 * (1 - meridional) + 24 * meridional;
  // Skipped journeys can leave a gap. Rise over it rather than race across.
  const leap = Math.log(1 + head.leap * 2.2);
  if (!flight) return { v: head.v, zoom: Math.log(Math.min(0.55, Math.max(0.25, span * 1.35))) + leap, pitch: 50, heading };
  const high = Math.min(1.1, Math.max(0.38, span * 1.15));
  // Only descend all the way when there is time to; short beats stay level.
  const low = mix(high * 0.72, Math.min(0.27, high), ease((end - start - 1.4) / 2.2));
  const climb = Math.sin(Math.PI * head.progress) ** 0.8;
  return { v: head.v, zoom: mix(Math.log(low), Math.log(high), climb) + leap, pitch: 50 + 4 * climb, heading };
}

// Plot the whole camera move once at fine steps, then smooth it. Smoothing a
// few coarse samples per frame instead makes every jump between legs a twitch.
const STEP = 1 / 240;
const moves = new WeakMap<Film, View[]>();

function plotCamera(film: Film) {
  const count = Math.round(TRAVEL / STEP);
  const shots = Array.from({ length: count + 1 }, (_, i) => shot(film, i * STEP));
  function smooth(values: number[], seconds: number) {
    const reach = Math.round(seconds / STEP);
    const bell = Array.from({ length: reach + 1 }, (_, i) => Math.cos(i / (reach + 1) * Math.PI / 2) ** 2);
    const total = bell.reduce((sum, weight) => sum + 2 * weight, -bell[0]);
    return values.map((value, i) => {
      let sum = value * bell[0];
      for (let k = 1; k <= reach; k++) sum += (values[Math.max(0, i - k)] + values[Math.min(count, i + k)]) * bell[k];
      return sum / total;
    });
  }
  // Follow the traveller closely, but let height settle over about a second
  // and direction over two, so one leg flows into the next.
  const [x, y, z] = [0, 1, 2].map(axis => smooth(shots.map(s => s.v[axis]), 0.42));
  const zoom = smooth(shots.map(s => s.zoom), 1.15);
  const pitch = smooth(shots.map(s => s.pitch), 1.15);
  const heading = smooth(shots.map(s => s.heading), 2.1);
  return shots.map((_, i): View => ({
    target: normalize([x[i], y[i], z[i]]), dist: Math.exp(zoom[i]), pitch: degrees(pitch[i]),
    heading: degrees(heading[i] + 5 * Math.sin(i * STEP * 0.3)),
  }));
}

export function viewAt(film: Film, time: number): View {
  let path = moves.get(film);
  if (!path) moves.set(film, path = plotCamera(film));
  const at = clamp(time / TRAVEL) * (path.length - 1), i = Math.min(path.length - 2, Math.floor(at));
  return blendViews(path[i], path[i + 1], at - i);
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

// Odometer wheels, units first. Each turns as the one below it completes a
// lap. On long flights the low wheels would flash a random digit every frame;
// "rush" is how far to hand those over to a steady, readable roll instead.
export function odometer(km: number, perFrame: number) {
  const count = Math.max(1, Math.floor(Math.max(1, km)).toString().length);
  return Array.from({ length: count }, (_, place) => {
    const turn = km / 10 ** place, speed = perFrame / 10 ** place;
    const lap = turn % 1;
    // Give a carry at least a few frames, even when the wheel below is fast.
    const carry = Math.min(0.5, Math.max(1 / 10 ** place, speed * 5));
    return {
      digit: Math.floor(turn) % 10,
      roll: place ? clamp((lap - 1 + carry) / carry - 1e-6) : perFrame ? lap : 0,
      rush: ease((speed - 0.2) / 0.25),
    };
  });
}

// Ease onto a whole kilometre as the counter slows, so no wheel is left part
// way through a turn and the total matches the page.
export function counterAt(film: Film, time: number) {
  const exact = position(film, time).km;
  const perFrame = Math.max(0, exact - position(film, time - 1 / FPS).km);
  const km = mix(Math.round(exact), exact, clamp(perFrame / 0.5));
  return { km, wheels: odometer(km, perFrame) };
}

// Digits slide through a window with a hard edge, like a real odometer.
function counter(ctx: Context, film: Film, time: number) {
  const { km, wheels } = counterAt(film, time);
  const wide = 101, comma = 44;
  // A new leading 1 rolls in together with the 9 that turns over beside it.
  const top = wheels.at(-1)!;
  const incoming = top.digit === 9 ? top.roll : 0;
  const digits = wheels.length + ease(incoming);
  const span = digits * wide + clamp(digits - 3) * comma + clamp(digits - 6) * comma;
  ctx.save();
  ctx.translate(540, 414);
  const scale = Math.min(1, 930 / (span + 130));
  ctx.scale(scale, scale);
  let right = (span - 128) / 2;
  text(ctx, "km", right + 74, 0, 94);
  ctx.beginPath();
  ctx.rect(-560, -164, 1120, 178);
  ctx.clip();
  const alpha = ctx.globalAlpha;
  const wheel = (digit: number, slide: number, x: number, opacity: number) => {
    ctx.globalAlpha = alpha * opacity;
    text(ctx, String(digit % 10), x, -190 * slide, 204, 800);
    if (slide) text(ctx, String((digit + 1) % 10), x, 190 * (1 - slide), 204, 800);
  };
  wheels.forEach(({ digit, roll, rush }, place) => {
    ctx.globalAlpha = alpha;
    if (place && place % 3 === 0) {
      text(ctx, ",", right - comma / 2, 0, 204, 800);
      right -= comma;
    }
    const x = right - wide / 2;
    right -= wide;
    if (rush < 1) wheel(digit, roll * 0.4 + ease(roll) * 0.6, x, 1 - rush);
    if (rush) {
      const spin = 100 + place * 3.7 + time * (6.5 - Math.min(place, 3) * 1.2);
      wheel(Math.floor(spin), spin % 1, x, rush);
    }
  });
  if (incoming) {
    ctx.globalAlpha = alpha;
    if (wheels.length % 3 === 0) {
      ctx.globalAlpha = alpha * ease(incoming);
      text(ctx, ",", right - comma / 2, 0, 204, 800);
      right -= comma;
    }
    ctx.globalAlpha = alpha;
    text(ctx, "1", right - wide / 2, 190 * (1 - incoming * 0.4 - ease(incoming) * 0.6), 204, 800);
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
// the colour of whichever journey came last.
function calendar(ctx: Context, film: Film, playhead: number) {
  const left = 111, right = 969, y = 1571;
  const first = Math.min(9, Math.floor(calendarPosition(film.began)));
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
  film.chapters.forEach((chapter, i) => {
    const x = at(i ? chapter.date : film.began);
    const end = Math.min(now, i + 1 < film.chapters.length ? at(film.chapters[i + 1].date) : now);
    if (end <= x) return;
    ctx.fillStyle = chapter.color;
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

// Names for the closing frame. A city that sits on top of another one is
// shifted until its label is clear, so a stop beside a busier neighbour is
// still named. Home comes first and each city is kept once.
export function closingLabels(
  labels: Stop[],
  project: (v: Vec) => { x: number; y: number; visible: boolean },
) {
  const chosen: Stop[] = [];
  for (const stop of [...labels].sort((a, b) => Number(b.home) - Number(a.home))) {
    if (chosen.length === 9 || chosen.some(other => other.label === stop.label)) continue;
    chosen.push(stop);
  }
  const placed: { stop: Stop; x: number; y: number }[] = [];
  const half = (stop: Stop) => stop.label.length * 9.5 + 38;
  const clashes = (x: number, y: number, stop: Stop) => placed.some(other =>
    Math.abs(x - other.x) < half(stop) + half(other.stop) && Math.abs(y - other.y) < 78);
  const shifts: [number, number][] = [[0, 0], [0, 110], [0, -110], [210, 36], [-210, 36], [0, 210], [0, -210]];
  for (const stop of chosen) {
    const p = project(stop.at);
    if (!p.visible) continue;
    let at: { x: number; y: number } | undefined;
    for (const [dx, dy] of shifts) {
      const x = p.x + dx, y = p.y + dy;
      if ((dx || dy) && (y - 74 < 660 || y - 74 > 1340 || x < 90 || x > 990)) continue;
      if (!clashes(x, y, stop)) { at = { x, y }; break; }
    }
    placed.push({ stop, ...(at ?? { x: p.x, y: p.y }) });
  }
  return placed.map(({ stop, x, y }) => {
    const p = project(stop.at);
    return { stop, x: x - p.x, y: y - p.y };
  });
}

// The same figures on the page and at the end of the film. Everyday trips
// count only towards the distance, unless there is nothing else to show.
export function travelStats(film: Film) {
  const stats: [number, string, string][] = [];
  if (film.cityCount) stats.push([film.cityCount, "city", "cities"]);
  else stats.push([film.count, "trip", "trips"]);
  if (film.flightCount) stats.push([film.flightCount, "flight", "flights"]);
  if (film.countriesAbroad) stats.push([film.countriesAbroad, "country abroad", "countries abroad"]);
  return stats.map(([value, one, many]) => ({ value, label: value === 1 ? one : many }));
}

function placeLabel(
  ctx: Context, p: Dot, stop: Stop, flag: ReturnType<typeof createFlag>, time: number, alpha: number,
  shift = { x: 0, y: 0 },
) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  titleStyle(ctx);
  ctx.font = `700 42px ${FONT}`;
  const room = flag ? 58 : 0;
  const half = (ctx.measureText(stop.label).width + room) / 2;
  const anchorX = p.x + shift.x;
  const anchorY = p.y + shift.y;
  const x = Math.min(WIDTH - half - 24, Math.max(half + 24, anchorX));
  ctx.strokeStyle = "#ffffffc0";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(p.x, p.y - 8);
  // An unshifted label keeps its upright stem. A shifted one leads to the city.
  ctx.lineTo(shift.x || shift.y ? x : p.x, anchorY - 62);
  ctx.stroke();
  ctx.shadowBlur = 9;
  ctx.shadowOffsetY = 2;
  text(ctx, stop.label, x + room / 2, anchorY - 74, 42);
  if (room) ctx.drawImage(flag!.frame(time), x - half, anchorY - 111, 48, 45);
  ctx.restore();
}

function statistics(ctx: Context, film: Film, alpha: number) {
  if (!alpha) return;
  const stats = travelStats(film);
  ctx.save();
  titleStyle(ctx);
  stats.forEach(({ value, label }, i) => {
    const x = 540 + (i - (stats.length - 1) / 2) * 250;
    const show = clamp(alpha * 1.5 - i * 0.2);
    ctx.globalAlpha = show;
    text(ctx, number.format(value), x, 1478 + 20 * (1 - show), 116, 800);
    text(ctx, label, x, 1528 + 20 * (1 - show), 44, 600);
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
      const share = track.featured ? 20 : 1;
      if (!end && (track.flight || i % every)) return;
      const lon = Math.atan2(p.v[1], p.v[0]) * 180 / Math.PI;
      const lat = Math.asin(clamp(p.v[2] / Math.hypot(...p.v) * 0.5 + 0.5) * 2 - 1) * 180 / Math.PI;
      const stretch = 1 / Math.max(0.3, Math.cos(degrees(lat)));
      for (const [dx, dy, weight] of [[0, 0, 8], [0, 9, 4], [-8, 5, 3], [8, 5, 3], [-7, -5, 2], [7, -5, 2], [0, -8, 2], [-11, 14, 1], [11, 14, 1]]) {
        const col = Math.floor(((lon + dx * stretch + 540) % 360) / 360 * TILE_COLS);
        const row = Math.min(TILE_ROWS - 1, Math.max(0, Math.floor((90 - lat - dy) / 180 * TILE_ROWS)));
        const index = row * TILE_COLS + col;
        score.set(index, (score.get(index) ?? 0) + weight * share);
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
  const flags = new Map<string | undefined, ReturnType<typeof createFlag>>();
  for (const { country } of film.labels) {
    if (!flags.has(country)) flags.set(country, createFlag(atlas.flags, homeBadge(country).flag));
  }
  const flagOf = (stop: Stop) => flags.get(stop.country) ?? null;
  // Many overlapping trips add up to white; dim older ones on busy years.
  const density = Math.min(1, Math.sqrt(16 / film.beats.length));
  const quiet = film.tracks.map((_, i) => i).filter(i => !film.tracks[i].featured);
  const faint = Math.min(0.5, Math.max(0.16, 4 / Math.sqrt(quiet.length + 1)));

  // Choose the closing labels once, from the final framing, so they don't
  // swap places while the camera is still moving.
  const wide = createCamera(film.overview);
  const closing = closingLabels(film.labels, v => wide.project(rest(v)));

  // Average a few moments of a fast move, like a camera shutter would.
  function terrain(ctx: Context, camera: Camera, seconds: number) {
    const shutter = 0.4 / FPS;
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
    const chapter = film.chapters.findLast(c => c.first <= head.beat)!;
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
      const landed = time >= track.end;
      const tip = landed ? routes[head.index].at(-1)! : track.flight ? head.v : rest(head.v);
      const line = [...routes[head.index].slice(0, landed ? undefined : head.point), tip];
      // Everyday and skipped trips draw in as plain, thin lines.
      ctx.save();
      ctx.lineWidth = 2.4 * width;
      ctx.lineJoin = "round";
      for (const i of quiet) {
        const show = ease((time - film.tracks[i].start) / 0.5);
        if (!show) continue;
        ctx.globalAlpha = arrived * show * faint;
        ctx.strokeStyle = film.tracks[i].color;
        ctx.beginPath();
        for (const run of runs(routes[i], camera)) run.forEach((q, k) => k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y));
        ctx.stroke();
      }
      ctx.restore();
      const past = film.beats.slice(0, head.beat);
      for (const i of past) {
        const old = film.tracks[i];
        // The curtain of a finished flight lingers, then thins to its path.
        if (old.flight) curtain(ctx, routes[i], camera, old.color, 1 - ease((time - old.end) / 1.6));
      }
      for (const i of past) {
        const recent = 1 - ease((time - film.tracks[i].end) / 2);
        neon(ctx, runs(routes[i], camera), film.tracks[i].color, Math.max(mix(0.45, 0.85, finish) * density, recent), width);
      }
      const settled = ease((time - track.end - 0.2) / 1.4);
      if (track.flight && time >= 0) curtain(ctx, line, camera, track.color, 1 - 0.75 * settled);
      const live = runs(line, camera);
      if (time >= 0) neon(ctx, live, track.color, 1, width);

      // One set of rings per arrival, plus one to mark where the year begins.
      ripples(ctx, routes[film.beats[0]][0], camera, film.chapters[0].color, time + 0.3);
      for (const i of [...past, head.index]) ripples(ctx, routes[i].at(-1)!, camera, film.tracks[i].color, time - film.tracks[i].end);

      const p = camera.project(tip);
      const moving = time > track.start && time < track.end;
      const near = Math.min(time - track.start, track.end - time);
      const airborne = track.flight && moving ? ease(near / Math.min(0.3, (track.end - track.start) / 4)) : 0;
      if (p.visible && finish < 1) {
        const tail = live.at(-1);
        if (tail && time >= 0) comet(ctx, tail, (1 - finish) * (moving ? 1 : ease(1 - (time - track.end) / 0.4)));
        // Rest at the last arrival, then hand over to the next departure.
        const away = time > track.end && head.beat < film.beats.length - 1 ? 1 - ease((time - track.end) / 0.5) * ease(head.leap / 0.02) : 1;
        ember(ctx, p, track.color, (1 - finish) * (1 - 0.6 * airborne) * away);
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
        if (clear) placeLabel(ctx, q, stop, flagOf(stop), time + 2, alpha * clear);
      }
      const names = ease((time - TRAVEL - 1.25) / 0.45);
      for (const { stop, x, y } of names ? closing : []) {
        const q = camera.project(rest(stop.at));
        const clear = ease((q.y - 610) / 70) * ease((1400 - (q.y + y)) / 80);
        if (q.visible && clear) placeLabel(ctx, q, stop, flagOf(stop), time + 2, names * clear, { x, y });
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
      if (recap) text(ctx, film.years, 540, 503, 62);
      // Each journey's caption fades in with its colour, and out before the next.
      const after = film.chapters[film.chapters.indexOf(chapter) + 1];
      const caption = (chapter.first ? ease((time - chapter.from) / 0.2) : 1) * (after ? 1 - ease((time - after.from + 0.18) / 0.18) : 1);
      const covered = film.beats.slice(chapter.first, head.beat).reduce((sum, i) => sum + film.tracks[i].km, 0) + track.km * head.progress;
      ctx.globalAlpha = hud * caption * (1 - ease((time - TRAVEL - 0.1) / 0.35));
      if (ctx.globalAlpha) {
        routeCaption(ctx, chapter.label, 1432);
        text(ctx, `+${number.format(covered)} km`, 540, 1522, 86, 800, chapter.color);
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
