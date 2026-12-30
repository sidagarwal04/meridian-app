import type { Track } from "./film";
import type { highlights } from "./highlights";

// A year can hold hundreds of trips, but thirty seconds only has room to show
// a limited number properly.
const LEAD = 0.25;
const TAIL = 0.6;
const HOLD = 0.25;
const SHORTEST = 0.66;
// Time kept back from new departures, so some journeys can also land at home.
const HOMECOMING = 2.7;
const LANDINGS = 3;
const COMFORTABLE = 1;
const DAY = 86_400_000;

// Between scenes, pause briefly at a stop, or glide to a new starting point
// with more time the further away it is.
function pauseBetween(a: Track, b: Track) {
  const from = a.points.at(-1)!.v, to = b.points[0].v;
  const gap = Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]);
  return gap > 0.04 ? 0.48 + 0.35 * Math.min(1, gap) : HOLD;
}

// Pick journeys that start at home and run on without a break, spread over
// the year. Distance matters, and so does going somewhere new.
export function chooseLegs(
  tracks: Track[],
  { directions, stops, home }: Pick<ReturnType<typeof highlights>, "directions" | "stops" | "home">,
  seconds: number,
) {
  const all = tracks.map((_, i) => i);
  const fits = (legs: number[], pace: number, reserve = 0) => reserve + LEAD + TAIL + legs.length * pace
    + legs.slice(1).reduce((sum, leg, i) => sum + pauseBetween(tracks[legs[i]], tracks[leg]), 0) <= seconds;
  if (fits(all, COMFORTABLE)) return all;
  const hasHome = directions.some(d => d.leaving || d.returning);
  const journeys: number[][] = [];
  let open = false;
  tracks.forEach((track, i) => {
    const { leaving, returning } = directions[i];
    const together = hasHome ? open && !leaving : i > 0 && tracks[i - 1].trip === track.trip;
    if (together) journeys.at(-1)!.push(i);
    else journeys.push([i]);
    open = hasHome && !returning && (open || leaving);
  });
  const seen = new Set<string>();
  const candidates = journeys.flatMap(legs => {
    const longest = Math.max(...legs.map(i => tracks[i].km));
    // Leave out airport transfers and day trips, but never a leg that moves the
    // story to another city: nobody should depart from somewhere they never reached.
    const full = legs.filter(i => tracks[i].km >= Math.min(150, Math.max(20, longest * 0.12))
      && !(stops[i].from.name && stops[i].from.name === stops[i].to.name));
    if (!full.length) return [];
    const origin = tracks[full[0]].points[0].v;
    let fresh = 0, last = -1, furthest = 0, reach = 0, abroad = false;
    full.forEach((leg, k) => {
      const { name, country } = stops[leg].to;
      const domestic = Boolean(country && country === home?.country);
      if (!directions[leg].returning && !domestic) abroad = true;
      const v = tracks[leg].points.at(-1)!.v;
      const away = Math.hypot(v[0] - origin[0], v[1] - origin[1], v[2] - origin[2]);
      if (away > reach) [reach, furthest] = [away, k];
      if (!name || directions[leg].returning || seen.has(name) || tracks[leg].km <= 100) return;
      seen.add(name);
      // A new country is the bigger story, but a new city at home still counts.
      fresh += domestic ? 0.35 : 1;
      if (!domestic) last = k;
    });
    // End on the last new place, or else the furthest one.
    const short = hasHome ? full.slice(0, (last < 0 ? furthest : last) + 1) : full;
    // For the way back, skip side trips that return to the same city.
    const homeward: number[] = [];
    for (let k = short.length, here = tracks[short.at(-1)!]; k < full.length; k++) {
      for (let later = full.length - 1; later > k; later--) {
        if (pauseBetween(here, tracks[full[later]]) !== HOLD) continue;
        k = later;
        break;
      }
      homeward.push(full[k]);
      here = tracks[full[k]];
    }
    const start = tracks[full[0]].points[0].time, end = tracks[full.at(-1)!].points.at(-1)!.time;
    return [{
      homeward, short, start, end, month: new Date(start).getMonth(),
      score: Math.sqrt(longest) * (1 + 0.6 * Math.min(3, fresh)) * (abroad ? 1 : 0.5)
        * (!hasHome || directions[full[0]].leaving ? 1 : 0.2),
    }];
  });
  type Journey = typeof candidates[number];
  const chosen: Journey[] = [];
  let legs: number[] = [];
  // Repeatedly take the best journey, valuing it less when the film already
  // has something from the same part of the year.
  const worth = (journey: Journey) => {
    const quiet = Math.min(30, ...chosen.map(c => Math.max(c.start - journey.end, journey.start - c.end) / DAY));
    const newMonth = chosen.every(c => c.month !== journey.month);
    return journey.score * Math.max(newMonth ? 0.9 : 0.05, quiet / 30);
  };
  const months = new Set<number>();
  for (let pool = candidates; pool.length;) {
    const best = pool.reduce((a, b) => worth(b) > worth(a) ? b : a);
    pool = pool.filter(journey => journey !== best);
    const next = [...legs, ...best.short].sort((a, b) => a - b);
    // Move briskly to reach another month, but don't rush just to add more.
    if (!fits(next, months.has(best.month) ? COMFORTABLE : SHORTEST, hasHome ? HOMECOMING : 0)) continue;
    chosen.push(best);
    months.add(best.month);
    legs = next;
  }
  // Land back home a few times: at the end of the last journey, then wherever
  // the film has gone longest without a return, preferring direct ones.
  const landed = new Set<Journey>();
  const returns = (journey: Journey) => journey.homeward.length > 0 && directions[journey.homeward.at(-1)!].returning;
  const finale = chosen.reduce<Journey | undefined>((a, b) => !a || b.start > a.start ? b : a, undefined);
  for (let pool = hasHome ? chosen.filter(returns) : []; pool.length && landed.size < LANDINGS;) {
    const need = (journey: Journey) => {
      if (journey === finale) return Infinity;
      const apart = Math.min(120, ...[...landed].map(other => Math.abs(other.end - journey.end) / DAY));
      return apart / journey.homeward.length ** 0.5;
    };
    const best = pool.reduce((a, b) => need(b) > need(a) ? b : a);
    pool = pool.filter(journey => journey !== best);
    const next = [...legs, ...best.homeward].sort((a, b) => a - b);
    if (!fits(next, SHORTEST)) continue;
    landed.add(best);
    legs = next;
  }
  // With time to spare, show the other journeys whole too.
  for (const { homeward } of chosen.filter(journey => !landed.has(journey)).sort((a, b) => b.score - a.score)) {
    const next = [...legs, ...homeward].sort((a, b) => a - b);
    if (fits(next, COMFORTABLE)) legs = next;
  }
  if (legs.length) return legs;
  const longest = [...all].sort((a, b) => tracks[b].km - tracks[a].km);
  let count = 1;
  while (count < longest.length && fits(longest.slice(0, count + 1).sort((a, b) => a - b), SHORTEST)) count++;
  return longest.slice(0, count).sort((a, b) => a - b);
}

// Give each featured leg time to be read, then spread the quieter ones over
// the pauses between them, in the order they happened.
export function schedule(tracks: Track[], featured: number[], seconds: number) {
  const gaps = featured.map((index, i) => i ? pauseBetween(tracks[featured[i - 1]], tracks[index]) : LEAD);
  const moving = seconds - TAIL - gaps.reduce((a, b) => a + b, 0);
  const least = Math.min(SHORTEST, moving / featured.length);
  const weights = featured.map(i => tracks[i].km ** 0.4);
  const total = weights.reduce((a, b) => a + b, 0);
  let clock = 0;
  featured.forEach((index, i) => {
    const track = tracks[index];
    track.featured = true;
    track.start = clock + gaps[i];
    track.end = track.start + least + (moving - least * featured.length) * weights[i] / total;
    clock = track.end;
  });
  let next = 0;
  tracks.forEach((track, i) => {
    if (track.featured) return void next++;
    const from = next ? tracks[featured[next - 1]] : undefined, to = tracks[featured[next]];
    const start = from?.end ?? 0, end = to?.start ?? seconds;
    const before = next ? featured[next - 1] : -1, after = featured[next] ?? tracks.length;
    track.start = track.end = start + (end - start) * (i - before) / (after - before);
  });
  return featured;
}
