import { geoContains } from "d3-geo";
import { isCountryInBounds, type CountryShape } from "../world";
import type { Trip } from "./timeline";

// Only recorded stops count. A border crossed in flight isn't a visit.
export function labelCountries(trips: Trip[], countries: CountryShape[]) {
  for (const trip of trips) {
    for (const leg of trip.legs) {
      for (const point of [leg.points[0], leg.points.at(-1)!]) {
        const { lat, lon } = point;
        const at = (x: number, y: number) => countries.find(shape =>
          isCountryInBounds(shape, x, y, x, y) &&
          geoContains(shape.feature as Parameters<typeof geoContains>[0], [x, y])
        );
        // Coastlines are simplified, so seaside airports can fall just
        // offshore. Look up to roughly 10, then 25 km around them.
        let country = at(lon, lat);
        for (let i = 0; i < 16 && !country; i++) {
          const angle = i * Math.PI / 4, reach = i < 8 ? 0.09 : 0.22;
          country = at(lon + reach * Math.cos(angle), lat + reach * Math.sin(angle));
        }
        if (country) point.country = country.code || country.name;
      }
    }
  }
}
