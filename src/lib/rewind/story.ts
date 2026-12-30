import type { Track } from "./film";
import type { highlights } from "./highlights";

// A year can hold hundreds of trips, but thirty seconds only has room to show
// a limited number properly.
const LEAD = 0.25;
const TAIL = 0.6;
const HOLD = 0.3;
const SHORTEST = 0.68;
const COMFORTABLE = 1;
const DAY = 86_400_000;

// Between scenes, pause briefly at a stop, or glide to a new starting point
// with more time the further away it is.
function pauseBetween(a: Track, b: Track) {
  const from = a.points.at(-1)!.v, to = b.points[0].v;
  const gap = Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]);
  return gap > 0.04 ? 0.5 + 0.35 * Math.min(1, gap) : HOLD;
}

// Pick journeys that start at home and run on without a break, spread over
// the year. Distance matters, and so does going somewhere new.
export function chooseLegs(
  tracks: Track[],
  { directions, stops, home }: Pick<ReturnType<typeof highlights>, "directions" | "stops" | "home">,
  seconds: number,
) {
  const all = tracks.map((_, i) => i);
  const fits = (legs: number[], pace: number) => LEAD + TAIL + legs.length * pace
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
    const start = tracks[full[0]].points[0].time, end = tracks[full.at(-1)!].points.at(-1)!.time;
    return [{
      full, start, end, month: new Date(start).getMonth(),
      // End on the last new place, or else the furthest one; then glide home.
      short: hasHome ? full.slice(0, (last < 0 ? furthest : last) + 1) : full,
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
    if (!fits(next, months.has(best.month) ? COMFORTABLE : SHORTEST)) continue;
    chosen.push(best);
    months.add(best.month);
    legs = next;
  }
  // With time to spare, show whole journeys, including the way home.
  for (const { full, short } of [...chosen].sort((a, b) => b.score - a.score)) {
    const next = [...legs, ...full.slice(short.length)].sort((a, b) => a - b);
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
