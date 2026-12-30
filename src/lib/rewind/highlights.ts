import { haversineKm } from "../geo";
import { travelAreas, type Place } from "./home";
import type { Trip, Vertex } from "./timeline";

export type { Place } from "./home";

export function highlights(trips: Trip[], places: Place[]) {
  // Index by latitude to bound nearest-town searches without cutting off
  // matches across the antimeridian or at high latitudes.
  const rows = new Map<number, Place[]>();
  for (const place of places) {
    const row = Math.floor(place[2]);
    if (!rows.has(row)) rows.set(row, []);
    rows.get(row)!.push(place);
  }

  // Airports sit further out than the places people drive to, so flights
  // search wider for the city they serve.
  const airports = new Set(trips.flatMap(trip => trip.legs.filter(leg => leg.flight)
    .flatMap(leg => [leg.points[0], leg.points.at(-1)!])));
  const matched = new Map<Vertex, Place | undefined>();
  function nearby(point: Vertex) {
    if (matched.has(point)) return matched.get(point);
    // Airports and suburbs take the name people use for the whole city. The
    // index lists cities by population, so its order gives their importance.
    // Entries past 7,300 are GeoNames towns, used only as a last resort.
    const flying = airports.has(point);
    for (const [from, to, reach] of [
      [0, 60, 60], [60, 600, flying ? 45 : 35], [600, 1000, flying ? 45 : 20], [1000, 7300, flying ? 25 : 12],
    ]) {
      let city: Place | undefined, closest = reach;
      for (const place of places.slice(from, to)) {
        if (Math.abs(place[2] - point.lat) > 0.6) continue;
        const km = haversineKm(point, { lon: place[1], lat: place[2] });
        if (km < closest) {
          closest = km;
          city = place;
        }
      }
      if (city) {
        matched.set(point, city);
        return city;
      }
    }
    let distance = 25;
    let match: Place | undefined;
    for (let row = Math.floor(point.lat) - 1; row <= Math.floor(point.lat) + 1; row++) {
      for (const place of rows.get(row) ?? []) {
        const [, lon, lat] = place;
        if (Math.abs(lat - point.lat) > 0.23) continue;
        const km = haversineKm(point, { lon, lat });
        if (km < distance) {
          distance = km;
          match = place;
        }
      }
    }
    matched.set(point, match);
    return match;
  }

  const { directions, ...summary } = travelAreas(trips, nearby);
  const visits = new Map<string, number>();
  const stops = trips.flatMap(trip => trip.legs.map(leg => {
    const [from, to] = [leg.points[0], leg.points.at(-1)!].map(point => ({
      name: nearby(point)?.[0], country: point.country,
    }));
    return { from, to };
  }));
  // Every city with a stay of at least two hours counts once. The way you
  // arrived — flight, train, road — does not matter, and driving around one
  // city is a single visit. The home city counts once too: later returns are
  // the same visit, not another city.
  const legs = trips.flatMap(trip => trip.legs);
  const visited = new Set<string>();
  for (let i = 0; i < legs.length;) {
    const { name } = stops[i].to;
    let next = i + 1;
    while (next < legs.length && stops[next].to.name === name) next++;
    const left = next < legs.length ? legs[next].points[0].time : Infinity;
    if (name && left - legs[i].points.at(-1)!.time >= 2 * 3_600_000) visited.add(name);
    i = next;
  }
  // Timeline sometimes files a short taxi or hop as a flight.
  const flightCount = legs.filter(leg => leg.flight && leg.km >= 50).length;
  const captions = trips.map((trip, index) => {
    const stops: string[] = [];
    // Only name recorded leg endpoints, never towns flown over or passed by.
    for (const [i, leg] of trip.legs.entries()) {
      const { leaving, returning } = directions[index][i];
      const from = leaving ? summary.home?.name : nearby(leg.points[0])?.[0];
      const to = returning ? summary.home?.name : nearby(leg.points.at(-1)!)?.[0];
      for (const name of [from, to]) {
        if (name && name !== stops.at(-1)) stops.push(name);
      }
    }
    if (!summary.home) {
      for (const name of new Set(stops)) visits.set(name, (visits.get(name) ?? 0) + 1);
    }
    const route = stops.length <= 3 ? stops : [stops[0], stops[Math.floor(stops.length / 2)], stops.at(-1)!];
    return {
      label: route.filter((name, i) => name !== route[i - 1]).join(" → ") || `Trip ${index + 1}`,
      km: trip.km,
    };
  });
  // Without a recurring base, retain the neutral "Top locations" recap.
  const top = summary.home ? summary.top : [...visits].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name);
  return { captions, ...summary, top, stops, cityCount: visited.size, flightCount, directions: directions.flat() };
}
