# Meridian — Your Odysseys, in Motion

**Live App:** [meridian.meetsid.dev](https://meridian.meetsid.dev/)

Turn any journey into a cinematic 3D globe or 2D map animation ready for sharing or presenting — plot flights, trains, and road trips in seconds.

Plot the places you visited, pick how you traveled between each leg, attach polaroid photos, score the trip with procedural soundtracks and vehicle sound effects, and export high-definition video directly from your browser. Sign in with Google via NextAuth to sync your routes and style settings across devices (powered by Netlify Blobs + IndexedDB + instant in-memory snapshot caching), while keeping personal stop photos private on your local device.

## Features

- **Meridian Rewind** — At `/rewind`, choose a Google Maps Timeline JSON (Android, iPhone, Takeout Records or monthly Semantic Location History). Only 2026 locations in your device’s local time are included. Play, pause or scrub through the preview, then download a silent 30-second vertical MP4 (1080×1920, 30 fps). Export requires WebCodecs with H.264 encoding over HTTPS or localhost. The file is processed in a browser worker and never synced to My Meridians. Review your routes before sharing: regular stops may be identifiable.
- **Installable Mobile PWA (Auto-Updating)** — Install Meridian directly to your home screen on mobile via the built-in install banner (captures native Android/Chrome/Edge `beforeinstallprompt` immediately on first visit and provides guided iOS Safari / mobile browser Home Screen steps) with an auto-updating Service Worker (`sw.js`) that activates new deployments automatically.
- **Cross-Device Route Sync & Local Photo Privacy** — Routes, stops, transport modes, and style settings sync across your laptop and mobile devices via your Google account (backed by Netlify Blobs, local IndexedDB offline caching, and instant in-memory/snapshot preloading). Personal photos attached to stops are never uploaded to any server and stay strictly in the browser where they were added.
- **Interactive 2D Route Studio & 3D WebGL Globe** — Plan routes on a fast 2D map editor with country/territory highlighting, drag-and-drop stop ordering, and instant preview on a 3D globe with satellite imagery and topographic relief shading.
- **5 Cartographic Themes & Custom Palettes** — Switch between `Earth` (3D satellite relief), `Eco`, `Night`, `Paper`, and `Cyber`, or customize ocean/backdrop, route line, and callout label hex colors.
- **3 Camera Perspectives** — Choose between `2D Overhead`, `3D Tilted` (cinematic pitch), and `3D Chase Cam` (dynamic heading follow) with configurable intro/outro zooms and animation speed (`0.5×` – `2.5×`).
- **12 Air, Land & Sea Transport Modes** — Combine airplanes, helicopters, high-speed trains, cars, buses, motorcycles, tuk-tuks, camper vans, bicycles, walking, boats, dotted arcs, or clean lines. Driving, cycling, and walking legs automatically trace real road geometry via OSRM with great-circle arc fallback.
- **Polaroid Photo Showcases** — Attach up to 12 photos per stop (up to 100 photos per Meridian) plus custom captions and emojis. Photos fan out as polaroid clusters during camera pauses and remain anchored as mini thumbnails along the route.
- **Procedural Soundtracks & Per-Leg Transport SFX** — Synthesize 8 beat-driven soundtracks (`Horizon Chill`, `Sunlit Tropics`, `Disco Strut`, `Night Drive 84`, `8-Bit Odyssey`, `Campfire Acoustic`, `Rainy Window Lo-Fi`, `Grand Vista`) pre-rendered off-thread via `OfflineAudioContext` for jitter-free mobile playback, plus realistic per-leg vehicle audio (jet turbines, helicopter rotors, rail clatter, engines, sails, footsteps, arrival chimes, and polaroid shutter clicks) using the Web Audio API.
- **Multi-Format Video & GIF Export** — Export in **MP4** (`H.264/AAC`), **MOV** (`QuickTime`), **WebM** (`VP9/Opus`), **MKV** (`Matroska`), or animated **GIF** across **16:9** landscape, **9:16** vertical (Reels / Shorts / TikTok), and **1:1** square at **768p** or **1080p Full HD** and **30 / 60 FPS**.
- **GPX, KML, GeoJSON, Google Maps & Plain-Text Import** — Drop recorded GPS tracks, paste a Google Maps `/dir/` URL, or describe an itinerary in plain text (e.g., `"Paris to Lyon by train -> Marseille by car"`).
- **Self-Contained Shareable Route Links** — Share any route via `/r/[code]` URLs that encode stops, transport legs, and styling directly in the link.
- **Private Admin Telemetry Dashboard** — Built-in `/admin` analytics dashboard (restricted to configured `ADMIN_EMAILS`) tracking sign-ins, saved Meridians, transport mode breakdown, theme popularity, and top corridors.
- **10 Languages** — Localized UI in English, Spanish, French, German, Portuguese, Japanese, Chinese, Korean, Hindi, and Arabic (with RTL layout support).

## Local Setup

Requires Node.js 20 or newer.

```bash
npm install
cp .env.example .env.local
```

Configure `.env.local`:

```ini
NEXTAUTH_URL=http://localhost:3456
NEXTAUTH_SECRET=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

# Optional: connect localhost directly to your live production Netlify Blobs store
NETLIFY_SITE_ID=
NETLIFY_AUTH_TOKEN=

# Optional: comma-separated list of admin emails allowed to view /admin telemetry
ADMIN_EMAILS=sidaxy@gmail.com
```

1. **Google OAuth (`NEXTAUTH_*` & `GOOGLE_*`)**:
   - `NEXTAUTH_SECRET` can be any long random string (e.g., `openssl rand -base64 32`).
   - In the [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create an OAuth 2.0 Client ID of type **Web application** and add `http://localhost:3456/api/auth/callback/google` (and `https://meridian.meetsid.dev/api/auth/callback/google` for production) to **Authorized redirect URIs**.
2. **Cross-Device Storage (`@netlify/blobs`)**:
   - **On Netlify (Production)**: Zero configuration is required. Netlify automatically provisions and injects the `meridian-projects` Netlify Blobs store context at runtime.
   - **On Localhost**: By default, if `NETLIFY_SITE_ID` and `NETLIFY_AUTH_TOKEN` are left blank, the dev server stores cloud-synced projects in a local `.data/cloud-projects.json` fallback file. If you want `localhost:3456` to sync directly with your live production Netlify Blobs store, add your Netlify **Project ID / Site ID** (`NETLIFY_SITE_ID`) and a **Personal Access Token** (`NETLIFY_AUTH_TOKEN`) to `.env.local`.
3. **Admin Telemetry (`ADMIN_EMAILS`)**:
   - Optional comma-separated list of Google account emails authorized to access `/admin` and `/api/admin/stats` (defaults to `sidaxy@gmail.com`).

Start the development server:

```bash
npm run dev
```

Open [http://localhost:3456](http://localhost:3456).

## Scripts

- `npm run dev` — Start the development server on port `3456`
- `npm run build` — Build the production Next.js application
- `npm start` — Start the production server on port `3456`

## Data & Attribution

Rewind's 3D globe uses NASA [Blue Marble](https://visibleearth.nasa.gov/collection/1484/blue-marble) imagery and [GEBCO elevation](https://visibleearth.nasa.gov/images/73934/topography), with city lights from NASA [Black Marble](https://visibleearth.nasa.gov/images/144897/earth-at-night-black-marble-2016-grayscale-maps) and populated places from [Natural Earth 1:10m](https://github.com/nvkelso/natural-earth-vector). Relief, dusk colours and lights are baked ahead of time into 50 local tiles. The browser downloads all of them for every import, so requests don't reveal a route, then decodes only those nearby. The preview and export require WebGL 2. The local place index also includes [GeoNames](https://www.geonames.org/) data ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) via `all-the-cities`, filtered to populations of 15,000+ and rounded to four decimal places. No map provider receives Timeline coordinates.

Busy years feature as many legs as stay readable, spread across the year and favouring long journeys and new countries. Each starts at home and runs unbroken to its last new or furthest stop; at least the last journey and a few others also show the way home, when recorded and time allows. When Timeline misses a flight or loses it midway, Rewind joins the recorded stops on either side with a direct leg if the gap is over 150 km and the timing is plausible; these legs count towards the totals. Other trips appear as thin lines and still count towards the totals. Captions name the city a stop belongs to: larger cities are matched first and from further away, airports search wider than road stops, and the nearest indexed town within 25 km is the fallback. Rewind estimates a home base from recurring departure areas and marks the public city centre, not a home address. The recap counts each city where at least two hours were spent, including the home city once, so everyday drives and later returns do not add it again. A train, road or flight stop counts the same way. Returns still contribute mileage, but the home area is excluded from the destination list and its country from the count abroad. Other domestic destinations still count. Without a recurring base the recap shows top locations instead.

Place labels show the city and its country's flag. Home shows the public city name, never an address. Flags are bundled locally from [flag-icons](https://github.com/lipis/flag-icons) ([MIT](public/rewind/flags-LICENSE.txt)).

To regenerate the checked-in assets, install `curl` and `sharp`, then run `npm install --no-save all-the-cities@3.1.0 flag-icons@7.10.0`, `node scripts/rewind-globe.mjs`, `node scripts/rewind-map.mjs` and `node scripts/rewind-flags.mjs`.

Country boundaries and land topology come from [Natural Earth](https://www.naturalearthdata.com/) via `world-atlas`. Satellite relief textures use NASA Blue Marble & ETOPO1 elevation data. Place search and reverse geocoding use [OpenStreetMap Nominatim](https://nominatim.org/) alongside a built-in instant gazetteer. Road, bike, and walking geometry uses [OSRM](https://project-osrm.org/). Please follow each service's usage policy.

## License

[MIT](LICENSE)
