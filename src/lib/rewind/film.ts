import { createEarth } from "./earth";
import { createFlag } from "./flag";
import { flightTrail, flightVertices, jet, liftFlight } from "./flight";
import { highlights, type Place } from "./highlights";
import { homeBadge } from "./home";
import type { Trip } from "./timeline";

export const DURATION = 30;
export const TRAVEL = 25.5;
export const INTRO = 2.5;
export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;
const gold = "#ffbc38";
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });
const clamp = (t: number) => Math.min(1, Math.max(0, t));
const ease = (t: number) => clamp(t) ** 2 * (3 - 2 * clamp(t));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
type Point = { x: number; y: number };
type Fix = Point & { km: number; time: number; ground?: Point };
type Track = { points: Fix[]; color: string; trip: number; flight: boolean; end: number; start: number; offset: number };
export type Atlas = { image: CanvasImageSource; earth: CanvasImageSource; places: Place[]; flags?: CanvasImageSource };

function mercatorY(lat: number) {
  return clamp(0.5 - Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI));
}

export function planFilm(trips: Trip[], places: Place[] = []) {
  const weight = trips.reduce((sum, t) => sum + t.km ** 0.6, 0);
  const tracks: Track[] = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let offset = 0, start = 0, longest = 0;
  for (const [trip, t] of trips.entries()) {
    longest = Math.max(longest, t.km);
    const seconds = TRAVEL * t.km ** 0.6 / weight;
    for (const leg of t.legs) {
      const end = start + seconds * leg.km / t.km;
      // Keep the world seam away from a route crossing the date line.
      let previous = tracks.length ? (minX + maxX) / 2 : leg.points[0].lon / 360 + 0.5;
      const vertices = leg.flight ? flightVertices(leg.points) : leg.points;
      const points = vertices.map(({ lon, lat, time, km }) => {
        let x = lon / 360 + 0.5;
        x += Math.round(previous - x);
        previous = x;
        const y = mercatorY(lat);
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        return { x, y, time, km };
      });
      tracks.push({ trip, points, color: leg.flight ? "#d3bcff" : gold, flight: leg.flight, start, end, offset });
      start = end;
      offset += leg.km;
    }
  }
  const first = new Date(trips[0].start).getFullYear();
  const last = new Date(trips.at(-1)!.end).getFullYear();
  const scale = Math.min(760 / (maxX - minX), 760 / (maxY - minY), 900_000);
  for (const track of tracks) {
    if (track.flight) track.points = liftFlight(track.points, scale);
  }
  return {
    ...highlights(trips, places),
    tracks, km: offset, count: trips.length, longest,
    years: first === last ? String(first) : `${first}–${last}`,
    x: (minX + maxX) / 2, y: (minY + maxY) / 2,
    scale,
  };
}

export type Film = ReturnType<typeof planFilm>;

export function position(film: Film, time: number) {
  let lo = 0, hi = film.tracks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (film.tracks[mid].end < time) lo = mid + 1;
    else hi = mid;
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
    index: lo, point: i, x: mix(a.x, b.x, t), y: mix(a.y, b.y, t),
    progress,
    ground: a.ground && b.ground && {
      x: mix(a.ground.x, b.ground.x, t), y: mix(a.ground.y, b.ground.y, t),
    },
    angle: Math.atan2(b.y - a.y, b.x - a.x), km: track.offset + km,
    date: mix(a.time, b.time, t),
  };
}

type Context = CanvasRenderingContext2D;

function dot(ctx: Context, x: number, y: number, radius: number, color: string) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function trail(ctx: Context, track: Track, project: (p: Point) => Point, head?: ReturnType<typeof position>) {
  const first = project(track.points[0]);
  const limit = head?.point ?? track.points.length;
  if (track.flight) {
    const path: Point[] = [], ground: Point[] = [];
    for (let i = 0; i < limit; i++) {
      const p = track.points[i];
      path.push(project(p));
      if (head && p.ground) ground.push(project(p.ground));
    }
    if (head?.ground) {
      path.push(project(head));
      ground.push(project(head.ground));
    }
    flightTrail(ctx, path, head ? ground : undefined);
    dot(ctx, first.x, first.y, 6, track.color);
    if (!head) dot(ctx, path.at(-1)!.x, path.at(-1)!.y, 6, track.color);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  let last = first;
  for (let i = 1; i < limit; i++) {
    const p = project(track.points[i]);
    if (i < limit - 1 && Math.hypot(last.x - p.x, last.y - p.y) < 1) continue;
    ctx.lineTo(p.x, p.y);
    last = p;
  }
  if (head) {
    last = project(head);
    ctx.lineTo(last.x, last.y);
  }
  ctx.lineJoin = ctx.lineCap = "round";
  ctx.strokeStyle = track.color + "14";
  ctx.lineWidth = head ? 34 : 21;
  ctx.stroke();
  ctx.strokeStyle = track.color + "35";
  ctx.lineWidth = head ? 22 : 11;
  ctx.stroke();
  ctx.strokeStyle = track.color;
  ctx.lineWidth = head ? 9 : 5;
  ctx.stroke();
  dot(ctx, first.x, first.y, 6, track.color);
  if (!head) dot(ctx, last.x, last.y, 6, track.color);
}

function marker(ctx: Context, p: Point, track: Track, time: number) {
  ctx.save();
  ctx.translate(p.x, p.y);
  const pulse = (time * 1.2) % 1;
  ctx.globalAlpha = 0.5 * (1 - pulse);
  dot(ctx, 0, 0, 20 + pulse * 60, track.color);
  ctx.globalAlpha = 1;
  ctx.shadowColor = track.color;
  ctx.shadowBlur = 22;
  dot(ctx, 0, 0, 17, track.color);
  dot(ctx, 0, 0, 10, "#fff");
  ctx.restore();
}

function text(ctx: Context, value: string, x: number, y: number, size: number, color = "#fff", weight = 700) {
  ctx.font = `${weight} ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  ctx.fillStyle = color;
  ctx.fillText(value, x, y, 930);
}

function titleStyle(ctx: Context) {
  ctx.textAlign = "center";
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 6;
  ctx.shadowColor = "#000a";
}

export function createIntro(image: CanvasImageSource, year: string, longitude = 26) {
  const earth = createEarth(image);
  return (ctx: Context, time: number) => {
    ctx.save();
    ctx.scale(ctx.canvas.width / WIDTH, ctx.canvas.height / HEIGHT);
    const zoom = ease((time - 1.9) / 0.8);
    earth(ctx, longitude - 46 * (1 - clamp(time / 2.9)) ** 2, 495 + 130 * ease(time / 1.9) + zoom ** 2 * 825);
    titleStyle(ctx);
    const show = ease((time - 0.38) / 0.54);
    ctx.globalAlpha = show * (1 - ease((time - 1.9) / 0.36));
    text(ctx, year, 540, 985 + 60 * (1 - show), 300, "#fff", 800);
    ctx.globalAlpha *= ease((time - 0.68) / 0.4);
    text(ctx, "My Year in Motion", 540, 1084 + 34 * (1 - ctx.globalAlpha), 66);
    ctx.restore();
  };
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

function rollingDigit(ctx: Context, digit: string, x: number, offset: number) {
  if (digit === " " || Math.abs(offset) >= 1) return;
  // Compress and fade the glyph around its centre as it turns away.
  const angle = offset * Math.PI / 2;
  const face = Math.cos(angle);
  ctx.save();
  ctx.translate(x, -68 + 92 * Math.sin(angle));
  ctx.scale(1, face);
  ctx.globalAlpha *= face;
  text(ctx, digit, 0, 68, 196, "#fff", 800);
  ctx.restore();
}

function counter(ctx: Context, film: Film, time: number) {
  const { from, to, progress } = counterFrame(film, time);
  const previous = from.padStart(to.length);
  const width = (char: string) => char === "," ? 39 : 99;
  const total = (value: string) => [...value].reduce((sum, char) => sum + width(char), 0);
  const span = mix(total(from), total(to), ease(progress));
  ctx.save();
  ctx.translate(540, 302);
  const scale = Math.min(1, 930 / (span + 130));
  ctx.scale(scale, scale);
  let right = (span - 130) / 2;
  text(ctx, "km", right + 72, 0, 92);
  ctx.beginPath();
  ctx.rect(-560, -180, 1120, 224);
  ctx.clip();
  for (let i = to.length - 1; i >= 0; i--) {
    const x = right - width(to[i]) / 2;
    if (previous[i] === to[i]) {
      text(ctx, to[i], x, 0, 196, "#fff", 800);
    } else {
      // Lower places lead a carry. All wheels still meet at the exact
      // sample boundary, so there is no snap when a new digit appears.
      const lead = 0.6 - 0.6 * Math.min(2, to.length - 1 - i);
      const phase = progress + lead * progress * (1 - progress);
      const roll = mix(phase, ease(phase), 0.55);
      rollingDigit(ctx, previous[i], x, -roll);
      rollingDigit(ctx, to[i], x, 1 - roll);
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

function calendar(ctx: Context, timestamp: number, playhead: number) {
  const month = calendarPosition(timestamp);
  const x = 78 + calendarPosition(playhead) * 77;
  ctx.save();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.lineCap = "round";
  ctx.lineWidth = 8;
  for (const [end, color] of [[1002, "#ffffff42"], [x, gold]] as const) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(78, 1655);
    ctx.lineTo(end, 1655);
    ctx.stroke();
  }
  ctx.strokeStyle = "#fff";
  ctx.beginPath();
  ctx.moveTo(x, 1642);
  ctx.lineTo(x, 1668);
  ctx.stroke();
  months.forEach((name, i) => {
    const active = i === Math.floor(month);
    text(ctx, name, 78 + (i + 0.5) * 77, 1714, 34, active ? gold : "#ffffffbb");
  });
  ctx.restore();
}

export function destinationSummary(film: Film) {
  const { destinationCount: count, countriesAbroad: abroad } = film;
  const destinations = `${count} ${count === 1 ? "destination" : "destinations"}`;
  return abroad ? `${destinations} · ${abroad} ${abroad === 1 ? "country" : "countries"} abroad` : destinations;
}

function titles(ctx: Context, film: Film, time: number, head: ReturnType<typeof position>, playhead: number) {
  const trip = film.captions[film.tracks[head.index].trip];
  const reveal = ease((time - TRAVEL) / 0.55);
  ctx.save();
  titleStyle(ctx);
  counter(ctx, film, time);
  ctx.globalAlpha *= 1 - reveal;
  text(ctx, date.format(head.date), 540, 389, 64);
  text(ctx, trip.label, 540, 1505, 62);
  text(ctx, `+${number.format(trip.km)} km`, 540, 1597, 86, gold, 800);
  calendar(ctx, head.date, playhead);
  ctx.restore();
  if (reveal > 0) {
    ctx.save();
    titleStyle(ctx);
    ctx.globalAlpha = reveal;
    text(ctx, `${film.years} · ${film.count} ${film.count === 1 ? "trip" : "trips"}`, 540, 389, 64);
    const heading = film.home ? destinationSummary(film) : "Top locations";
    text(ctx, film.top.length ? heading : "Longest trip", 540, 1520, 52, gold);
    text(ctx, film.top.join(" · ") || `${number.format(film.longest)} km`, 540, 1618, 78);
    ctx.restore();
  }
}

function homeMarker(
  ctx: Context, p: Point, label: string, flag: ReturnType<typeof createFlag>,
  time: number, pulse: number, below: boolean,
) {
  const accent = flag?.accent ?? "#86ffdf";
  if (pulse > 0 && pulse < 1) {
    ctx.save();
    ctx.lineWidth = 5;
    ctx.strokeStyle = accent;
    ctx.globalAlpha *= Math.sin(Math.PI * pulse);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 24 + 65 * pulse, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.restore();
  }
  ctx.save();
  const flagSpace = flag ? 88 : 0;
  ctx.font = '800 46px "Barlow Condensed", "Arial Narrow", sans-serif';
  const width = Math.min(450, ctx.measureText(label).width + 44 + flagSpace);
  const x = Math.max(width / 2 + 20, Math.min(WIDTH - width / 2 - 20, p.x));
  const y = p.y + (below ? 77 : -77);
  ctx.lineWidth = 3;
  ctx.strokeStyle = accent;
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(x, y);
  ctx.stroke();
  ctx.shadowColor = "#010716aa";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 5;
  dot(ctx, p.x, p.y, 23, "#081321");
  dot(ctx, p.x, p.y, 20, accent);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.shadowColor = "transparent";
  ctx.fillStyle = "#081321";
  ctx.beginPath();
  ctx.moveTo(-13, -1);
  for (const [dx, dy] of [[0,-12],[13,-1],[10,-1],[10,10],[3,10],[3,2],[-3,2],[-3,10],[-10,10],[-10,-1]]) ctx.lineTo(dx, dy);
  ctx.fill();
  ctx.restore();

  ctx.translate(x - width / 2, y);
  const surface = ctx.createLinearGradient(0, -39, 0, 39);
  surface.addColorStop(0, "#21334af5");
  surface.addColorStop(1, "#07101dfc");
  ctx.fillStyle = surface;
  ctx.beginPath();
  ctx.roundRect(0, -39, width, 78, 20);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#ffffff66";
  ctx.stroke();
  if (flag) {
    ctx.save();
    ctx.translate(16, 2);
    ctx.rotate(-0.055);
    ctx.shadowColor = "#0009";
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 3;
    ctx.drawImage(flag.frame(time), 0, -35, 76, 70);
    ctx.restore();
  }
  ctx.fillStyle = "#fff";
  ctx.textAlign = "left";
  ctx.fillText(label, 20 + flagSpace, 16, width - 44 - flagSpace);
  ctx.restore();
}

// Preview and export use the same deterministic clock. Cache finished legs in
// overview coordinates, so even years of routes cost one bitmap draw per frame.
export function createRenderer(film: Film, atlas: Atlas) {
  const intro = createIntro(atlas.earth, film.years, film.home?.lon);
  const history = document.createElement("canvas");
  history.width = 1620;
  history.height = 1920;
  const layer = history.getContext("2d")!;
  layer.scale(1.5, 1.5);
  const overview = (p: Point) => ({
    x: 540 + (p.x - film.x) * film.scale, y: 640 + (p.y - film.y) * film.scale,
  });
  let completed = 0;
  // Pick labels once in overview space, otherwise small camera moves can
  // cause a cascade of different labels on consecutive frames.
  const endpoints = new Set<number>();
  const cell = ({ x, y }: Point) => Math.round(x / 32) * 100 + Math.round(y / 32);
  for (const track of film.tracks) {
    endpoints.add(cell(overview(track.points[0])));
    endpoints.add(cell(overview(track.points.at(-1)!)));
  }
  function cityPoint(lon: number, lat: number) {
    const x = lon / 360 + 0.5;
    return { x: x + Math.round(film.x - x), y: mercatorY(lat) };
  }
  const home = film.home && cityPoint(film.home.lon, film.home.lat);
  const badge = homeBadge(film.home?.country);
  const flag = createFlag(atlas.flags, badge.flag);
  const candidates = atlas.places.map(([name, lon, lat]) => {
    const city = { name, ...cityPoint(lon, lat) };
    return { ...city, nearStop: endpoints.has(cell(overview(city))) };
  });
  const cities: typeof candidates = [];
  for (const city of candidates.sort((a, b) => Number(b.nearStop) - Number(a.nearStop))) {
    const p = overview(city);
    if (p.x < 80 || p.x > 1000 || p.y < 225 || p.y > 1055) continue;
    if (home && Math.abs(home.x - city.x) * film.scale < 290 && Math.abs(home.y - city.y) * film.scale < 155) continue;
    const spaceX = city.nearStop ? 175 : 245;
    const spaceY = city.nearStop ? 75 : 135;
    if (cities.some(q => Math.abs(q.x - city.x) * film.scale < spaceX && Math.abs(q.y - city.y) * film.scale < spaceY)) continue;
    cities.push(city);
    if (cities.length === 12) break;
  }

  return (ctx: Context, seconds: number) => {
    const time = seconds - INTRO;
    const transition = ease((time + 0.34) / 0.34);
    if (time < 0) {
      intro(ctx, seconds);
      if (!transition) return;
    }
    const head = position(film, time);
    const track = film.tracks[head.index];
    const finish = ease((time - TRAVEL + 0.6) / 1.4);
    const focus = 1 - finish;
    // Ease the camera independently of jumps between disconnected recordings.
    let x = 0, y = 0, playhead = 0;
    for (let i = -10; i <= 10; i++) {
      const p = position(film, time + i * 0.065);
      x += p.x / 21;
      y += p.y / 21;
      // Glide over gaps between trips without changing the date caption.
      if (Math.abs(i) <= 3) playhead += p.date * (4 - Math.abs(i)) / 16;
    }
    // Push in from orbit, follow the route, then pull out to the full year.
    const duration = track.end - track.start;
    const ramp = Math.min(1.6, duration * 0.32);
    const cruise = track.flight ? ease(Math.min(time - track.start, track.end - time) / ramp) * ease(duration / 1.5) : 0;
    const tilt = 1 - 0.25 * cruise;
    const push = 1 + focus * (0.09 + 0.56 * ease((time + 0.34) / 1.6) + 2.1 * cruise);
    // Frame the journey between home and the moving head, keeping the home
    // badge on screen without changing either endpoint of the recorded path.
    const cx = mix(film.x, home ? (home.x + x) / 2 : x, focus * (home ? 0.84 : 0.42 + 0.57 * cruise));
    const cy = mix(film.y, home ? (home.y + y) / 2 : y, focus * (home ? 0.72 : 0.36 + 0.63 * cruise));
    const scale = home ? Math.min(
      film.scale * push,
      455 / Math.max(Math.abs(cx - home.x), Math.abs(cx - x)),
      390 / (tilt * Math.max(Math.abs(cy - home.y), Math.abs(cy - y))),
    ) : film.scale * push;
    const zoom = scale / film.scale;
    const project = (p: Point) => ({ x: 540 + (p.x - cx) * scale, y: 940 + (p.y - cy) * scale * tilt });
    ctx.save();
    ctx.scale(ctx.canvas.width / WIDTH, ctx.canvas.height / HEIGHT);
    ctx.globalAlpha = transition;
    ctx.fillStyle = "#061123";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const top = project({ x: 0, y: 0 });
    for (let world = Math.floor(cx - 540 / scale); world <= cx + 540 / scale; world++) {
      ctx.drawImage(atlas.image, top.x + world * scale, top.y, scale + 0.5, scale * tilt);
    }
    const shade = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    shade.addColorStop(0, "#020710da");
    shade.addColorStop(0.25, "#04112159");
    shade.addColorStop(0.49, "#0411290a");
    shade.addColorStop(0.7, "#04112935");
    shade.addColorStop(0.87, "#020710bc");
    shade.addColorStop(1, "#020710ee");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    if (head.index < completed) {
      layer.clearRect(0, 0, 1080, 1280);
      completed = 0;
    }
    while (completed < head.index) trail(layer, film.tracks[completed++], overview);
    const center = project(film);
    ctx.drawImage(history, center.x - 540 * zoom, center.y - 640 * zoom * tilt, 1080 * zoom, 1280 * zoom * tilt);
    trail(ctx, track, project, head);
    ctx.textAlign = "center";
    ctx.shadowBlur = 7;
    ctx.shadowColor = "#000";
    for (const city of cities) {
      const p = project(city);
      ctx.globalAlpha = transition * (1 - cruise) * ease(Math.min(p.x, WIDTH - p.x, p.y - 425, 1420 - p.y) / 100);
      dot(ctx, p.x, p.y, 4, "#e7f8ff");
      const size = city.nearStop ? 34 : 29;
      ctx.font = `700 ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`;
      const margin = ctx.measureText(city.name).width / 2 + 12;
      const labelX = Math.min(WIDTH - margin, Math.max(margin, p.x));
      ctx.lineWidth = 6;
      ctx.strokeStyle = "#07192eaa";
      ctx.strokeText(city.name, labelX, p.y - 18);
      text(ctx, city.name, labelX, p.y - 18, size, city.nearStop ? "#fff" : "#c0d3e8");
    }
    ctx.globalAlpha = transition;
    ctx.shadowBlur = 0;
    if (home && film.home) {
      const p = project(home);
      const direction = film.directions[head.index];
      const beat = Math.min(0.85, track.end - track.start);
      const pulse = direction.leaving ? (time - track.start) / beat : direction.returning ? (track.end - time) / beat : 0;
      homeMarker(ctx, p, badge.label, flag, time, pulse, home.y >= film.y);
    }
    if (time >= 0 && finish < 1) {
      if (head.ground) {
        const angle = Math.atan2(Math.sin(head.angle) * tilt, Math.cos(head.angle));
        ctx.globalAlpha = 1 - finish;
        jet(ctx, project(head), project(head.ground), angle, head.progress);
      } else {
        marker(ctx, project(head), track, time);
      }
    }
    ctx.globalAlpha = ease((time + 0.1) / 0.42);
    titles(ctx, film, time, head, playhead);
    ctx.restore();
  };
}
