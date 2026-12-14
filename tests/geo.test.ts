import assert from "node:assert/strict";
import test from "node:test";
import { GET } from "../src/app/api/geocode/route";
import { countDestinations, formatRouteStatsSummary } from "../src/lib/geo";
import { decodeRoute, encodeRoute } from "../src/lib/share";
import { createProject, makeStop } from "../src/lib/types";

const bengaluru = { name: "Bengaluru", country: "India", code: "IN", lat: 12.97, lon: 77.59 };
const dubai = { name: "Dubai", country: "United Arab Emirates", code: "AE", lat: 25.2048, lon: 55.2708 };
const expo = { name: "Dubai Expo City", country: "UAE", lat: 24.961, lon: 55.151 };

test("saved Expo City stops count as Dubai, including on a round trip", () => {
  const stops = [bengaluru, dubai, expo, { ...expo, name: "Expo City Dubai" }, bengaluru];
  assert.equal(formatRouteStatsSummary(stops, 5561, "none"), "1 Country | 1 City");
  assert.deepEqual(countDestinations([expo, bengaluru, dubai]), { countries: 1, cities: 1 });
});

test("returning to a different city in the home country counts only countries abroad", () => {
  const mumbai = { name: "Mumbai", country: "India", lat: 19.08, lon: 72.88 };
  const stops = [bengaluru, dubai, expo, mumbai];
  assert.equal(formatRouteStatsSummary(stops, 5561, "none"), "1 Country | 2 Cities");
  assert.deepEqual(countDestinations([...stops, bengaluru]), { countries: 1, cities: 2 });
  assert.deepEqual(countDestinations([bengaluru, mumbai, bengaluru]), { countries: 1, cities: 1 });
  assert.deepEqual(countDestinations([bengaluru, mumbai, dubai]), { countries: 2, cities: 2 });
});

test("a second UAE city counts once without duplicating the country", () => {
  const abuDhabi = { name: "Abu Dhabi", country: "United Arab Emirates", lat: 24.45, lon: 54.38 };
  assert.deepEqual(countDestinations([bengaluru, expo, abuDhabi, dubai]), { countries: 1, cities: 2 });
});

test("different countries stay distinct even at a nearby border", () => {
  const basel = { name: "Basel", code: "CH", lat: 47.56, lon: 7.59 };
  const weil = { name: "Weil am Rhein", code: "DE", lat: 47.59, lon: 7.61 };
  assert.deepEqual(countDestinations([dubai, basel, weil]), { countries: 2, cities: 2 });
});

test("geocoded landmarks keep their name and parent city through a shared link", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json([{
    name: "Dubai Marina",
    address: { city: "Dubai", country_code: "ae" },
    lat: "25.08",
    lon: "55.14",
  }]));
  const response = await GET(new Request("http://localhost/api/geocode?q=Dubai%20Marina"));
  const [hit] = await response.json();
  const project = createProject();
  project.stops = [makeStop(bengaluru), makeStop(dubai), makeStop(hit)];
  const shared = decodeRoute(encodeRoute(project));
  assert.ok(shared);
  assert.equal(shared.stops[2].name, "Dubai Marina");
  assert.equal(shared.stops[2].city, "Dubai");
  assert.deepEqual(countDestinations(shared.stops), { countries: 1, cities: 1 });
});
