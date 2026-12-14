"use client";

import { useEffect, useId, useRef, useState } from "react";
import { searchCities } from "@/lib/cities";
import { flagEmoji } from "@/lib/geo";
import type { Stop } from "@/lib/types";

export type PlaceHit = Pick<Stop, "name" | "city" | "country" | "code" | "lat" | "lon"> & { label?: string };

export function PlaceSearch({
  onPick,
  editing,
  onCancel,
}: {
  onPick: (place: PlaceHit) => void;
  editing?: Stop;
  onCancel?: () => void;
}) {
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [searching, setSearching] = useState(false);
  const value = query ?? editing?.name ?? "";
  const q = query?.trim() ?? "";
  const canSearch = q.length >= 2;

  useEffect(() => {
    if (!editing || !input.current) return;
    input.current.focus();
    input.current.select();
    input.current.scrollIntoView({ block: "center" });
  }, [editing?.id]);

  useEffect(() => {
    if (!canSearch) {
      setHits([]);
      setSearching(false);
      return;
    }
    const local: PlaceHit[] = searchCities(q);
    setHits(local);
    setSearching(true);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`, { signal: controller.signal });
        if (!res.ok) return;
        const remote = (await res.json()) as PlaceHit[];
        const merged = [...local];
        for (const item of remote) {
          if (!merged.some((hit) => hit.name === item.name && Math.abs(hit.lat - item.lat) < 0.2)) {
            merged.push(item);
          }
        }
        if (!controller.signal.aborted) setHits(merged.slice(0, 6));
      } catch {
        // Local results still work offline.
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 280);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [canSearch, q]);

  return (
    <div
      className="field search-card"
      onKeyDown={(event) => {
        if (event.key === "Escape") onCancel?.();
      }}
    >
      <div className="search-heading">
        <label htmlFor={inputId} className="field-label">
          {editing ? `Replace ${editing.name}` : "Add a destination"}
        </label>
        {onCancel && <button type="button" className="mini-action-btn" onClick={onCancel}>Cancel</button>}
      </div>
      <div className="search-input-wrap">
        <span className="search-icon" aria-hidden="true">🔍</span>
        <input
          id={inputId}
          ref={input}
          value={value}
          placeholder="Search city, landmark, or place…"
          onChange={(event) => setQuery(event.target.value)}
        />
        {value && (
          <button
            type="button"
            className="search-clear"
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              input.current?.focus();
            }}
          >
            ×
          </button>
        )}
      </div>
      {hits.length > 0 ? (
        <ul className="hits">
          {hits.map((hit) => (
            <li key={`${hit.name}-${hit.lat}-${hit.lon}`}>
              <button
                type="button"
                onClick={() => {
                  onPick(hit);
                  setQuery("");
                }}
              >
                <span className="hit-main">
                  <strong>{hit.code ? `${flagEmoji(hit.code)} ` : ""}{hit.name}</strong>
                  <span>{hit.label || hit.country}</span>
                </span>
                <span className="hit-add-pill">{editing ? "Replace" : "＋ Add"}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : canSearch ? (
        <p className="hint" role="status">{searching ? "Searching…" : "No matching places found."}</p>
      ) : null}
    </div>
  );
}
