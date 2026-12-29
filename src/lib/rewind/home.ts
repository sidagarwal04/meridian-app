import { haversineKm, internationalCountryName } from "../geo";
import type { Trip, Vertex } from "./timeline";

export type Place = [string, number, number];

export function homeBadge(country?: string) {
  const code = country?.toUpperCase() ?? "";
  // The two ISO letters index rows and columns in the local flag sheet.
  const flag = /^[A-Z]{2}$/.test(code)
    ? { row: code.charCodeAt(0) - 65, col: code.charCodeAt(1) - 65 }
    : null;
  return { label: internationalCountryName(code, country) || "Home", flag };
}

type Area = {
  anchor: Vertex;
  country?: string;
  names: Map<Place, number>;
  visits: number;
  departures: number;
  arrivals: number;
};

function mostFrequent(area: Area) {
  return [...area.names].sort((a, b) => b[1] - a[1])[0]?.[0];
}

// Group nearby recorded stops, not intermediate GPS points. Allow for the
// distance between a city and its airport, but never merge across known borders.
export function travelAreas(trips: Trip[], nearby: (point: Vertex) => Place | undefined) {
  const areas: Area[] = [];
  let previous: Area | undefined;
  function visit(point: Vertex, flying: boolean) {
    const place = nearby(point);
    let area: Area | undefined;
    let distance = flying ? 30 : 15;
    for (const candidate of areas) {
      if (candidate.country && point.country && candidate.country !== point.country) continue;
      if (Math.abs(candidate.anchor.lat - point.lat) > 0.5) continue;
      const km = haversineKm(candidate.anchor, point);
      if (km < distance || (place && candidate.names.has(place))) {
        area = candidate;
        distance = km;
        if (place && candidate.names.has(place)) break;
      }
    }
    if (!area) {
      area = { anchor: point, country: point.country, names: new Map(), visits: 0, departures: 0, arrivals: 0 };
      areas.push(area);
    }
    area.country ??= point.country;
    if (place) area.names.set(place, (area.names.get(place) ?? 0) + 1);
    // An arrival followed by a departure is a single visit, not a return.
    if (area !== previous) area.visits++;
    previous = area;
    return area;
  }

  const routes = trips.map(trip => trip.legs.map(leg => {
    const from = visit(leg.points[0], leg.flight);
    const to = visit(leg.points.at(-1)!, leg.flight);
    if (from !== to) {
      from.departures++;
      to.arrivals++;
    }
    return { from, to };
  }));

  // Require a recurring departure area, not simply the first fix of the year.
  // A round trip gives the origin two visits; the turnaround city gets one.
  const base = areas
    .filter(area => area.visits > 1 && area.departures > 0 && area.names.size)
    .sort((a, b) => b.visits - a.visits || b.departures - a.departures)[0];
  const destinations = areas.filter(area => area !== base && area.arrivals > 0)
    .sort((a, b) => b.arrivals - a.arrivals);
  const countries = new Set(destinations.map(area => area.country).filter(code => code && code !== base?.country));
  const place = base && mostFrequent(base);
  return {
    // Only expose a public city centre as the marker, never a private GPS fix.
    home: place ? { name: place[0], lon: place[1], lat: place[2], country: base.country } : null,
    destinationCount: destinations.length,
    countriesAbroad: base?.country && destinations.every(area => area.country) ? countries.size : null,
    top: destinations.flatMap(area => mostFrequent(area)?.[0] ?? []).slice(0, 3),
    directions: routes.map(route => route.map(({ from, to }) => ({
      leaving: from === base && to !== base,
      returning: to === base && from !== base,
    }))),
  };
}
