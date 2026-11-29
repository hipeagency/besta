/* Motor de revelado de fotos: RAW de Sony (.ARW) y fotos de móvil.
   Todo pasa en el navegador de quien edita; no se sube ninguna foto.
   - RAW: descodifica el mosaico Bayer (incluido el cRAW comprimido de
     Sony), lo pasa a color con la matriz de la cámara e interpola a
     resolución completa con Malvar-He-Cutler.
   - Revelado: exposición con hombro para recuperar luces, tono, color,
     HSL por bandas, virado, curvas por canal, mate, grano, viñeta.
   Sin dependencias: lo usan la pantalla (vista previa) y el worker
   (abrir, 100 % y exportar). */

/* ---------- tipos ---------- */
export interface Params {
  ev: number; rec: number; con: number; hl: number; sh: number; wh: number; bl: number;
  temp: number; tint: number; vib: number; sat: number; bw: number;
  hH: number; hA: number; sH: number; sA: number;
  mat: number; grain: number; vig: number; shp: number;
  fR: number; fG: number; fB: number; wR: number; wG: number; wB: number;
  hsl: number[];
  aspect: Aspect; cx: number; cy: number; rot: number; ang: number; cz: number;
  /** Recorte elegido a mano: [x, y, ancho, alto] en fracciones de la vista enderezada; null = el automático. */
  crop: number[] | null;
}
export type Aspect = "libre" | "orig" | "4:5" | "1:1" | "9:16" | "1.91:1" | "16:9" | "3:2";
export interface Img { w: number; h: number; data: Float32Array }
export interface Rect { x: number; y: number; w: number; h: number }
interface RawInfo { w: number; h: number; comp: number; bps: number; off: number; count: number; curve: number[] | null; cfa: number[] }
export interface ArwInfo { model: string; orient: number; raw: RawInfo | null; jpeg: { off: number; len: number } | null }
export interface RawSource { kind: "raw"; w: number; h: number; stride: number; rows: number; raw: Uint16Array; black: number; white: number; cfa: number[]; M: number[][] }
export interface ImgSource { kind: "img"; w: number; h: number; rgba: Uint8ClampedArray }
export type Source = RawSource | ImgSource;

/* Lo que forma parte de un «look» y lo que es de cada foto. */
export const PHOTO_KEYS = ["ev", "aspect", "cx", "cy", "rot", "ang", "cz", "crop"] as const;
export type LookParams = Omit<Params, typeof PHOTO_KEYS[number]>;

export const DEF: Params = {
  ev: 0, rec: 40, con: 0, hl: 0, sh: 0, wh: 0, bl: 0, temp: 0, tint: 0, vib: 0, sat: 0, bw: 0,
  hH: 40, hA: 0, sH: 210, sA: 0, mat: 0, grain: 0, vig: 0, shp: 25,
  fR: 0, fG: 0, fB: 0, wR: 0, wG: 0, wB: 0, hsl: new Array(24).fill(0),
  aspect: "orig", cx: 0, cy: 0, rot: 0, ang: 0, cz: 1, crop: null,
};
export function cloneP(p?: Partial<Params>): Params {
  const crop = p?.crop && p.crop.length === 4 && p.crop.every(Number.isFinite) ? p.crop.slice() : null;
  return { ...DEF, ...p, hsl: (p?.hsl && p.hsl.length === 24 ? p.hsl : DEF.hsl).slice(), crop };
}
export function lookOf(p: Partial<Params>): LookParams {
  const o = cloneP(p) as Partial<Params>;
  for (const k of PHOTO_KEYS) delete o[k];
  return o as LookParams;
}
/** El look de `look` sobre la foto `p` (conserva exposición y encuadre). */
export function withLook(p: Params, look: Partial<Params>): Params {
  const keep: Partial<Params> = {};
  for (const k of PHOTO_KEYS) (keep as Record<string, unknown>)[k] = p[k];
  return cloneP({ ...look, ...keep });
}

/* ---------- ARW (TIFF) ---------- */
const CAM: Record<string, number[]> = {
  "ILCE-6300": [5973, -1695, -419, -3826, 11797, 2293, -639, 1398, 5789],
  "ILCE-6500": [5973, -1695, -419, -3826, 11797, 2293, -639, 1398, 5789],
};

export function parseARW(buf: ArrayBuffer): ArwInfo {
  const dv = new DataView(buf), len = buf.byteLength;
  if (len < 16) throw new Error("archivo vacío");
  const le = dv.getUint16(0) === 0x4949;
  const u16 = (o: number) => dv.getUint16(o, le), u32 = (o: number) => dv.getUint32(o, le);
  const SZ = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];
  const ifds: Record<number, number[] | string>[] = [], seen = new Set<number>();
  const readIFD = (off: number, depth: number): void => {
    if (!off || seen.has(off) || off + 2 > len || depth > 6) return;
    seen.add(off);
    const n = u16(off); if (n > 500 || off + 2 + 12 * n > len) return;
    const t: Record<number, number[] | string> = {};
    for (let i = 0; i < n; i++) {
      const p = off + 2 + 12 * i, tag = u16(p), ty = u16(p + 2), c = u32(p + 4);
      const sz = (SZ[ty] || 1) * c, vo = sz <= 4 ? p + 8 : u32(p + 8);
      if (vo + Math.min(sz, 64) > len) continue;
      if (ty === 2) { let s = ""; for (let k = 0; k < c - 1 && k < 64; k++) s += String.fromCharCode(dv.getUint8(vo + k)); t[tag] = s.replace(/\0/g, "").trim(); continue; }
      const v: number[] = [];
      for (let k = 0; k < Math.min(c, 16); k++) v.push(ty === 3 ? u16(vo + 2 * k) : (ty === 4 || ty === 13) ? u32(vo + 4 * k) : dv.getUint8(vo + k));
      t[tag] = v;
    }
    ifds.push(t);
    const sub = t[0x14a]; if (Array.isArray(sub)) for (const s of sub) readIFD(s, depth + 1);
    const ex = t[0x8769]; if (Array.isArray(ex)) readIFD(ex[0], depth + 1);
    readIFD(u32(off + 2 + 12 * n), depth);
  };
  readIFD(u32(4), 0);
  const num = (t: Record<number, number[] | string>, k: number) => { const v = t[k]; return Array.isArray(v) ? v : null; };
  let model = "", raw: RawInfo | null = null, jpeg: ArwInfo["jpeg"] = null;
  for (const t of ifds) {
    if (typeof t[0x110] === "string" && !model) model = t[0x110] as string;
    const jo = num(t, 0x201), jl = num(t, 0x202);
    if (jo && jl && (!jpeg || jl[0] > jpeg.len)) jpeg = { off: jo[0], len: jl[0] };
    const W = num(t, 0x100), H = num(t, 0x101), O = num(t, 0x111), C = num(t, 0x103);
    if (W && H && O && C) {
      const w = W[0], h = H[0], comp = C[0];
      if ((comp === 32767 || comp === 1) && w > 1000 && (!raw || w * h > raw.w * raw.h))
        raw = { w, h, comp, bps: num(t, 0x102)?.[0] ?? 12, off: O[0], count: num(t, 0x117)?.[0] ?? 0, curve: num(t, 0x7010), cfa: num(t, 0x828e) ?? [0, 1, 1, 2] };
    }
  }
  const o = ifds[0] ? num(ifds[0], 0x112) : null;
  return { model, orient: o ? o[0] : 1, raw, jpeg };
}

function camMatrix(model: string): number[][] {
  const m = CAM[model] ?? CAM["ILCE-6300"];
  const cx = [[m[0], m[1], m[2]], [m[3], m[4], m[5]], [m[6], m[7], m[8]]].map(r => r.map(v => v / 10000));
  const xr = [[0.412453, 0.35758, 0.180423], [0.212671, 0.71516, 0.072169], [0.019334, 0.119193, 0.950227]];
  const cr = [0, 1, 2].map(i => [0, 1, 2].map(j => cx[i][0] * xr[0][j] + cx[i][1] * xr[1][j] + cx[i][2] * xr[2][j]));
  const pre = cr.map(r => 1 / (r[0] + r[1] + r[2]));
  const n = cr.map((r, i) => r.map(v => v * pre[i]));
  const [a, b, c] = n[0], [d, e, f] = n[1], [g, h, k] = n[2];
  const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g);
  const inv = [[e * k - f * h, c * h - b * k, b * f - c * e], [f * g - d * k, a * k - c * g, c * d - a * f], [d * h - e * g, b * g - a * h, a * e - b * d]].map(r => r.map(v => v / det));
  const wb = pre.map(p => p / pre[1]);
  return inv.map(r => r.map((v, j) => v * wb[j]));
}

export function decodeMosaic(buf: ArrayBuffer, info: ArwInfo): RawSource {
  const R = info.raw; if (!R) throw new Error("no encuentro datos RAW en este archivo");
  const { w, h, off } = R, u8 = new Uint8Array(buf);
  const cRAW = R.comp === 32767 && R.count < w * h * 1.5;
  let black: number, white: number, curve: Int32Array | null = null;
  if (cRAW) {
    const sc = [0, 0, 0, 0, 0, 4095];
    if (R.curve) for (let i = 0; i < 4; i++) sc[i + 1] = (R.curve[i] >> 2) & 0xfff;
    curve = new Int32Array(0x4001);
    for (let i = 0; i < curve.length; i++) curve[i] = i;
    for (let i = 0; i < 5; i++) for (let j = sc[i] + 1; j <= sc[i + 1]; j++) curve[j] = curve[j - 1] + (1 << i);
    black = 128; white = 4095;
  } else { black = R.bps >= 14 ? 512 : 128; white = R.bps >= 14 ? 16383 : 4095; }
  if (off + (cRAW ? w * h : w * h * 2) > u8.length) throw new Error("el RAW está incompleto");
  const raw = new Uint16Array(w * h + 64), pix = new Int32Array(16);
  if (cRAW && curve) {
    for (let r = 0; r < h; r++) {
      const ro = r * w;
      for (let col = 0, dp = off + r * w; col < w - 30; dp += 16) {
        const val = (u8[dp] | u8[dp + 1] << 8 | u8[dp + 2] << 16 | u8[dp + 3] << 24) >>> 0;
        const max = val & 0x7ff, min = (val >>> 11) & 0x7ff, imax = (val >>> 22) & 0xf, imin = (val >>> 26) & 0xf;
        let sh = 0; while (sh < 4 && (0x80 << sh) <= max - min) sh++;
        for (let i = 0, bit = 30; i < 16; i++) {
          if (i === imax) pix[i] = max;
          else if (i === imin) pix[i] = min;
          else { const q = dp + (bit >> 3); let p = ((((u8[q] | u8[q + 1] << 8) >> (bit & 7)) & 0x7f) << sh) + min; if (p > 0x7ff) p = 0x7ff; pix[i] = p; bit += 7; }
        }
        for (let i = 0; i < 16; i++, col += 2) raw[ro + col] = curve[pix[i] << 1] >> 2;
        col -= (col & 1) ? 1 : 31;
      }
    }
  } else {
    for (let r = 0; r < h; r++) { const b = off + r * w * 2, ro = r * w; for (let x = 0; x < w; x++) raw[ro + x] = u8[b + 2 * x] | u8[b + 2 * x + 1] << 8; }
  }
  // Sony guarda unas columnas y filas de más (6048×4024 → 6000×4000).
  const aw = w % 100 === 48 ? w - 48 : w, ah = h % 100 === 24 ? h - 24 : h;
  return { kind: "raw", w: aw, h: ah, stride: w, rows: h, raw, black, white, cfa: R.cfa, M: camMatrix(info.model) };
}

function camToRGB(cR: number, cG: number, cB: number, t: number, M: number[][], out: Float32Array, o: number) {
  if (cR < 0) cR = 0; if (cG < 0) cG = 0; if (cB < 0) cB = 0;
  let r = M[0][0] * cR + M[0][1] * cG + M[0][2] * cB, g = M[1][0] * cR + M[1][1] * cG + M[1][2] * cB, b = M[2][0] * cR + M[2][1] * cG + M[2][2] * cB;
  if (t > 0.8) { // cerca de quemarse: a neutro, para que no salgan manchas magenta
    let k = Math.min(1, (t - 0.8) / 0.2); k = k * k * (3 - 2 * k);
    const L = Math.max(0.2126 * r + 0.7152 * g + 0.0722 * b, cG);
    r += (L - r) * k; g += (L - g) * k; b += (L - b) * k;
  }
  out[o] = r > 0 ? r : 0; out[o + 1] = g > 0 ? g : 0; out[o + 2] = b > 0 ? b : 0;
}

/* Media resolución (cada 2×2 del mosaico = un píxel): rápida, para editar. */
function halfFromMosaic(S: RawSource): Img {
  const W2 = S.w >> 1, H2 = S.h >> 1, out = new Float32Array(W2 * H2 * 3);
  const { raw, stride, black, cfa, M } = S, sc = 1 / (S.white - S.black);
  const iR = cfa.indexOf(0), iB = cfa.indexOf(2), q = [0, 0, 0, 0];
  for (let y = 0; y < H2; y++) {
    const o0 = 2 * y * stride, o1 = o0 + stride;
    for (let x = 0; x < W2; x++) {
      q[0] = raw[o0 + 2 * x]; q[1] = raw[o0 + 2 * x + 1]; q[2] = raw[o1 + 2 * x]; q[3] = raw[o1 + 2 * x + 1];
      let cG = 0;
      for (let k = 0; k < 4; k++) if (cfa[k] === 1) cG += (q[k] - black) * sc;
      camToRGB((q[iR] - black) * sc, cG * 0.5, (q[iB] - black) * sc, (Math.max(q[0], q[1], q[2], q[3]) - black) * sc, M, out, (y * W2 + x) * 3);
    }
  }
  return { w: W2, h: H2, data: out };
}

/* Una fila a resolución completa, interpolada con Malvar-He-Cutler. */
function rawRow(S: RawSource, y: number, x0: number, x1: number, out: Float32Array) {
  const { raw, stride, black, cfa, M, rows } = S, sc = 1 / (S.white - S.black);
  const Y = (k: number) => Math.min(rows - 1, Math.max(0, y + k)) * stride;
  const rm2 = Y(-2), rm1 = Y(-1), r0 = Y(0), rp1 = Y(1), rp2 = Y(2), W = stride - 1;
  for (let x = x0, o = 0; x < x1; x++, o += 3) {
    const xm2 = x < 2 ? 0 : x - 2, xm1 = x < 1 ? 0 : x - 1, xp1 = x + 1 > W ? W : x + 1, xp2 = x + 2 > W ? W : x + 2;
    const C = raw[r0 + x], N = raw[rm1 + x], S_ = raw[rp1 + x], E = raw[r0 + xp1], Wv = raw[r0 + xm1];
    const N2 = raw[rm2 + x], S2 = raw[rp2 + x], E2 = raw[r0 + xp2], W2 = raw[r0 + xm2];
    const D = raw[rm1 + xm1] + raw[rm1 + xp1] + raw[rp1 + xm1] + raw[rp1 + xp1];
    const c = cfa[((y & 1) << 1) | (x & 1)];
    let R: number, G: number, B: number;
    if (c === 1) {
      const hc = cfa[((y & 1) << 1) | ((x ^ 1) & 1)];
      const hz = (5 * C + 4 * (E + Wv) - D - (E2 + W2) + 0.5 * (N2 + S2)) / 8;
      const vt = (5 * C + 4 * (N + S_) - D - (N2 + S2) + 0.5 * (E2 + W2)) / 8;
      G = C; if (hc === 0) { R = hz; B = vt; } else { B = hz; R = vt; }
    } else {
      G = (4 * C + 2 * (N + S_ + E + Wv) - (N2 + S2 + E2 + W2)) / 8;
      const other = (6 * C + 2 * D - 1.5 * (N2 + S2 + E2 + W2)) / 8;
      if (c === 0) { R = C; B = other; } else { B = C; R = other; }
    }
    camToRGB((R - black) * sc, (G - black) * sc, (B - black) * sc, (Math.max(C, R, G, B) - black) * sc, M, out, o);
  }
}

/* ---------- fotos de móvil (JPG/PNG/WebP ya decodificadas) ---------- */
const SRGB_LIN = (() => { const t = new Float32Array(256); for (let i = 0; i < 256; i++) { const v = i / 255; t[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); } return t; })();
export const imgSource = (rgba: Uint8ClampedArray, w: number, h: number): ImgSource => ({ kind: "img", w, h, rgba });
function imgRow(S: ImgSource, y: number, x0: number, x1: number, out: Float32Array) {
  const d = S.rgba; let s = (y * S.w + x0) * 4;
  for (let x = x0, o = 0; x < x1; x++, o += 3, s += 4) { out[o] = SRGB_LIN[d[s]]; out[o + 1] = SRGB_LIN[d[s + 1]]; out[o + 2] = SRGB_LIN[d[s + 2]]; }
}
const srcRow = (S: Source, y: number, x0: number, x1: number, out: Float32Array) => S.kind === "raw" ? rawRow(S, y, x0, x1, out) : imgRow(S, y, x0, x1, out);

/** Imagen de trabajo (≤ 3000 px de lado) para editar con fluidez. */
export function baseOf(S: Source): Img {
  if (S.kind === "raw") return halfFromMosaic(S);
  const f = Math.max(1, Math.ceil(Math.max(S.w, S.h) / 3000)), W = Math.floor(S.w / f), H = Math.floor(S.h / f);
  const out = new Float32Array(W * H * 3), row = new Float32Array(S.w * 3), n = 1 / (f * f);
  for (let y = 0; y < H; y++) for (let j = 0; j < f; j++) {
    imgRow(S, y * f + j, 0, W * f, row);
    for (let x = 0; x < W; x++) { const d = (y * W + x) * 3; for (let i = 0; i < f; i++) { const s = (x * f + i) * 3; out[d] += row[s] * n; out[d + 1] += row[s + 1] * n; out[d + 2] += row[s + 2] * n; } }
  }
  return { w: W, h: H, data: out };
}

/* ---------- geometría ---------- */
export const ORIENT_ROT: Record<number, number> = { 1: 0, 3: 2, 6: 1, 8: 3 };
export const mod4 = (k: number) => ((k % 4) + 4) % 4;
export function rotateImg(img: Img, k: number): Img {
  k = mod4(k); if (!k) return img;
  const { w, h, data } = img, W = k === 2 ? w : h, H = k === 2 ? h : w, out = new Float32Array(data.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let X: number, Y: number;
    if (k === 1) { X = h - 1 - y; Y = x; } else if (k === 2) { X = w - 1 - x; Y = h - 1 - y; } else { X = y; Y = w - 1 - x; }
    const s = (y * w + x) * 3, d = (Y * W + X) * 3;
    out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2];
  }
  return { w: W, h: H, data: out };
}
export function downscale(img: Img, maxSide: number): Img {
  const f = Math.max(1, Math.ceil(Math.max(img.w, img.h) / maxSide));
  if (f === 1) return img;
  const W = Math.floor(img.w / f), H = Math.floor(img.h / f), out = new Float32Array(W * H * 3), n = 1 / (f * f);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < f; j++) { let s = ((y * f + j) * img.w + x * f) * 3; for (let i = 0; i < f; i++, s += 3) { r += img.data[s]; g += img.data[s + 1]; b += img.data[s + 2]; } }
    const d = (y * W + x) * 3; out[d] = r * n; out[d + 1] = g * n; out[d + 2] = b * n;
  }
  return { w: W, h: H, data: out };
}
/** Rectángulo en la imagen ya girada `k` cuartos → rectángulo en la fuente. */
export function rectToSource(r: Rect, k: number, sw: number, sh: number): Rect {
  k = mod4(k);
  if (k === 0) return { ...r };
  if (k === 1) return { x: r.y, y: sh - r.x - r.w, w: r.h, h: r.w };
  if (k === 2) return { x: sw - r.x - r.w, y: sh - r.y - r.h, w: r.w, h: r.h };
  return { x: sw - r.y - r.h, y: r.x, w: r.h, h: r.w };
}
export const ASPECTS: { id: Aspect; label: string; r: number }[] = [
  { id: "libre", label: "libre", r: 0 }, { id: "orig", label: "original", r: 0 },
  { id: "4:5", label: "4:5 · post", r: 4 / 5 }, { id: "1:1", label: "1:1", r: 1 }, { id: "9:16", label: "9:16 · stories", r: 9 / 16 },
  { id: "1.91:1", label: "1.91:1", r: 1.91 }, { id: "16:9", label: "16:9", r: 16 / 9 }, { id: "3:2", label: "3:2", r: 3 / 2 },
];
/** Proporción que manda al recortar (null = libre). */
export const ratioOf = (P: Params, FW: number, FH: number): number | null =>
  P.aspect === "libre" ? null : P.aspect === "orig" ? FW / FH : ASPECTS.find(a => a.id === P.aspect)?.r ?? null;
/* Encuadre final sobre la imagen ya girada FW×FH: se endereza `ang` grados,
   el recorte (proporción, acercado `cz`) es el mayor que cabe sin esquinas
   vacías y se mueve con cx/cy (−1…1) solo hasta donde sigue cabiendo.
   (tu, tv): centro del recorte respecto al centro de la imagen, en la imagen;
   (dx, dy): el mismo centro en la vista enderezada. */
export interface Geom { th: number; cw: number; ch: number; tu: number; tv: number; dx: number; dy: number; a: number; b: number }
export function geom(FW: number, FH: number, P: Params): Geom {
  const th = (P.ang || 0) * Math.PI / 180, c = Math.cos(th), s = Math.sin(th), ac = Math.abs(c), as = Math.abs(s);
  const r = ASPECTS.find(x => x.id === P.aspect)?.r || FW / FH;
  const hm = Math.min(FW / (r * ac + as), FH / (r * as + ac)), z = Math.max(1, P.cz || 1);
  const ch = hm / z, cw = r * ch;
  const a = Math.max(0, FW / 2 - (cw / 2) * ac - (ch / 2) * as), b = Math.max(0, FH / 2 - (cw / 2) * as - (ch / 2) * ac);
  const tu = (P.cx || 0) * a, tv = (P.cy || 0) * b;
  return { th, cw, ch, tu, tv, dx: tu * c - tv * s, dy: tu * s + tv * c, a, b };
}
export const hasFrame = (P: Params) => !!P.crop || (P.aspect !== "orig" && P.aspect !== "libre") || !!P.ang || (P.cz || 1) > 1;

/* El recorte final en la vista enderezada (coordenadas de FW×FH, esquina
   arriba-izquierda) y su centro en la imagen sin enderezar (tu, tv). */
export interface Frame { th: number; x: number; y: number; w: number; h: number; tu: number; tv: number }
export function frameOf(FW: number, FH: number, P: Params): Frame {
  const th = (P.ang || 0) * Math.PI / 180;
  let x: number, y: number, w: number, h: number;
  if (P.crop) { x = P.crop[0] * FW; y = P.crop[1] * FH; w = P.crop[2] * FW; h = P.crop[3] * FH; }
  else { const g = geom(FW, FH, P); w = g.cw; h = g.ch; x = FW / 2 + g.dx - w / 2; y = FH / 2 + g.dy - h / 2; }
  const dx = x + w / 2 - FW / 2, dy = y + h / 2 - FH / 2, c = Math.cos(th), s = Math.sin(th);
  return { th, x, y, w, h, tu: dx * c + dy * s, tv: -dx * s + dy * c };
}
export interface Box { x: number; y: number; w: number; h: number }
/** ¿El recuadro cae entero dentro de la foto enderezada `th`? */
export function insideImage(FW: number, FH: number, th: number, r: Box): boolean {
  const c = Math.cos(th), s = Math.sin(th), e = 0.5;
  for (const [X, Y] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]) {
    const vx = X - FW / 2, vy = Y - FH / 2, u = vx * c + vy * s, v = -vx * s + vy * c;
    if (Math.abs(u) > FW / 2 + e || Math.abs(v) > FH / 2 + e) return false;
  }
  return true;
}
/** El recuadro, encogido sobre su centro lo justo para que quepa (o el mayor centrado si no). */
export function fitBox(FW: number, FH: number, th: number, r: Box, ratio: number | null): Box {
  if (insideImage(FW, FH, th, r)) return r;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, at = (k: number) => ({ x: cx - r.w * k / 2, y: cy - r.h * k / 2, w: r.w * k, h: r.h * k });
  if (insideImage(FW, FH, th, at(0.05))) { let lo = 0.05, hi = 1; for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (insideImage(FW, FH, th, at(m))) lo = m; else hi = m; } return at(lo); }
  return maxBox(FW, FH, th, ratio ?? r.w / r.h);
}
/** El mayor recuadro de proporción `ratio` centrado que cabe en la foto enderezada. */
export function maxBox(FW: number, FH: number, th: number, ratio: number): Box {
  const ac = Math.abs(Math.cos(th)), as = Math.abs(Math.sin(th));
  const h = Math.min(FW / (ratio * ac + as), FH / (ratio * as + ac)), w = ratio * h;
  return { x: (FW - w) / 2, y: (FH - h) / 2, w, h };
}
export const boxToCrop = (FW: number, FH: number, r: Box): number[] => [r.x / FW, r.y / FH, r.w / FW, r.h / FH];
/** Punto de la imagen girada k cuartos → punto de la fuente. */
export function pointToSource(x: number, y: number, k: number, sw: number, sh: number): [number, number] {
  k = mod4(k);
  return k === 0 ? [x, y] : k === 1 ? [y, sh - x] : k === 2 ? [sw - x, sh - y] : [sw - y, x];
}

/* ---------- revelado ---------- */
const BANDS = [0, 30, 60, 120, 180, 225, 270, 320];
export const BAND_NAMES = ["rojo", "naranja", "amarillo", "verde", "aguamarina", "azul", "morado", "magenta"];
export const BAND_COL = ["#e5483a", "#ee8a2c", "#e8cc2e", "#4caf50", "#2bb8b0", "#3a6fe0", "#8a4fd8", "#d84fa6"];

function buildLUTs(P: Params): Float32Array[] {
  const N = 4096, ex = Math.pow(2, P.ev), K = 0.9 - 0.5 * P.rec / 100;
  const bp = -P.bl * 0.0012, wp = 1 - P.wh * 0.0015, m = P.mat / 100, base = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const u = i / (N - 1); let x = 16 * u * u * ex;
    if (x > K) x = K + (1 - K) * (1 - Math.exp(-(x - K) / (1 - K)));   // hombro: las luces se comprimen en vez de quemarse
    let v = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
    v = Math.min(1.2, Math.max(0, (v - bp) / (wp - bp)));
    v += P.sh / 100 * 0.14 * 6.75 * v * (1 - v) * (1 - v);
    v += P.hl / 100 * 0.14 * 6.75 * v * v * (1 - v);
    v = Math.min(1, Math.max(0, v));
    v += P.con / 100 * 1.6 * (v - v * v) * (2 * v - 1);
    v = m * 0.08 + v * (1 - m * 0.11);
    base[i] = Math.min(1, Math.max(0, v));
  }
  const ch = (f: number, w: number) => { const lo = f / 50 * 0.12, hi = 1 + w / 50 * 0.12, t = new Float32Array(N); for (let i = 0; i < N; i++) t[i] = Math.min(1, Math.max(0, lo + base[i] * (hi - lo))); return t; };
  return [ch(P.fR, P.wR), ch(P.fG, P.wG), ch(P.fB, P.wB)];
}
function hueVec(hdeg: number): number[] {
  const h = (((hdeg % 360) + 360) % 360) / 60, x = 1 - Math.abs((h % 2) - 1), i = Math.floor(h);
  const t = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][i] ?? [1, 0, 0];
  const mean = (t[0] + t[1] + t[2]) / 3; return t.map(v => v - mean);
}
function hash2(x: number, y: number) { let n = (x * 374761393 + y * 668265263) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) & 0xffff) / 32767.5 - 1; }

/* Balance de blancos: en el centro del deslizador actúa suave (como siempre)
   y hacia los extremos llega mucho más lejos, para poder neutralizar una luz
   de atardecer. g = fuerza de temperatura, h = de matiz (ambas impares). */
const gT = (t: number) => 0.0035 * t * (1 + 1.6 * (t / 100) ** 2);
const gM = (m: number) => 0.003 * m * (1 + (m / 100) ** 2);
/** Ganancias [rojo, verde, azul] para una temperatura y un matiz. */
export function wbGains(temp: number, tint: number): [number, number, number] {
  const g = gT(temp); return [Math.exp(g), Math.exp(-gM(tint)), Math.exp(-g)];
}
const invert = (f: (v: number) => number, target: number) => {   // f creciente en −100…100
  let lo = -100, hi = 100; if (target <= f(lo)) return -100; if (target >= f(hi)) return 100;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (f(m) < target) lo = m; else hi = m; }
  return (lo + hi) / 2;
};
/** Temperatura y matiz que dejan neutro un color lineal (R, G, B), con el tope de ±100. */
export function wbFor(R: number, G: number, B: number): { temp: number; tint: number } {
  const temp = Math.round(invert(gT, Math.log(B / R) / 2));
  const [wr, , wb] = wbGains(temp, 0), m = (R * wr + B * wb) / 2;
  return { temp, tint: Math.round(invert(gM, Math.log(G / m))) };
}

type Px = (r: number, g: number, b: number, x: number, y: number, out: Uint8ClampedArray, o: number) => void;
/** Centro y radio de la viñeta (por defecto, los del marco). */
export interface Vig { cx: number; cy: number; r: number }
/** El revelador para un marco de fw×fh (viñeta y grano se miden en ese marco). */
function makeDev(P: Params, fw: number, fh: number, vf?: Vig): Px {
  const [LR, LG, LB] = buildLUTs(P), N1 = 4095;
  const [wr, wg, wb] = wbGains(P.temp, P.tint);
  const S = 1 + P.sat / 100, V = P.vib / 100, bw = !!P.bw;
  const hv = hueVec(P.hH), sv = hueVec(P.sH), hA = P.hA / 100 * 0.22, sA = P.sA / 100 * 0.16;
  const vig = P.vig / 100 * 0.65, gA = P.grain / 100 * 0.11, gs = 1400 / Math.max(fw, fh);
  const cxm = vf ? vf.cx : fw / 2, cym = vf ? vf.cy : fh / 2, rmax = vf ? vf.r : Math.hypot(fw / 2, fh / 2);
  const H = P.hsl.length === 24 ? P.hsl : DEF.hsl, hslOn = H.some(v => v !== 0);
  return (r, g, b, x, y, out, o) => {
    r *= wr; g *= wg; b *= wb;
    r = LR[Math.min(N1, (Math.sqrt(r * 0.0625) * N1) | 0)];
    g = LG[Math.min(N1, (Math.sqrt(g * 0.0625) * N1) | 0)];
    b = LB[Math.min(N1, (Math.sqrt(b * 0.0625) * N1) | 0)];
    if (hslOn) {
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
      if (d > 0.004 && mx > 0) {
        let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360;
        let i = 7; for (let k = 0; k < 7; k++) if (h >= BANDS[k] && h < BANDS[k + 1]) { i = k; break; }
        const c0 = BANDS[i], c1 = i === 7 ? 360 : BANDS[i + 1], j = i === 7 ? 0 : i + 1;
        const t = ((h < c0 ? h + 360 : h) - c0) / (c1 - c0);
        const dh = H[i * 3] * (1 - t) + H[j * 3] * t, ds = H[i * 3 + 1] * (1 - t) + H[j * 3 + 1] * t, dl = H[i * 3 + 2] * (1 - t) + H[j * 3 + 2] * t;
        let s = d / mx, v = mx;
        h = (h + dh * 0.3 + 360) % 360; s = Math.min(1, Math.max(0, s * (1 + ds / 100))); v = v * (1 + dl / 100 * 0.6 * s);
        const C = v * s, X = C * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - C, seg = (h / 60) | 0;
        if (seg === 0) { r = C; g = X; b = 0; } else if (seg === 1) { r = X; g = C; b = 0; } else if (seg === 2) { r = 0; g = C; b = X; }
        else if (seg === 3) { r = 0; g = X; b = C; } else if (seg === 4) { r = X; g = 0; b = C; } else { r = C; g = 0; b = X; }
        r += m; g += m; b += m;
      }
    }
    let L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (bw) { L = 0.42 * r + 0.46 * g + 0.12 * b; r = g = b = L; }
    else {
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const k = S + V * (1 - (mx - mn)) * ((r > g && g > b) ? 0.5 : 1);   // intensidad: protege las pieles
      r = L + (r - L) * k; g = L + (g - L) * k; b = L + (b - L) * k;
    }
    if (hA || sA) {
      const wh = L < 0.45 ? 0 : Math.min(1, (L - 0.45) / 0.5), ws = L > 0.5 ? 0 : 1 - L / 0.5;
      r += hv[0] * hA * wh + sv[0] * sA * ws; g += hv[1] * hA * wh + sv[1] * sA * ws; b += hv[2] * hA * wh + sv[2] * sA * ws;
    }
    if (vig) { const dd = Math.hypot(x - cxm, y - cym) / rmax, wv = dd < 0.35 ? 0 : (dd - 0.35) / 0.65, f = 1 + vig * wv * wv; r *= f; g *= f; b *= f; }
    if (gA) {
      const gx = x * gs, gy = y * gs, gx0 = Math.floor(gx), gy0 = Math.floor(gy), fx = gx - gx0, fy = gy - gy0;
      const a = hash2(gx0, gy0), bb = hash2(gx0 + 1, gy0), c = hash2(gx0, gy0 + 1), e = hash2(gx0 + 1, gy0 + 1);
      const n = ((a + (bb - a) * fx) * (1 - fy) + (c + (e - c) * fx) * fy) * gA * (0.35 + 2.6 * L * (1 - L));
      r += n; g += n; b += n;
    }
    out[o] = r * 255; out[o + 1] = g * 255; out[o + 2] = b * 255; out[o + 3] = 255;
  };
}
/** Revela una imagen de trabajo (o un recorte) a RGBA. */
export function develop(img: Img, P: Params, rect?: Rect | null, out?: Uint8ClampedArray, vf?: Vig): Uint8ClampedArray {
  const r = rect ?? { x: 0, y: 0, w: img.w, h: img.h };
  const px = makeDev(P, r.w, r.h, vf), d = img.data, o8 = out ?? new Uint8ClampedArray(r.w * r.h * 4);
  for (let y = 0; y < r.h; y++) {
    let s = ((y + r.y) * img.w + r.x) * 3, o = y * r.w * 4;
    for (let x = 0; x < r.w; x++, s += 3, o += 4) px(d[s], d[s + 1], d[s + 2], x, y, o8, o);
  }
  return o8;
}
/** Revela a resolución completa un rectángulo de la fuente (sin girar). */
export function developSource(S: Source, P: Params, sr: Rect, out: Uint8ClampedArray, vf?: Vig): Uint8ClampedArray {
  const px = makeDev(P, sr.w, sr.h, vf), row = new Float32Array(sr.w * 3);
  for (let y = 0; y < sr.h; y++) {
    srcRow(S, sr.y + y, sr.x, sr.x + sr.w, row);
    let o = y * sr.w * 4;
    for (let x = 0, s = 0; x < sr.w; x++, s += 3, o += 4) px(row[s], row[s + 1], row[s + 2], x, y, out, o);
  }
  return out;
}
/** Enfoque con tres filas en memoria (no duplica la imagen). */
export function sharpen(u8: Uint8ClampedArray, w: number, h: number, amt: number): Uint8ClampedArray {
  const a = amt / 100 * 0.6; if (a <= 0 || w < 3 || h < 3) return u8;
  const rs = w * 4; let prev = u8.slice(0, rs), cur = u8.slice(rs, 2 * rs);
  for (let y = 1; y < h - 1; y++) {
    const next = u8.slice((y + 1) * rs, (y + 2) * rs), base = y * rs;
    for (let x = 1; x < w - 1; x++) {
      const i = x * 4;
      for (let c = 0; c < 3; c++) { const v = cur[i + c]; u8[base + i + c] = v + a * (4 * v - prev[i + c] - next[i + c] - cur[i + c - 4] - cur[i + c + 4]); }
    }
    prev = cur; cur = next;
  }
  return u8;
}

/* ---------- análisis y sugerencias ---------- */
export function autoEV(img: Img): number {
  const step = Math.max(1, Math.floor(img.data.length / 3 / 40000)), arr: number[] = [];
  for (let i = 0; i < img.data.length; i += 3 * step) arr.push(0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]);
  arr.sort((a, b) => a - b);
  const med = arr[arr.length >> 1] || 0.18;
  return Math.max(-3, Math.min(3, Math.round(Math.log2(0.17 / Math.max(med, 1e-4)) * 10) / 10));
}
function meanRGB(img: Img): number[] {
  let R = 0, G = 0, B = 0, n = 0; const step = Math.max(1, Math.floor(img.data.length / 3 / 40000)) * 3;
  for (let i = 0; i < img.data.length; i += step) {
    const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2], L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (L > 0.03 && L < 0.8) { R += r; G += g; B += b; n++; }
  }
  return n ? [R / n, G / n, B / n] : [1, 1, 1];
}
const clampN = (v: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(hi, v)));
export function autoWB(img: Img): { temp: number; tint: number } {
  const [R, G, B] = meanRGB(img), w = wbFor(R, G, B);
  return { temp: clampN(w.temp * 0.6, -100, 100), tint: clampN(w.tint * 0.6, -100, 100) };   // a medias: respeta la luz
}
/** Exposición, temperatura y matiz para que `img` se parezca a `ref` revelada con `PR`. */
export function matchTo(img: Img, ref: Img, PR: Params): { ev: number; temp: number; tint: number } {
  const ev = Math.max(-3, Math.min(3, Math.round((autoEV(img) + PR.ev - autoEV(ref)) * 10) / 10));
  const a = meanRGB(img), b = meanRGB(ref);
  const temp = invert(gT, gT(PR.temp) + Math.log((a[2] / a[0]) / (b[2] / b[0])) / 2);
  const rho = (c: number[]) => c[1] / ((c[0] + c[2]) / 2);
  const tint = invert(gM, gM(PR.tint) + Math.log(rho(a) / rho(b)));
  return { ev, temp: clampN(temp, -100, 100), tint: clampN(tint, -60, 60) };
}
export interface Analysis { clip: number; crush: number; mean: number; p5: number; p95: number; chroma: number }
export function analyze(u8: Uint8ClampedArray): Analysis {
  let n = 0, clip = 0, crush = 0, sum = 0, chroma = 0; const H = new Uint32Array(256);
  for (let i = 0; i < u8.length; i += 16) {
    const r = u8[i], g = u8[i + 1], b = u8[i + 2], L = (0.2126 * r + 0.7152 * g + 0.0722 * b) | 0;
    H[L]++; n++; sum += L; if (L >= 250) clip++; if (L <= 6) crush++; chroma += Math.max(r, g, b) - Math.min(r, g, b);
  }
  const pct = (p: number) => { let c = 0; const t = n * p; for (let i = 0; i < 256; i++) { c += H[i]; if (c >= t) return i; } return 255; };
  return { clip: clip / (n || 1), crush: crush / (n || 1), mean: sum / (n || 1), p5: pct(0.05), p95: pct(0.95), chroma: chroma / (n || 1) / 255 };
}
export interface Suggestion { text: string; apply: (p: Params) => Params }
export function suggest(a: Analysis, wb: { temp: number }): Suggestion[] {
  const s: Suggestion[] = [];
  const set = (o: Partial<Params>) => (p: Params) => cloneP({ ...p, ...o });
  if (a.clip > 0.03) s.push({ text: `Luces quemadas en el ${Math.round(a.clip * 100)} % de la foto: recupero cielos y paredes.`, apply: set({ rec: 85, hl: -35, wh: -15 }) });
  if (a.crush > 0.04) s.push({ text: `Sombras empastadas (${Math.round(a.crush * 100)} %): las abro sin perder contraste.`, apply: set({ sh: 25, bl: 8 }) });
  if (a.mean < 85) s.push({ text: "Está algo oscura: subo la exposición.", apply: p => cloneP({ ...p, ev: Math.round((p.ev + 0.35) * 100) / 100 }) });
  if (a.mean > 175) s.push({ text: "Está muy clara: bajo la exposición.", apply: p => cloneP({ ...p, ev: Math.round((p.ev - 0.35) * 100) / 100 }) });
  if (a.p95 - a.p5 < 150 && a.mean >= 85 && a.mean <= 175) s.push({ text: "Poco contraste: le doy más cuerpo.", apply: set({ con: 18, bl: -6 }) });
  if (Math.abs(wb.temp) > 30) s.push({
    text: wb.temp < 0 ? "Dominante cálida fuerte: si no es la luz que buscas, la enfrío." : "Dominante fría fuerte: la caliento un poco.",
    apply: p => cloneP({ ...p, temp: clampN(p.temp + wb.temp * 0.6, -100, 100) }),
  });
  if (a.chroma > 0.32) s.push({ text: "Colores muy saturados: los suavizo para que respiren las pieles.", apply: set({ vib: -12, sat: -6 }) });
  if (a.chroma < 0.06 && a.mean > 40) s.push({ text: "Color apagado: le doy algo de intensidad.", apply: set({ vib: 18 }) });
  return s;
}

/* ---------- ZIP sin compresión (las JPG ya van comprimidas) ---------- */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8: Uint8Array<ArrayBuffer>) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export function makeZip(files: { name: string; data: Uint8Array<ArrayBuffer> }[]): Blob {
  const parts: BlobPart[] = [], central: Uint8Array<ArrayBuffer>[] = []; let offset = 0;
  const now = new Date(), dt = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), dd = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = new TextEncoder().encode(f.name), crc = crc32(f.data), sz = f.data.length;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(10, dt, true); lh.setUint16(12, dd, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, sz, true); lh.setUint32(22, sz, true); lh.setUint16(26, name.length, true);
    parts.push(lh.buffer, name, f.data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(12, dt, true); ch.setUint16(14, dd, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, sz, true); ch.setUint32(24, sz, true); ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + sz;
  }
  const csz = central.reduce((a, p) => a + p.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, csz, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
}

/* ---------- estilos de la casa ---------- */
const HSL = (o: Partial<Record<string, number[]>>) => { const a = new Array(24).fill(0); for (const k in o) { const i = BAND_NAMES.indexOf(k); if (i >= 0) o[k]!.forEach((v, j) => { a[i * 3 + j] = v; }); } return a; };
export interface HouseStyle { cat: "calidad" | "analógico" | "blanco y negro"; name: string; p: Partial<Params> }
export const STYLES: HouseStyle[] = [
  { cat: "calidad", name: "natural", p: { rec: 50, con: 5, sh: 5, vib: 10, shp: 30 } },
  { cat: "calidad", name: "limpio editorial", p: { rec: 65, con: 12, hl: -25, sh: 15, wh: 5, bl: -5, temp: -12, sat: -8, vib: 8, shp: 40, hsl: HSL({ naranja: [0, -5, 5] }) } },
  { cat: "calidad", name: "retrato suave", p: { rec: 60, con: -5, hl: -20, sh: 20, temp: -6, sat: -6, vib: 10, mat: 6, shp: 20, hsl: HSL({ rojo: [0, -10, 0], naranja: [0, -10, 8] }) } },
  { cat: "calidad", name: "contraste nítido", p: { rec: 55, con: 30, hl: -20, sh: 5, wh: 10, bl: -15, vib: 15, shp: 55 } },
  { cat: "calidad", name: "atardecer dorado", p: { rec: 70, con: 15, hl: -30, sh: 10, temp: 5, vib: 20, hH: 35, hA: 25, sH: 220, sA: 10, vig: -15, shp: 30 } },
  { cat: "analógico", name: "película cálida", p: { rec: 65, con: 12, hl: -20, sh: 10, temp: -5, sat: 5, vib: 10, hH: 45, hA: 20, fR: 6, fG: 3, fB: -2, wB: -6, mat: 12, grain: 35, vig: -12, shp: 25, hsl: HSL({ amarillo: [0, 10, 0], verde: [-25, -25, 0], azul: [0, -15, 0] }) } },
  { cat: "analógico", name: "película retrato", p: { rec: 65, con: -5, hl: -25, sh: 15, temp: -8, sat: -12, vib: 5, hH: 35, hA: 10, sH: 200, sA: 8, fR: 4, fG: 4, fB: 6, wR: -2, mat: 14, grain: 28, shp: 20, hsl: HSL({ rojo: [0, -12, 0], naranja: [0, -8, 8], verde: [15, -25, 0], azul: [0, -10, 0] }) } },
  { cat: "analógico", name: "cine teal & orange", p: { rec: 60, con: 20, hl: -20, sh: 5, bl: -8, temp: -15, sat: -5, vib: 15, hH: 35, hA: 18, sH: 195, sA: 30, grain: 12, vig: -15, shp: 35, hsl: HSL({ naranja: [0, 10, 0], amarillo: [-10, 0, 0], verde: [30, -30, 0], aguamarina: [0, 10, 0], azul: [-10, 10, 0] }) } },
  { cat: "analógico", name: "desvaído 70s", p: { rec: 60, con: -10, hl: -20, sh: 15, temp: 12, tint: 6, sat: -20, hH: 40, hA: 20, fR: 10, fG: 8, fB: 4, wG: -4, wB: -12, mat: 30, grain: 40, vig: -20, shp: 15, hsl: HSL({ verde: [20, -30, 0], azul: [0, -35, 0] }) } },
  { cat: "analógico", name: "polaroid", p: { rec: 60, con: 5, hl: -25, sh: 10, temp: -10, tint: -8, sat: -15, hH: 55, hA: 15, sH: 180, sA: 15, fR: 2, fG: 6, fB: 10, wR: -4, wB: -8, mat: 25, grain: 30, vig: -25, shp: 15 } },
  { cat: "analógico", name: "pop rock grit", p: { rec: 55, con: 45, hl: -10, sh: -10, wh: 10, bl: -25, temp: -5, sat: -25, vib: 10, hH: 30, hA: 12, sH: 210, sA: 15, grain: 55, vig: -30, shp: 50, hsl: HSL({ rojo: [0, 10, 0], naranja: [0, 5, 0] }) } },
  { cat: "blanco y negro", name: "b/n clásico", p: { bw: 1, rec: 60, con: 20, hl: -15, sh: 8, bl: -8, grain: 25, vig: -12, shp: 35 } },
  { cat: "blanco y negro", name: "b/n duro", p: { bw: 1, rec: 55, con: 50, hl: -10, sh: -10, wh: 15, bl: -30, grain: 50, vig: -30, shp: 50, hsl: HSL({ naranja: [0, 0, 15], azul: [0, 0, -30] }) } },
  { cat: "blanco y negro", name: "b/n plata suave", p: { bw: 1, rec: 65, con: -5, hl: -25, sh: 20, mat: 20, grain: 20, hH: 40, hA: 6, sH: 220, sA: 6, shp: 25 } },
];
