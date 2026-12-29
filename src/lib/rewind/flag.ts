import type { homeBadge } from "./home";

type Tile = ReturnType<typeof homeBadge>["flag"];

// Pick a bright colour from the larger fields, not tiny details in the crest.
function pinColour(ctx: CanvasRenderingContext2D) {
  const pixels = ctx.getImageData(0, 0, 64, 48).data;
  let accent = "#86ffdf", best = 0;
  for (let y = 8; y < 48; y += 16) {
    for (let x = 8; x < 64; x += 16) {
      const i = (y * 64 + x) * 4;
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      const peak = Math.max(r, g, b);
      const score = (peak - Math.min(r, g, b)) * (r + g + b);
      if (score > best && pixels[i + 3] > 200) {
        best = score;
        const brighten = (v: number) => Math.round(55 + v * 200 / peak);
        accent = `rgb(${brighten(r)}, ${brighten(g)}, ${brighten(b)})`;
      }
    }
  }
  return accent;
}

export function createFlag(sheet: CanvasImageSource | undefined, tile: Tile) {
  if (!sheet || !tile) return null;
  const fabric = document.createElement("canvas");
  fabric.width = 64;
  fabric.height = 48;
  const source = fabric.getContext("2d")!;
  source.drawImage(sheet, tile.col * 64, tile.row * 48, 64, 48, 0, 0, 64, 48);
  const accent = pinColour(source);

  // Warp in integer columns offscreen so fractional preview scales never
  // expose seams. The left edge stays fixed as the wave travels to the right.
  const flag = document.createElement("canvas");
  flag.width = 128;
  flag.height = 120;
  const ctx = flag.getContext("2d")!;
  function frame(seconds: number) {
    const phase = seconds * Math.PI * 0.85;
    const wave = (u: number) => u * Math.PI * 2.25 - phase;
    ctx.clearRect(0, 0, 128, 120);
    for (let i = 0; i < 64; i++) {
      const u = i / 63;
      const offset = Math.round(10 * Math.sqrt(u) * Math.sin(wave(u)));
      ctx.drawImage(fabric, i, 0, 1, 48, i * 2, 12 + offset, 2, 96);
    }
    const light = ctx.createLinearGradient(0, 0, 128, 0);
    for (let i = 0; i <= 16; i++) {
      const shade = Math.cos(wave(i / 16));
      light.addColorStop(i / 16, shade > 0 ? `rgba(255,255,255,${0.26 * shade})` : `rgba(6,13,38,${-0.32 * shade})`);
    }
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, 128, 120);
    ctx.globalCompositeOperation = "source-over";
    return flag;
  }
  return { accent, frame };
}
