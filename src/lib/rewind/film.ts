import type { Trip } from "./timeline";

export const DURATION = 30;
export const TRAVEL = 25.5;
export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;
const colors = ["#68fff1", "#ffbf57", "#ff75ab", "#a596ff", "#bafa65", "#73cbff"];
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const date = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const clamp = (t: number) => Math.min(1, Math.max(0, t));
const ease = (t: number) => clamp(t) ** 2 * (3 - 2 * clamp(t));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
type Point = { x: number; y: number };
type Fix = Point & { km: number; time: number };
type Track = { points: Fix[]; color: string; trip: number; flight: boolean; end: number; start: number; offset: number };
export type Place = [string, number, number];
export type Atlas = { image: CanvasImageSource; places: Place[] };

function mercatorY(lat: number) {
  return clamp(0.5 - Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI));
}

export function planFilm(trips: Trip[]) {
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
      const points = leg.points.map(({ lon, lat, time, km }) => {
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
      tracks.push({ trip, points, color: colors[trip % colors.length], flight: leg.flight, start, end, offset });
      start = end;
      offset += leg.km;
    }
  }
  const first = new Date(trips[0].start).getFullYear();
  const last = new Date(trips.at(-1)!.end).getFullYear();
  return {
    tracks, km: offset, count: trips.length, longest,
    years: first === last ? String(first) : `${first}–${last}`,
    x: (minX + maxX) / 2, y: (minY + maxY) / 2,
    scale: Math.min(760 / (maxX - minX), 760 / (maxY - minY), 900_000),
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
  const km = points.at(-1)!.km * clamp((time - track.start) / (track.end - track.start));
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

function marker(ctx: Context, p: Point, track: Track, angle: number, time: number) {
  ctx.save();
  ctx.translate(p.x, p.y);
  const pulse = (time * 1.2) % 1;
  ctx.globalAlpha = 0.5 * (1 - pulse);
  dot(ctx, 0, 0, 20 + pulse * 60, track.color);
  ctx.globalAlpha = 1;
  ctx.shadowColor = track.color;
  ctx.shadowBlur = 22;
  if (track.flight) {
    ctx.rotate(angle);
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.moveTo(36, 0);
    for (const [x, y] of [[25,-6],[9,-6],[-9,-32],[-16,-32],[-9,-6],[-24,-4],[-31,-13],[-35,-13],
      [-33,0],[-35,13],[-31,13],[-24,4],[-9,6],[-16,32],[-9,32],[9,6],[25,6]]) ctx.lineTo(x, y);
    ctx.fill();
  } else {
    dot(ctx, 0, 0, 17, track.color);
    dot(ctx, 0, 0, 10, "#fff");
  }
  ctx.restore();
}

function text(ctx: Context, value: string, x: number, y: number, size: number, color = "#fff", weight = 700) {
  ctx.font = `${weight} ${size}px "Helvetica Neue", Arial, sans-serif`;
  ctx.fillStyle = color;
  ctx.fillText(value, x, y, 930);
}

function titles(ctx: Context, film: Film, time: number, head: ReturnType<typeof position>) {
  const track = film.tracks[head.index];
  const reveal = ease((time - TRAVEL) / 1.5);
  const accent = reveal > 0.5 ? colors[0] : track.color;
  ctx.textAlign = "center";
  text(ctx, "M E R I D I A N    /    R E W I N D", 540, 187, 30, "#cbdeed");
  ctx.globalAlpha = 1 - reveal;
  text(ctx, date.format(head.date).toUpperCase(), 540, 315 - 35 * reveal, 78);
  text(ctx, `TRIP  ${String(track.trip + 1).padStart(2, "0")}   /   ${film.count}`, 540, 390, 35, track.color);
  ctx.globalAlpha = reveal;
  text(ctx, film.years, 540, 340 + 40 * (1 - reveal), 130);
  text(ctx, "I N   M O T I O N", 540, 408, 34, colors[0]);
  ctx.globalAlpha = 1;
  const y = 1605 - reveal * 90;
  text(ctx, number.format(head.km), 540, y, 156);
  text(ctx, "K I L O M E T R E S", 540, y + 65, 34, accent);
  ctx.globalAlpha = reveal;
  text(ctx, `${film.count} ${film.count === 1 ? "trip" : "trips"}    /    ${number.format(film.longest)} km longest trip`, 540, 1705, 44);
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#ffffff30";
  ctx.fillRect(105, 1780, 870, 5);
  ctx.fillStyle = accent;
  ctx.fillRect(105, 1780, 870 * clamp(time / TRAVEL), 5);
}

// Preview and export use the same deterministic clock. Cache finished legs in
// overview coordinates, so even years of routes cost one bitmap draw per frame.
export function createRenderer(film: Film, atlas: Atlas) {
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
  const candidates = atlas.places.map(([name, lon, lat]) => {
    const x = lon / 360 + 0.5;
    const city = { name, x: x + Math.round(film.x - x), y: mercatorY(lat) };
    return { ...city, nearStop: endpoints.has(cell(overview(city))) };
  });
  const cities: typeof candidates = [];
  for (const city of candidates.sort((a, b) => Number(b.nearStop) - Number(a.nearStop))) {
    const p = overview(city);
    if (p.x < 80 || p.x > 1000 || p.y < 225 || p.y > 1055) continue;
    const spaceX = city.nearStop ? 175 : 245;
    const spaceY = city.nearStop ? 75 : 135;
    if (cities.some(q => Math.abs(q.x - city.x) * film.scale < spaceX && Math.abs(q.y - city.y) * film.scale < spaceY)) continue;
    cities.push(city);
    if (cities.length === 12) break;
  }

  return (ctx: Context, time: number) => {
    const head = position(film, time);
    const track = film.tracks[head.index];
    const finish = ease((time - TRAVEL) / 3.5);
    const focus = (1 - finish) * (0.38 + 0.62 * ease(time / 2));
    // Ease the camera independently of jumps between disconnected recordings.
    let x = 0, y = 0;
    for (let i = -10; i <= 10; i++) {
      const p = position(film, time + i * 0.065);
      x += p.x / 21;
      y += p.y / 21;
    }
    // Bound the entire pan + zoom envelope so all completed paths stay in view.
    const zoom = 1 + focus * 0.23;
    const scale = film.scale * zoom;
    const cx = mix(film.x, x, focus * 0.11), cy = mix(film.y, y, focus * 0.08);
    const project = (p: Point) => ({ x: 540 + (p.x - cx) * scale, y: 940 + (p.y - cy) * scale });
    ctx.save();
    ctx.scale(ctx.canvas.width / WIDTH, ctx.canvas.height / HEIGHT);
    ctx.fillStyle = "#061123";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const top = project({ x: 0, y: 0 });
    for (let world = Math.floor(cx - 540 / scale); world <= cx + 540 / scale; world++) {
      ctx.drawImage(atlas.image, top.x + world * scale, top.y, scale + 0.5, scale);
    }
    const shade = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    shade.addColorStop(0, "#02091afa");
    shade.addColorStop(0.25, "#04112985");
    shade.addColorStop(0.49, "#04112926");
    shade.addColorStop(0.7, "#04112970");
    shade.addColorStop(0.85, "#02091ae8");
    shade.addColorStop(1, "#02091a");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    if (head.index < completed) {
      layer.clearRect(0, 0, 1080, 1280);
      completed = 0;
    }
    while (completed < head.index) trail(layer, film.tracks[completed++], overview);
    const center = project(film);
    ctx.drawImage(history, center.x - 540 * zoom, center.y - 640 * zoom, 1080 * zoom, 1280 * zoom);
    trail(ctx, track, project, head);
    ctx.textAlign = "center";
    ctx.shadowBlur = 7;
    ctx.shadowColor = "#000";
    for (const city of cities) {
      const p = project(city);
      ctx.globalAlpha = ease(Math.min(p.x, WIDTH - p.x, p.y - 425, 1420 - p.y) / 100);
      dot(ctx, p.x, p.y, 4, "#e7f8ff");
      const size = city.nearStop ? 34 : 29;
      ctx.font = `600 ${size}px "Helvetica Neue", Arial, sans-serif`;
      const margin = ctx.measureText(city.name).width / 2 + 12;
      const labelX = Math.min(WIDTH - margin, Math.max(margin, p.x));
      ctx.lineWidth = 6;
      ctx.strokeStyle = "#07192eaa";
      ctx.strokeText(city.name, labelX, p.y - 18);
      text(ctx, city.name, labelX, p.y - 18, size, city.nearStop ? "#fff" : "#c0d3e8", 600);
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
    if (finish < 1) marker(ctx, project(head), track, head.angle, time);
    titles(ctx, film, time, head);
    ctx.restore();
  };
}
