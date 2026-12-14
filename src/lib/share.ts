import { THEMES, defaultStyle, makeStop, uid, type Project, type Style, type ThemeId, type Transport } from "./types";

type Packed = {
  t: string;
  s: [string, string, string, number, number, string, string?][];
  l: Transport[];
  y: Style;
};

export function encodeRoute(project: Project) {
  const data: Packed = {
    t: project.title,
    s: project.stops.map((stop) => [
      stop.name, stop.country, stop.code, +stop.lat.toFixed(4), +stop.lon.toFixed(4), stop.emoji, stop.city ?? "",
    ]),
    l: project.legs.map((leg) => leg.transport),
    y: { ...project.style },
  };
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeRoute(code: string): Project | null {
  try {
    const padded = code.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((code.length + 3) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const data = JSON.parse(new TextDecoder().decode(bytes)) as Packed;
    if (!data.s?.length) return null;
    const stops = data.s.map(([name, country, codeName, lat, lon, emoji, city]) =>
      makeStop({ name, city: city || undefined, country, code: codeName, lat, lon, emoji })
    );
    const mergedStyle = { ...defaultStyle(), ...data.y, music: data.y?.music || "ambient" };
    const validTheme: ThemeId = mergedStyle.theme in THEMES ? mergedStyle.theme : "earth";
    return {
      id: uid("shared"),
      title: data.t || "Shared route",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      stops,
      legs: stops.slice(1).map((_, index) => ({ transport: data.l?.[index] || "plane" })),
      style: { ...mergedStyle, theme: validTheme },
    };
  } catch {
    return null;
  }
}
