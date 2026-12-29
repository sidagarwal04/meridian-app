import { greatCircle } from "../geo";
import type { Vertex } from "./timeline";

// Timeline often contains only the two endpoints. Follow the Earth's curve
// between recorded fixes, retaining every fix and its mileage.
export function curvedVertices(points: Vertex[], flight: boolean) {
  const total = points.at(-1)!.km;
  const result = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const steps = Math.min(96, Math.ceil(flight ? 96 * (b.km - a.km) / total : (b.km - a.km) / 40));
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

// Cruise altitude in Earth radii, hugely exaggerated so the curtain of light
// under a flight has height, but pinned to the ground at both airports.
export function cruiseHeight(progress: number, km: number) {
  if (progress <= 0 || progress >= 1) return 0;
  return Math.min(0.085, km / 6371 * 0.13) * Math.sin(Math.PI * progress) ** 0.8;
}
