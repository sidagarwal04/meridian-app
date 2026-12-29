"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import "@fontsource/barlow-condensed/latin-600.css";
import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource/barlow-condensed/latin-800.css";
import { createIntro, createRenderer, destinationSummary, DURATION, FPS, planFilm, routeTiles, type Atlas, type Film } from "@/lib/rewind/film";
import { createFlag } from "@/lib/rewind/flag";
import { homeBadge } from "@/lib/rewind/home";
import { TILE_COLS, TILE_ROWS } from "@/lib/rewind/globe";
import { REWIND_YEAR } from "@/lib/rewind/period";
import type { Trip } from "@/lib/rewind/timeline";
import styles from "./rewind.module.css";

function Preview({ draw, busy }: { draw: ReturnType<typeof createRenderer>; busy: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const [playing, setPlaying] = useState(() => !matchMedia("(prefers-reduced-motion: reduce)").matches);
  const time = useRef(0);

  useEffect(() => {
    const ctx = canvas.current!.getContext("2d")!;
    const range = slider.current!;
    draw(ctx, time.current);
    if (!playing || busy) return;
    const start = performance.now() - time.current * 1000;
    let frame = 0;
    function tick(now: number) {
      // Follow the MP4 frame grid. Comparing successive RAF timestamps
      // directly drops a frame whenever a 33.33 ms interval is slightly short.
      const next = Math.min(Math.round((now - start) * FPS / 1000) / FPS, DURATION);
      if (next > time.current) {
        time.current = next;
        range.value = String(next);
        draw(ctx, next);
      }
      if (next === DURATION) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, busy, draw]);

  return (
    <div className={styles.player}>
      <canvas ref={canvas} width={720} height={1280} aria-label="Rewind video preview" />
      <div className={styles.controls}>
        <button type="button" aria-label="Play" title="Play" disabled={busy || playing} onClick={() => {
          if (time.current >= DURATION) {
            time.current = 0;
            slider.current!.value = "0";
          }
          setPlaying(true);
        }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M6 4a1 1 0 0 1 1.52-.85l13 8a1 1 0 0 1 0 1.7l-13 8A1 1 0 0 1 6 20Z" />
          </svg>
        </button>
        <button type="button" aria-label="Pause" title="Pause" disabled={busy || !playing} onClick={() => setPlaying(false)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <rect x="5" y="4" width="5" height="16" rx="1" />
            <rect x="14" y="4" width="5" height="16" rx="1" />
          </svg>
        </button>
        <input ref={slider} aria-label="Preview position in seconds" type="range" disabled={busy}
          defaultValue={0} min={0} max={DURATION} step={0.01}
          onChange={event => {
            setPlaying(false);
            time.current = event.target.valueAsNumber;
            draw(canvas.current!.getContext("2d")!, time.current);
          }} />
        <span>0:{DURATION}</span>
      </div>
    </div>
  );
}

function Recap({ film, atlas, reset }: { film: Film; atlas: Atlas; reset: () => void }) {
  const draw = useMemo(() => createRenderer(film, atlas), [film, atlas]);
  useEffect(() => draw.dispose, [draw]);
  const { label, flag } = useMemo(() => homeBadge(film.home?.country), [film.home]);
  const flagCanvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cloth = createFlag(atlas.flags, flag);
    const ctx = flagCanvas.current?.getContext("2d");
    if (!cloth || !ctx) return;
    ctx.clearRect(0, 0, 128, 120);
    ctx.drawImage(cloth.frame(0.4), 0, 0);
  }, [atlas.flags, flag]);
  const active = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const name = `Meridian-Rewind-${film.years}.mp4`;
  useEffect(() => () => {
    active.current?.abort();
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  async function download() {
    const controller = new AbortController();
    active.current = controller;
    setError("");
    setProgress(0);
    try {
      const { exportFilm } = await import("@/lib/rewind/export");
      const blob = await exportFilm(draw, setProgress, controller.signal);
      if (controller.signal.aborted) return;
      const href = URL.createObjectURL(blob);
      setUrl(href);
      const a = document.createElement("a");
      a.href = href;
      a.download = name;
      a.click();
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error && err.message === "unsupported"
        ? "H.264 export isn’t available in this browser. Try a recent desktop Chrome or Edge over HTTPS."
        : "The video couldn’t be encoded. Try closing other tabs or using desktop Chrome.");
    } finally {
      setProgress(null);
      active.current = null;
    }
  }

  return (
    <>
      <div className={styles.summary}>
        <strong>{Math.round(film.km).toLocaleString()} km</strong>
        <span>{film.count.toLocaleString()} {film.count === 1 ? "trip" : "trips"} · {film.years}</span>
      </div>
      <div className={styles.journey}>
        {film.home?.country && (
          <strong className={styles.homeBase}>
            {flag && atlas.flags && <canvas aria-hidden="true" ref={flagCanvas} className={styles.flag} width={128} height={120} />}
            <span>Home base</span> {label}
          </strong>
        )}
        {film.destinationCount > 0 && <span>{destinationSummary(film)}</span>}
        <span className={styles.note}>Review your journey before sharing.</span>
      </div>
      {progress !== null ? (
        <div className={styles.encoding}>
          <span role="status">Rendering MP4 · {progress}%</span>
          <button onClick={() => active.current?.abort()}>Cancel</button>
          <progress value={progress} max="100" />
        </div>
      ) : (
        <div className={styles.actions}>
          {url ? <a className={styles.cta} href={url} download={name}>Save MP4 again ↓</a>
            : <button className={styles.cta} onClick={download}>Download MP4 ↓</button>}
          <button onClick={reset}>Clear data</button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className={styles.stage}><Preview draw={draw} busy={progress !== null} /></div>
    </>
  );
}

async function loadImage(name: string) {
  const image = new Image();
  image.src = `/rewind/${name}.webp`;
  await image.decode();
  return image;
}

async function loadGlobe() {
  const [earth, height] = await Promise.all([
    loadImage("earth"), loadImage("height"),
    ...[600, 700, 800].map(weight => document.fonts.load(`${weight} 64px "Barlow Condensed"`).catch(() => [])),
  ]) as HTMLImageElement[];
  return { earth, height };
}

function Poster() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false, frame = 0;
    let dispose = () => {};
    loadGlobe().then(textures => {
      if (cancelled) return;
      const ctx = canvas.current!.getContext("2d")!;
      const draw = createIntro(textures, String(REWIND_YEAR));
      dispose = draw.dispose;
      const end = 1.6;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return draw(ctx, end);
      const start = performance.now();
      let last = -Infinity;
      function tick(now: number) {
        const time = Math.min(end, (now - start) / 1000);
        if (time - last >= 1 / FPS || time === end) {
          draw(ctx, time);
          last = time;
        }
        if (time < end) frame = requestAnimationFrame(tick);
      }
      frame = requestAnimationFrame(tick);
    }).catch(() => { /* Leave the static title visible if WebGL or a texture is unavailable. */ });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      dispose();
    };
  }, []);
  return (
    <div className={styles.poster} aria-hidden="true">
      <strong>{REWIND_YEAR}</strong>My year in motion
      <canvas ref={canvas} width={540} height={960} />
    </div>
  );
}

async function loadAtlas() {
  // Fetch every tile, whatever the route, so the requests reveal nothing
  // about where someone has been. Only nearby tiles are decoded.
  const [places, globe, flags, tiles] = await Promise.all([
    fetch("/rewind/places.json").then(response => response.json()), loadGlobe(),
    loadImage("flags").catch(() => undefined),
    Promise.all(Array.from({ length: TILE_COLS * TILE_ROWS }, async (_, i) => {
      const response = await fetch(`/rewind/tiles/${i}.webp`);
      if (!response.ok) throw new Error("tile");
      return response.blob();
    })),
  ]);
  return { ...globe, places, flags, blobs: tiles };
}

async function plan(trips: Trip[], { blobs, ...atlas }: Awaited<ReturnType<typeof loadAtlas>>) {
  const film = planFilm(trips, atlas.places);
  // Each decoded tile needs about 25 MB of GPU memory.
  const limit = matchMedia("(pointer: coarse)").matches ? 5 : 10;
  const tiles = new Map(await Promise.all(routeTiles(film, limit).map(async index =>
    [index, await createImageBitmap(blobs[index])] as const)));
  return { film, atlas: { ...atlas, tiles } satisfies Atlas };
}

export function Rewind() {
  const picker = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | null>(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [data, setData] = useState<{ film: Film; atlas: Atlas; partial: boolean } | null>(null);
  const film = data?.film;

  function reset() {
    worker.current?.terminate();
    worker.current = null;
    setData(null);
    setProgress(null);
    setError("");
  }
  useEffect(() => () => {
    worker.current?.terminate();
    worker.current = null;
  }, []);

  function open(file?: File) {
    if (!file || worker.current) return;
    if (!/\.json$/i.test(file.name)) return setError("Choose a .json file. Unzip your Google Takeout archive first.");
    setError("");
    setProgress(0);
    const task = new Worker(new URL("../../lib/rewind/import.worker.ts", import.meta.url));
    worker.current = task;
    const atlas = loadAtlas().catch(() => null);
    function fail(message: string) {
      if (task !== worker.current) return;
      reset();
      setError(message);
    }
    task.onerror = () => fail("The import stopped. Try again in a desktop browser with more free memory.");
    task.onmessage = async ({ data: result }) => {
      if (result.progress !== undefined) return setProgress(result.progress);
      task.terminate();
      if (result.error) return fail(result.error);
      if (!result.trips.length) return fail(`No trips of 5 km or more found in ${REWIND_YEAR}. Choose a Timeline export with paths or activities from ${REWIND_YEAR}.`);
      const loaded = await atlas;
      const map = loaded && await plan(result.trips, loaded).catch(() => null);
      if (!map) return fail("Couldn’t load the map. Check your connection and select your file again.");
      if (task !== worker.current) return;
      worker.current = null;
      setData({ ...map, partial: result.partial });
      setProgress(null);
    };
    task.postMessage(file);
  }

  return (
    <section className={styles.rewind}>
      <div className={styles.intro}>
        <span className={styles.kicker}>◀◀ &nbsp; MERIDIAN REWIND</span>
        <h1>{film ? <>Your {REWIND_YEAR} <em>Rewind.</em></> : <>Your {REWIND_YEAR},<br /><em>in {DURATION} seconds.</em></>}</h1>
        {!data && <p>Drop in your Google Maps Timeline. Watch your routes light up, trip by trip, in a vertical video made for sharing.</p>}
        {data?.partial && (
          <p role="status" className={styles.partial}>
            <strong>Partial Timeline.</strong> The file ended early. We used only complete records, so some trips or distances may be missing.
          </p>
        )}
        {film && data ? <Recap film={film} atlas={data.atlas} reset={reset} /> : (
          <>
            <div className={styles.stage}><Poster /></div>
            {progress !== null ? (
              <div className={styles.encoding}>
                <span role="status">{progress < 100 ? `Reading Timeline · ${progress}%` : "Tracing your trips…"}</span>
                <button onClick={reset}>Cancel</button>
                <progress max={100} value={progress} />
              </div>
            ) : (
              <button className={styles.drop} data-dragging={dragging} onClick={() => picker.current?.click()}
                onDragOver={e => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={e => { e.preventDefault(); setDragging(false); open(e.dataTransfer.files[0]); }}>
                <svg width="35" height="35" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M16 21V4m-7 7 7-7 7 7M4 20v5a3 3 0 0 0 3 3h18a3 3 0 0 0 3-3v-5" />
                </svg>
                <strong>Choose Timeline JSON</strong>
                <span>or drop a file here · Android, iPhone or Takeout</span>
              </button>
            )}
            <input ref={picker} hidden type="file" accept=".json,application/json"
              onChange={e => { open(e.target.files?.[0]); e.target.value = ""; }} />
            {error && <p role="alert">{error}</p>}
            <details>
              <summary>Where do I find my Timeline file?</summary>
              <p><b>Android</b> · Settings → Location → Location services → Timeline → Export Timeline data.</p>
              <p><b>iPhone</b> · Google Maps → profile photo → Settings → Personal content → Export Timeline data.</p>
              <p><b>Older Takeout archives</b> · Unzip Location History and select Records.json or a monthly Semantic Location History file.</p>
            </details>
          </>
        )}
        <div className={styles.note}>Your file stays on this device. No sign-in or cloud upload.</div>
        <div className={styles.spec}>1080 × 1920 &nbsp; / &nbsp; 30 FPS &nbsp; / &nbsp; H.264 MP4</div>
        <div className={styles.spec}>Imagery · NASA &nbsp; / &nbsp; Approximate place names · Natural Earth &amp; <a href="https://www.geonames.org/">GeoNames</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>)</div>
      </div>
    </section>
  );
}
