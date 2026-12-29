import { greatCircle } from "../geo";
import type { Vertex } from "./timeline";

type Point = { x: number; y: number };
type Context = CanvasRenderingContext2D;

// Timeline often contains only the two airports. Subdivide each recorded
// segment before longitude unwrapping, retaining every fix and its mileage.
export function flightVertices(points: Vertex[]) {
  const total = points.at(-1)!.km;
  const result = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const steps = Math.ceil(96 * (b.km - a.km) / total);
    if (steps > 1) {
      const arc = greatCircle(a, b, steps);
      for (let j = 1; j < steps; j++) {
        const [lon, lat] = arc[j];
        result.push({ lon, lat, km: a.km + (b.km - a.km) * j / steps, time: a.time + (b.time - a.time) * j / steps });
      }
    }
    result.push(b);
  }
  return result;
}

// Lift only the film geometry. Keep the ground projection for the translucent
// ribbon, and pin both ends to the actual airports at every zoom level.
export function liftFlight<T extends Point & { km: number }>(points: T[], scale: number) {
  const first = points[0], last = points.at(-1)!;
  const dx = last.x - first.x, dy = last.y - first.y;
  const span = Math.hypot(dx, dy);
  const height = Math.min(120 / scale, span * 0.18);
  // A little parallax keeps north/south flights from looking like straight lines.
  const drift = span ? dy / span * 0.75 : 0;
  return points.map(p => {
    const lift = p === first || p === last ? 0 : height * Math.sin(Math.PI * p.km / last.km);
    return { ...p, ground: p, x: p.x + drift * lift, y: p.y - lift };
  });
}

export function flightTrail(ctx: Context, path: Point[], ground?: Point[]) {
  ctx.save();
  ctx.lineCap = ctx.lineJoin = "round";
  if (ground) {
    // Let the curtain taper just behind the jet instead of ending in a hard edge.
    const tip = path.at(-1)!;
    const floor = ground.map((g, i) => {
      const p = path[i];
      const fade = Math.min(1, Math.hypot(tip.x - p.x, tip.y - p.y) / 82);
      return { x: (g.x - p.x) * fade, y: (g.y - p.y) * fade };
    });
    // One continuous surface per band avoids seams at the GPS vertices.
    ctx.fillStyle = "#bfa2ff";
    const opacity = ctx.globalAlpha;
    for (let band = 0; band < 24; band++) {
      const depth = (band + 1) / 24;
      ctx.beginPath();
      ctx.moveTo(path[0].x, path[0].y);
      for (const p of path) ctx.lineTo(p.x, p.y);
      for (let i = path.length - 1; i >= 0; i--) {
        const p = path[i], offset = floor[i];
        ctx.lineTo(p.x + offset.x * depth, p.y + offset.y * depth);
      }
      ctx.globalAlpha = opacity * 0.032 * (1 - depth);
      ctx.fill();
    }
    ctx.globalAlpha = opacity;
    // Faint shafts of light stay attached to the route as the camera pans.
    let previous = path[0];
    ctx.lineWidth = 3;
    for (let i = 1; i < path.length; i++) {
      const p = path[i], offset = floor[i];
      if (Math.hypot(p.x - previous.x, p.y - previous.y) < 12) continue;
      previous = p;
      const x = p.x + offset.x * 0.65, y = p.y + offset.y * 0.65;
      const ray = ctx.createLinearGradient(p.x, p.y, x, y);
      ray.addColorStop(0, "#e7d7ff2b");
      ray.addColorStop(1, "#d8bcff00");
      ctx.strokeStyle = ray;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
  }
  ctx.beginPath();
  ctx.moveTo(path[0].x, path[0].y);
  for (const p of path) ctx.lineTo(p.x, p.y);
  ctx.shadowColor = "#a879ff";
  ctx.shadowBlur = ground ? 28 : 8;
  ctx.strokeStyle = "#ab82ff8c";
  ctx.lineWidth = ground ? 16 : 6;
  ctx.stroke();
  ctx.shadowColor = "#e3cbff";
  ctx.shadowBlur = ground ? 10 : 0;
  ctx.strokeStyle = ground ? "#f6efff" : "#d3bcff";
  ctx.lineWidth = ground ? 5 : 3;
  ctx.stroke();
  ctx.restore();
}

export function jet(ctx: Context, p: Point, ground: Point, angle: number, progress: number) {
  const altitude = Math.sin(Math.PI * progress);
  const size = 0.68 + 0.48 * altitude;
  ctx.save();
  ctx.translate(p.x, p.y);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 94 * size);
  glow.addColorStop(0, "#fff");
  glow.addColorStop(0.32, "#e7d6ff68");
  glow.addColorStop(0.65, "#d0aeff23");
  glow.addColorStop(1, "#ac7dff00");
  ctx.fillStyle = glow;
  ctx.fillRect(-112, -112, 224, 224);
  ctx.rotate(angle);
  ctx.scale(size, size);
  ctx.beginPath();
  ctx.moveTo(41, 0);
  ctx.quadraticCurveTo(39, -5, 26, -5);
  for (const [x, y] of [[10,-5],[-10,-36],[-17,-36],[-9,-5],[-29,-3],[-36,-14],[-41,-14],
    [-38,0],[-41,14],[-36,14],[-29,3],[-9,5],[-17,36],[-10,36],[10,5],[26,5]]) ctx.lineTo(x, y);
  ctx.quadraticCurveTo(39, 5, 41, 0);
  ctx.fillStyle = "#fff";
  ctx.shadowOffsetX = (ground.x - p.x) * ctx.canvas.width / 1080;
  ctx.shadowOffsetY = (ground.y - p.y) * ctx.canvas.width / 1080;
  ctx.shadowColor = "#09072659";
  ctx.shadowBlur = 8 + 20 * altitude;
  ctx.fill();
  ctx.shadowOffsetX = ctx.shadowOffsetY = 0;
  ctx.shadowColor = "#f3e8ff";
  ctx.shadowBlur = 15;
  ctx.fill();
  ctx.restore();
}
