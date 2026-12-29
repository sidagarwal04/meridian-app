// Build one local sheet so the browser never requests a user's country by name.
import { copyFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import sharp from "sharp";

const root = dirname(createRequire(import.meta.url).resolve("flag-icons/package.json"));
const dir = join(root, "flags/4x3");
const tiles = [];
for (const file of readdirSync(dir)) {
  if (!/^[a-z]{2}\.svg$/.test(file)) continue;
  const input = await sharp(join(dir, file)).resize(64, 48).png().toBuffer();
  tiles.push({ input, left: (file.charCodeAt(1) - 97) * 64, top: (file.charCodeAt(0) - 97) * 48 });
}
await sharp({ create: { width: 26 * 64, height: 26 * 48, channels: 4, background: "#0000" } })
  .composite(tiles).webp({ lossless: true }).toFile("public/rewind/flags.webp");
copyFileSync(join(root, "LICENSE"), "public/rewind/flags-LICENSE.txt");
