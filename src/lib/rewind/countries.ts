import { geoContains } from "d3-geo";
import { isCountryInBounds, type CountryShape } from "../world";
import type { Trip } from "./timeline";

// Only recorded stops count. A border crossed in flight isn't a visit.
export function labelCountries(trips: Trip[], countries: CountryShape[]) {
  for (const trip of trips) {
    for (const leg of trip.legs) {
      for (const point of [leg.points[0], leg.points.at(-1)!]) {
        const { lat, lon } = point;
        const country = countries.find(shape =>
          isCountryInBounds(shape, lon, lat, lon, lat) &&
          geoContains(shape.feature as Parameters<typeof geoContains>[0], [lon, lat])
        );
        if (country) point.country = country.code || country.name;
      }
    }
  }
}
