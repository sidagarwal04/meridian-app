"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createRenderer, DURATION, FPS, planFilm, type Atlas, type Film } from "@/lib/rewind/film";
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
      const next = Math.min((now - start) / 1000, DURATION);
      if (next - time.current >= 1 / FPS || next === DURATION) {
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
      <canvas ref={canvas} width={540} height={960} aria-label="Rewind video preview" />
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
      <p>Includes trips of 5 km or more. Check the preview for sensitive locations before sharing.</p>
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

function Poster() {
  return (
    <div className={styles.poster} aria-hidden="true">
      <span>MERIDIAN &nbsp; / &nbsp; REWIND</span>
      <svg viewBox="0 0 360 500" fill="none">
        <defs>
          <linearGradient id="ribbon" x1="0" x2="1" y1="1" y2="0">
            <stop stopColor="#517eff" /><stop offset=".48" stopColor="#a2fff3" /><stop offset="1" stopColor="#eeff76" />
          </linearGradient>
        </defs>
        {Array.from({ length: 11 }, (_, i) => (
          <path key={i} d={`M-35 ${395 + i * 6} C520 ${70 + i * 12} -160 ${479 - i * 9} 395 ${21 + i * 5}`}
            stroke="url(#ribbon)" opacity={1 - i * 0.065} strokeWidth={i === 0 ? 4 : 1.6} />
        ))}
      </svg>
      <strong>In<br /><em>motion.</em></strong>
      <span>9:16 &nbsp; / &nbsp; 00:{DURATION}</span>
    </div>
  );
}

async function loadAtlas(): Promise<Atlas> {
  const image = new Image();
  image.src = "/rewind/atlas.webp";
  const [places] = await Promise.all([
    fetch("/rewind/places.json").then(response => response.json()), image.decode(),
  ]);
  return { image, places };
}

export function Rewind() {
  const picker = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | null>(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [data, setData] = useState<{ trips: Trip[]; atlas: Atlas; partial: boolean } | null>(null);
  const film = useMemo(() => data && planFilm(data.trips), [data]);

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
      const map = await atlas;
      if (!map) return fail("Couldn’t load the map. Check your connection and select your file again.");
      if (task !== worker.current) return;
      worker.current = null;
      setData({ trips: result.trips, atlas: map, partial: result.partial });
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
      </div>
    </section>
  );
}
