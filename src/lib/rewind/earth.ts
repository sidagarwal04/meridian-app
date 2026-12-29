// Orthographic projection with a fixed 16° tilt. Rotation only changes the
// longitude, so the per-pixel trigonometry is paid once, not once per frame.
function sphere(image: CanvasImageSource, diameter: number) {
  const canvas = document.createElement("canvas");
  const width = diameter > 720 ? 4096 : 2048;
  canvas.width = width;
  canvas.height = width / 2;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, width, width / 2);
  const texture = new Uint32Array(ctx.getImageData(0, 0, width, width / 2).data.buffer);
  canvas.width = canvas.height = diameter;
  const frame = ctx.createImageData(diameter, diameter);
  const pixels = new Uint32Array(frame.data.buffer);
  const lookup = new Uint32Array(pixels.length);
  const tilt = 16 * Math.PI / 180;
  const sin = Math.sin(tilt), cos = Math.cos(tilt);
  for (let row = 0; row < diameter; row++) {
    const y = 1 - (2 * row + 1) / diameter;
    for (let col = 0; col < diameter; col++) {
      const x = (2 * col + 1) / diameter - 1;
      const depth = 1 - x * x - y * y;
      if (depth < 0) continue;
      const z = Math.sqrt(depth);
      const lon = Math.atan2(x, z * cos - y * sin);
      const lat = Math.asin(y * cos + z * sin);
      const u = Math.floor(width * (0.5 + lon / (2 * Math.PI)));
      const v = Math.floor(width * (0.25 - lat / (2 * Math.PI)));
      lookup[row * diameter + col] = v * width + u;
    }
  }
  return (longitude: number) => {
    const shift = Math.round(longitude / 360 * width);
    const mask = width - 1; // power-of-two texture; wrap within each row
    for (let i = 0; i < pixels.length; i++) {
      const uv = lookup[i];
      if (uv) pixels[i] = texture[(uv & ~mask) + ((uv + shift) & mask)];
    }
    ctx.putImageData(frame, 0, 0);
    return canvas;
  };
}

export function createEarth(image: CanvasImageSource) {
  let surface: ReturnType<typeof sphere> | undefined;
  let diameter = 0;
  return (ctx: CanvasRenderingContext2D, longitude: number, radius: number) => {
    const size = ctx.canvas.width > 720 ? 1280 : 640;
    if (!surface || diameter !== size) {
      diameter = size;
      surface = sphere(image, size);
    }
    ctx.save();
    ctx.translate(540, 960);
    ctx.fillStyle = "#010307";
    ctx.fillRect(-540, -960, 1080, 1920);
    // Fixed stars, including when seeking backward or encoding a second pass.
    for (let i = 1; i <= 190; i++) {
      const x = (i * 739) % 1080 - 540;
      const y = (i * i * 113 + i * 377) % 1920 - 960;
      ctx.fillStyle = i % 5 ? "#bddaff75" : "#fff";
      ctx.fillRect(x, y, i % 3 + 1, i % 3 + 1);
    }
    const halo = ctx.createRadialGradient(0, 0, radius * 0.99, 0, 0, radius * 1.07);
    halo.addColorStop(0, "#83ccff");
    halo.addColorStop(0.32, "#348bdc55");
    halo.addColorStop(1, "#147acc00");
    ctx.fillStyle = halo;
    ctx.fillRect(-540, -960, 1080, 1920);
    ctx.drawImage(surface(longitude), -radius, -radius, radius * 2, radius * 2);
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.clip();
    const light = ctx.createLinearGradient(radius * 0.4, -radius * 0.8, -radius * 0.6, radius * 0.9);
    light.addColorStop(0, "#92caff1a");
    light.addColorStop(0.5, "#01143328");
    light.addColorStop(1, "#000619d9");
    ctx.fillStyle = light;
    ctx.fill();
    const air = ctx.createRadialGradient(0, 0, radius * 0.74, 0, 0, radius);
    air.addColorStop(0, "#3998ff00");
    air.addColorStop(0.82, "#3b9ae042");
    air.addColorStop(1, "#9cd9ffcf");
    ctx.fillStyle = air;
    ctx.fill();
    ctx.restore();
  };
}
