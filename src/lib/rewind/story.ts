import type { Track } from "./film";
import type { highlights } from "./highlights";

// A year can hold hundreds of trips, but thirty seconds only has room to show
// a dozen properly.
const LIMIT = 12;
const LEAD = 0.25;
const TAIL = 0.6;
const HOLD = 0.38;
const LEAP = 0.8;
const SHORTEST = 0.95;

// Pick whole journeys, from leaving home to coming back, so the story stays
// continuous. Distance matters, and so does going somewhere new.
export function chooseLegs(tracks: Track[], { directions, stops }: Pick<ReturnType<typeof highlights>, "directions" | "stops">) {
  if (tracks.length <= LIMIT) return tracks.map((_, i) => i);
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
  const ranked = journeys.map(legs => {
    const longest = Math.max(...legs.map(i => tracks[i].km));
    let fresh = 0;
    for (const i of legs) {
      const { name } = stops[i].to;
      if (!name || directions[i].returning || seen.has(name)) continue;
      seen.add(name);
      if (tracks[i].km > 100) fresh++;
    }
    // Leave out airport transfers and day trips within a longer journey.
    const main = legs.filter(i => tracks[i].km >= Math.max(20, longest * 0.12))
      .sort((a, b) => tracks[b].km - tracks[a].km).slice(0, 5);
    return { main, score: Math.sqrt(longest) * (1 + 0.6 * Math.min(3, fresh)) };
  }).filter(journey => journey.main.length).sort((a, b) => b.score - a.score);
  const chosen: number[] = [];
  for (const { main } of ranked) {
    if (chosen.length + main.length <= LIMIT) chosen.push(...main);
  }
  if (!chosen.length) chosen.push(...tracks.map((_, i) => i).sort((a, b) => tracks[b].km - tracks[a].km).slice(0, LIMIT));
  return chosen.sort((a, b) => a - b);
}

// Give each featured leg time to be read, then spread the quieter ones over
// the pauses between them, in the order they happened.
export function schedule(tracks: Track[], featured: number[], seconds: number) {
  const gaps = featured.map((index, i) => {
    if (!i) return LEAD;
    const a = tracks[featured[i - 1]].points.at(-1)!.v, b = tracks[index].points[0].v;
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 0.04 ? LEAP : HOLD;
  });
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
