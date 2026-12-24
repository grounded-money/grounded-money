// Generates the PWA icons as PNGs without native deps.
// Usage: node scripts/generate-icons.mjs  (run from web/)
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '../public/icons');
mkdirSync(outDir, { recursive: true });

const BG = [0x14, 0x20, 0x1d]; // --bg
const ACCENT = [0x5c, 0xc8, 0xb2]; // --accent

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let c = -1;
  for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size, pixel) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y, size);
      const o = rowStart + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Rounded-square background; centered accent "coin" ring.
function iconPixel(x, y, size) {
  const radius = size * 0.22;
  const inRoundRect =
    x >= radius && x < size - radius
      ? true
      : y >= radius && y < size - radius
        ? true
        : (x - radius) ** 2 + (y - radius) ** 2 <= radius ** 2 ||
          (x - (size - radius)) ** 2 + (y - radius) ** 2 <= radius ** 2 ||
          (x - radius) ** 2 + (y - (size - radius)) ** 2 <= radius ** 2 ||
          (x - (size - radius)) ** 2 + (y - (size - radius)) ** 2 <= radius ** 2;
  if (!inRoundRect) return [0, 0, 0, 0];

  const cx = size / 2;
  const cy = size / 2;
  const d = Math.hypot(x - cx, y - cy);
  const outer = size * 0.3;
  const inner = size * 0.2;
  if (d <= outer && d >= inner) return [...ACCENT, 255];
  if (d < inner * 0.55) return [...ACCENT, 255];
  return [...BG, 255];
}

for (const [name, size] of [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['icon-maskable-512.png', 512],
]) {
  writeFileSync(join(outDir, name), png(size, iconPixel));
  console.log(`wrote ${name}`);
}
