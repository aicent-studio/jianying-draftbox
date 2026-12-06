import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..', 'src-tauri', 'icons');
const FAVICON_PATH = path.resolve(__dirname, '..', 'web', 'assets', 'favicon.png');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(path.dirname(FAVICON_PATH), { recursive: true });

// Minimal pure-Node PNG encoder (RGBA 8-bit)
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function clamp(v, lo = 0, hi = 1) {
  return v < lo ? lo : v > hi ? hi : v;
}
function mix(a, b, t) {
  return a + (b - a) * t;
}
function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

// 标准直边平滑圆角矩形 SDF（与 iOS / Win11 现代图标同款弧度，无发鼓、无外灰边）
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

// 凸多边形平滑圆角 SDF（屏幕坐标系顺时针顶点）
function sdRoundedConvexPoly(px, py, poly, inset, rad) {
  let maxEdge = -1e9;
  let sumSq = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const elen = Math.hypot(ex, ey);
    const nxE = ey / elen;
    const nyE = -ex / elen;
    const dist = (px - a[0]) * nxE + (py - a[1]) * nyE + inset + rad;
    if (dist > 0) sumSq += dist * dist;
    if (dist > maxEdge) maxEdge = dist;
  }
  return (maxEdge > 0 ? Math.sqrt(sumSq) : maxEdge) - rad;
}

function blendOver(dst, r, g, b, a) {
  const sa = clamp(a);
  const da = dst[3];
  const outA = sa + da * (1 - sa);
  if (outA < 1e-6) return;
  dst[0] = (r * sa + dst[0] * da * (1 - sa)) / outA;
  dst[1] = (g * sa + dst[1] * da * (1 - sa)) / outA;
  dst[2] = (b * sa + dst[2] * da * (1 - sa)) / outA;
  dst[3] = outA;
}

const PLAY_TRI = [
  [-0.085, -0.145],
  [ 0.145,  0.0],
  [-0.085,  0.145],
];

/**
 * 剪映草稿盒正式图标（方案 E · 电影胶片播放盒）
 * - 纯黑直边平滑圆角底板（无外灰边、无外投影，在 Windows 浅色/深色背景均锐利干净）
 * - 纯白电影胶片框 + 两侧各 3 枚等距齿孔 + 画幅居中圆角播放三角
 */
function sampleIcon(nx, ny, pxSize) {
  const aa = 1.8 / pxSize;
  const out = [0, 0, 0, 0];

  const dBase = sdRoundedBox(nx, ny, 0.88, 0.88, 0.40);
  const baseAlpha = 1 - smoothstep(-aa, aa, dBase);
  if (baseAlpha <= 0) return out;

  // 纯粹深邃暗黑底色（#15171C -> #090A0D）
  const tY = clamp((ny + 0.88) / 1.76);
  blendOver(out, mix(21, 9, tY), mix(23, 10, tY), mix(28, 13, tY), baseAlpha);

  // 电影胶片外框 + 两侧齿孔 + 中央画幅窗口
  const dFrame = sdRoundedBox(nx, ny, 0.56, 0.44, 0.12);
  let dHoles = 1e9;
  for (const sx of [-0.435, 0.435]) {
    for (const sy of [-0.255, 0, 0.255]) {
      dHoles = Math.min(dHoles, sdRoundedBox(nx - sx, ny - sy, 0.052, 0.068, 0.022));
    }
  }
  const dScreen = sdRoundedBox(nx, ny, 0.31, 0.32, 0.055);
  const dFilmShell = Math.max(dFrame, -dHoles, -dScreen);
  const dPlay = sdRoundedConvexPoly(nx, ny, PLAY_TRI, 0, 0.036);

  const dGlyph = Math.min(dFilmShell, dPlay);
  if (dGlyph < aa) {
    const a = 1 - smoothstep(-aa, aa, dGlyph);
    const g = clamp((ny + 0.46) / 0.92);
    blendOver(out, mix(255, 238, g), mix(255, 241, g), mix(255, 246, g), a);
  }

  return out;
}

function renderIconPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = size <= 48 ? 4 : size <= 128 ? 3 : 2;
  const invSs2 = 1 / (ss * ss);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = ((x + (sx + 0.5) / ss) / size) * 2 - 1;
          const v = ((y + (sy + 0.5) / ss) / size) * 2 - 1;
          const p = sampleIcon(u, v, size);
          r += p[0] * p[3];
          g += p[1] * p[3];
          b += p[2] * p[3];
          a += p[3];
        }
      }
      const idx = (y * size + x) * 4;
      const outA = a * invSs2;
      if (outA > 1e-6) {
        rgba[idx] = Math.round(clamp((r * invSs2) / outA, 0, 255));
        rgba[idx + 1] = Math.round(clamp((g * invSs2) / outA, 0, 255));
        rgba[idx + 2] = Math.round(clamp((b * invSs2) / outA, 0, 255));
        rgba[idx + 3] = Math.round(clamp(outA * 255, 0, 255));
      }
    }
  }
  return encodePng(size, size, rgba);
}

function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  const dir = Buffer.alloc(entries.length * 16);
  let offset = 6 + dir.length;
  for (let i = 0; i < entries.length; i++) {
    const { size, png } = entries[i];
    const base = i * 16;
    dir[base] = size >= 256 ? 0 : size;
    dir[base + 1] = size >= 256 ? 0 : size;
    dir[base + 2] = 0;
    dir[base + 3] = 0;
    dir.writeUInt16LE(1, base + 4);
    dir.writeUInt16LE(32, base + 6);
    dir.writeUInt32LE(png.length, base + 8);
    dir.writeUInt32LE(offset, base + 12);
    offset += png.length;
  }
  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

const sizes = [16, 24, 32, 48, 64, 128, 256];
const rendered = sizes.map((size) => ({ size, png: renderIconPng(size) }));
const png512 = renderIconPng(512);
const png32 = rendered.find((e) => e.size === 32).png;

fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), png512);
fs.writeFileSync(path.join(OUT_DIR, '128x128.png'), rendered.find((e) => e.size === 128).png);
fs.writeFileSync(path.join(OUT_DIR, '32x32.png'), png32);
fs.writeFileSync(path.join(OUT_DIR, 'icon.ico'), buildIco(rendered));
fs.writeFileSync(FAVICON_PATH, png32);

console.log('Generated Option E (Film Box) icons in', OUT_DIR, 'and favicon', FAVICON_PATH);
