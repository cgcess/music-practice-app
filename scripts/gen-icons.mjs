// Renders assets/icon.svg into the four PNG icons in public/ (needs @resvg/resvg-js).
import { deflateSync } from "node:zlib";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const SAFE_RADIUS = 204.8; // maskable safe zone: central 80% circle of 512
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
// Opaque RGB PNG from `size` rows of RGB bytes.
function png(size, rgbRows) {
  const row = size * 3 + 1;
  const raw = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++) rgbRows[y].copy(raw, y * row + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const render = (svg, size) => new Resvg(svg, { fitTo: { mode: "width", value: size } }).render();

const svg = readFileSync(root("assets/icon.svg"), "utf8");

// Safe-zone check: render the art alone (bg line removed); no visible pixel may lie beyond the safe circle.
const artSvg = svg.split("\n").filter((l) => !l.includes('id="bg"')).join("\n");
if (artSvg === svg) throw new Error('icon.svg: no line with id="bg" found');
{
  const r = render(artSvg, 512);
  const px = r.pixels;
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 512; x++) {
      if (px[(y * 512 + x) * 4 + 3] === 0) continue;
      if (Math.hypot(x + 0.5 - 256, y + 0.5 - 256) > SAFE_RADIUS)
        throw new Error(`icon art outside maskable safe zone at (${x},${y})`);
    }
}

const targets = [
  ["public/icon-192.png", 192],
  ["public/icon-512.png", 512],
  ["public/icon-maskable-512.png", 512],
  ["public/apple-touch-icon.png", 180],
];
const outputs = targets.map(([file, size]) => {
  const px = render(svg, size).pixels;
  for (let i = 3; i < px.length; i += 4) if (px[i] !== 255) throw new Error(`${file}: transparent pixel`);
  const rows = [];
  for (let y = 0; y < size; y++) {
    const rgb = Buffer.alloc(size * 3);
    for (let x = 0; x < size; x++) for (let c = 0; c < 3; c++) rgb[x * 3 + c] = px[(y * size + x) * 4 + c];
    rows.push(rgb);
  }
  return [file, png(size, rows)];
});

// Write only after every check passed.
mkdirSync(root("public"), { recursive: true });
for (const [file, buf] of outputs) writeFileSync(root(file), buf);
