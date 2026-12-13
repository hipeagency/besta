/* Loops de besta: fondos animados hechos con código, a tempo de la canción
   (van con el BPM del proyecto, haya pista o no) y con el material de la
   banda: fotos de la sesión y del directo, el logo y los dibujos.
   Cuatro familias: tele, banda, caña y calma. Cada uno es una función del
   tiempo, así que la vista previa y la exportación pintan lo mismo. */
import type { VPClip, VideoProject } from "@/data/types";
import { PAL } from "../lyric/engine/text";
import { hash, rng } from "../lyric/engine/style";
import { BUILTIN_ICONS, beatLen } from "./model";

export interface LoopCtx {
  p: VideoProject;
  clip?: VPClip;                                       // para los que dependen de cuándo empieza y acaba el tramo
  tint: string;                                        // color de acento (naranja o crema)
  opt?: string;                                        // qué dibujo, qué texto…
  image: (url: string) => HTMLImageElement | null;
}
type Draw = (g: CanvasRenderingContext2D, W: number, H: number, t: number, c: LoopCtx) => void;
export type LoopFamily = "tele" | "banda" | "caña" | "calma";
interface Loop { name: string; family: LoopFamily; hint: string; opt?: "dibujo" | "texto"; draw: Draw }

/* ---------- material de la banda ---------- */
const range = (n: number, dir: string) => Array.from({ length: n }, (_, i) => `/img/${dir}/${String(i + 1).padStart(2, "0")}.jpg`);
export const SESION = range(12, "catxull");
export const DIRECTO = [...range(13, "directo"), "/img/escenario-atardecer.jpg", "/img/escenario-azul.jpg"];
const GRUPO = "/img/grupo.jpg";
const LOGO = "/img/logo-crema.png";
/* Todas las imágenes que puede pedir un loop: para tenerlas cargadas antes de exportar. */
export function loopImages(id: string, opt?: string): string[] {
  if (id === "fotos") return SESION;
  if (id === "directo" || id === "pared") return DIRECTO;
  if (id === "zapping") return [...SESION.slice(0, 6), ...DIRECTO.slice(0, 6), LOGO];
  if (id === "encendido") return [GRUPO];
  if (id === "carta" || id === "logo") return [LOGO];
  if (id === "dibujo") { const b = BUILTIN_ICONS.find(x => x.id === (opt || "corazon-roto")); return b ? [b.url] : []; }
  return [];
}

/* ---------- ayudas ---------- */
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const mix = (h: number) => { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return h >>> 0; };
const rnd = (...xs: number[]) => (mix(xs.reduce((h, x) => mix(h ^ Math.imul(x | 0, 0x9e3779b1)), 0x811c9dc5)) >>> 8) / 16777216;   // 0..1, bien repartido
const fill = (g: CanvasRenderingContext2D, W: number, H: number, c: string) => { g.fillStyle = c; g.fillRect(0, 0, W, H); };
const easeOut = (x: number) => 1 - (1 - clamp(x)) ** 3;
/* Dónde estamos en el compás: pulso entero, fase dentro del pulso y golpe (1 en el pulso, cae enseguida). */
function tempo(p: VideoProject, t: number) {
  const b = beatLen(p), x = (t - p.offsetSec) / b;
  const beat = Math.floor(x), ph = x - beat;
  return { b, beat, ph, bar: Math.floor(beat / 4), inBar: ((beat % 4) + 4) % 4, kick: Math.exp(-ph * 5) };
}
const hex = (c: string) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];

/* Lienzos guardados (lo que no cambia se pinta una vez). */
const store = new Map<string, HTMLCanvasElement>();
function cached(key: string, w: number, h: number, paint: (g: CanvasRenderingContext2D) => boolean | void) {
  let cv = store.get(key);
  if (cv) return cv;
  cv = document.createElement("canvas"); cv.width = Math.max(1, Math.round(w)); cv.height = Math.max(1, Math.round(h));
  if (paint(cv.getContext("2d")!) === false) return null;   // aún no se puede (imagen sin cargar): no guardar
  if (store.size > 120) store.delete(store.keys().next().value!);
  store.set(key, cv);
  return cv;
}

/* Ruido de tele: grueso, se rehace en cada fotograma (24 por segundo). */
let nz: { cv: HTMLCanvasElement; f: number } | null = null;
function noise(t: number) {
  const f = Math.floor(t * 24);
  if (!nz) { const cv = document.createElement("canvas"); cv.width = 160; cv.height = 90; nz = { cv, f: -1 }; }
  if (nz.f !== f) {
    nz.f = f;
    const c = nz.cv.getContext("2d")!, img = c.createImageData(160, 90), r = rng(hash(f, 77));
    for (let i = 0; i < img.data.length; i += 4) { const v = r() * 255; img.data[i] = v; img.data[i + 1] = v * 0.93; img.data[i + 2] = v * 0.84; img.data[i + 3] = 255; }
    c.putImageData(img, 0, 0);
  }
  return nz.cv;
}
function drawNoise(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, t: number, a = 1) {
  g.save(); g.globalAlpha *= a; g.imageSmoothingEnabled = false;
  const n = noise(t), ox = Math.floor(rnd(Math.floor(t * 24), 3) * 60), oy = Math.floor(rnd(Math.floor(t * 24), 4) * 30);
  g.drawImage(n, ox, oy, 100, 60, x, y, w, h);
  g.restore();
}

/* Foto en dos tintas de la banda (sombras noche → acento → luces crema), o en trama de puntos. */
function photo(url: string, tint: string, mode: "duo" | "trama", c: LoopCtx, maxW = 960) {
  const im = c.image(url);
  if (!im) return null;
  const s = Math.min(1, maxW / im.naturalWidth), w = Math.round(im.naturalWidth * s), h = Math.round(im.naturalHeight * s);
  return cached(`${url}|${tint}|${mode}|${maxW}`, w, h, g => {
    g.drawImage(im, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h), px = d.data;
    const A = hex(PAL.noche), B = hex(tint), C = hex(tint === PAL.crema ? PAL.senal : PAL.crema);
    if (mode === "duo") {
      for (let i = 0; i < px.length; i += 4) {
        let l = (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 255;
        l = clamp((l - 0.08) * 1.25);                                   // un poco más de contraste
        const [p, q, k] = l < 0.55 ? [A, B, l / 0.55] : [B, C, (l - 0.55) / 0.45];
        px[i] = p[0] + (q[0] - p[0]) * k; px[i + 1] = p[1] + (q[1] - p[1]) * k; px[i + 2] = p[2] + (q[2] - p[2]) * k;
      }
      g.putImageData(d, 0, 0);
      return;
    }
    // trama: puntos del acento, más grandes cuanto más luz
    const cell = Math.max(6, Math.round(w / 110)), lum: number[] = [];
    for (let y = 0; y < h; y += cell) for (let x = 0; x < w; x += cell) {
      const i = (Math.min(h - 1, y + (cell >> 1)) * w + Math.min(w - 1, x + (cell >> 1))) * 4;
      lum.push(clamp(((px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 255 - 0.04) * 1.6));
    }
    g.fillStyle = PAL.noche; g.fillRect(0, 0, w, h);
    g.fillStyle = tint;
    let k = 0;
    for (let y = 0; y < h; y += cell) for (let x = 0; x < w; x += cell) {
      const r = (cell / 2) * 1.15 * Math.sqrt(lum[k++]);
      if (r < 0.4) continue;
      g.beginPath(); g.arc(x + cell / 2, y + cell / 2, r, 0, Math.PI * 2); g.fill();
    }
  });
}
/* Pintar una imagen llenando el cuadro, con zoom y desplazamiento. */
function cover(g: CanvasRenderingContext2D, im: CanvasImageSource & { width: number; height: number }, W: number, H: number, zoom = 1, dx = 0, dy = 0) {
  const s = Math.max(W / im.width, H / im.height) * zoom, w = im.width * s, h = im.height * s;
  g.drawImage(im, (W - w) / 2 + dx * W, (H - h) / 2 + dy * H, w, h);
}
function scanlines(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, a = 0.22) {
  g.fillStyle = `rgba(0,0,0,${a})`;
  const step = Math.max(3, Math.round(h / 180));
  for (let yy = y; yy < y + h; yy += step) g.fillRect(x, yy, w, Math.max(1, step / 3));
}
/* Barras de color en la paleta de besta. */
function bars(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const cols = [PAL.crema, PAL.senalSuave, PAL.senal, "#8FB8DE", PAL.crema, PAL.marco, PAL.senal];
  const bw = w / cols.length;
  cols.forEach((c, k) => { g.fillStyle = c; g.fillRect(x + k * bw, y, bw + 1, h * 0.72); });
  for (let k = 0; k < 7; k++) { g.fillStyle = k % 2 ? PAL.noche : PAL.crema; g.fillRect(x + k * bw, y + h * 0.72, bw + 1, h * 0.08); }
  const gr = g.createLinearGradient(x, 0, x + w, 0); gr.addColorStop(0, PAL.noche); gr.addColorStop(1, PAL.crema);
  g.fillStyle = gr; g.fillRect(x, y + h * 0.8, w, h * 0.2);
}
function logoAt(g: CanvasRenderingContext2D, c: LoopCtx, cx: number, cy: number, size: number, alpha = 1) {
  const im = c.image(LOGO); if (!im) return;
  g.save(); g.globalAlpha *= alpha; g.drawImage(im, cx - size / 2, cy - size / 2, size, size); g.restore();
}
/* «Hervir»: el temblor de la animación a mano, 3 posturas que se van turnando (8 por segundo). */
function boil(t: number, k = 1) {
  const f = Math.floor(t * 8) % 3;
  return { dx: (rnd(f, 1) - 0.5) * 0.006 * k, dy: (rnd(f, 2) - 0.5) * 0.006 * k, rot: (rnd(f, 3) - 0.5) * 0.03 * k, s: 1 + (rnd(f, 4) - 0.5) * 0.012 * k };
}

/* =========================================================
   TELE
   ========================================================= */
function cartaCanvas(W: number, H: number, tint: string, c: LoopCtx) {
  const logo = c.image(LOGO);
  return cached(`carta|${W}|${H}|${tint}|${!!logo}`, W, H, g => {
    fill(g, W, H, PAL.tubo);
    // rejilla
    g.strokeStyle = "rgba(246,230,204,.28)"; g.lineWidth = Math.max(1, H / 360);
    const cell = H / 12;
    g.beginPath();
    for (let x = (W / 2) % cell; x < W; x += cell) { g.moveTo(x, 0); g.lineTo(x, H); }
    for (let y = (H / 2) % cell; y < H; y += cell) { g.moveTo(0, y); g.lineTo(W, y); }
    g.stroke();
    // círculo central con las barras dentro
    const R = H * 0.42;
    g.save(); g.beginPath(); g.arc(W / 2, H / 2, R, 0, Math.PI * 2); g.clip();
    fill(g, W, H, PAL.noche);
    bars(g, W / 2 - R, H / 2 - R * 0.62, R * 2, R * 0.9);
    // franja de tonos
    for (let k = 0; k < 10; k++) { const v = Math.round(15 + (k / 9) * 230); g.fillStyle = `rgb(${v},${Math.round(v * 0.93)},${Math.round(v * 0.84)})`; g.fillRect(W / 2 - R + (k * 2 * R) / 10, H / 2 + R * 0.34, (2 * R) / 10 + 1, R * 0.22); }
    g.fillStyle = tint; g.fillRect(W / 2 - R, H / 2 + R * 0.56, R * 2, R * 0.12);
    g.restore();
    g.strokeStyle = PAL.crema; g.lineWidth = H * 0.008; g.beginPath(); g.arc(W / 2, H / 2, R, 0, Math.PI * 2); g.stroke();
    // cruz
    g.lineWidth = Math.max(1, H / 400); g.beginPath(); g.moveTo(W / 2, H / 2 - R); g.lineTo(W / 2, H / 2 + R); g.moveTo(W / 2 - R, H / 2); g.lineTo(W / 2 + R, H / 2); g.stroke();
    // esquinas
    for (const [x, y] of [[0.08, 0.12], [0.92, 0.12], [0.08, 0.88], [0.92, 0.88]]) {
      g.fillStyle = PAL.crema; g.beginPath(); g.arc(W * x, H * y, H * 0.05, 0, Math.PI * 2); g.fill();
      g.fillStyle = PAL.noche; g.beginPath(); g.arc(W * x, H * y, H * 0.025, 0, Math.PI * 2); g.fill();
    }
    // logo en una caja negra
    g.fillStyle = PAL.noche; g.fillRect(W / 2 - R * 0.42, H / 2 - R * 0.2, R * 0.84, R * 0.4);
    if (logo) { const s = R * 0.62; g.drawImage(logo, W / 2 - s / 2, H / 2 - s / 2, s, s); }
    g.fillStyle = PAL.crema; g.font = `500 ${Math.round(H * 0.032)}px "DM Mono", monospace`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("BESTA · SEÑAL DE AJUSTE", W / 2, H * 0.06);
  });
}

const carta: Draw = (g, W, H, t, c) => {
  const T = tempo(c.p, t);
  const card = cartaCanvas(W, H, c.tint, c);
  fill(g, W, H, PAL.noche);
  // cada 2 compases, la imagen se va hacia arriba un momento, con ruido
  const jump = T.bar % 2 === 1 && T.inBar === 3 ? easeOut(T.ph) : 0;
  const roll = jump * H * 0.35;
  const wob = Math.sin(t * 9) * W * 0.002;
  if (card) { g.drawImage(card, wob, -roll); if (roll) g.drawImage(card, wob, H - roll); }
  if (jump) drawNoise(g, 0, 0, W, H, t, 0.5 * (1 - T.ph));
  // línea brillante que baja
  const y = ((t * 0.12) % 1) * H;
  g.globalAlpha = 0.08; g.fillStyle = PAL.crema; g.fillRect(0, y, W, H * 0.06); g.globalAlpha = 1;
  scanlines(g, 0, 0, W, H, 0.18);
};

/* Zapping: un canal por pulso, con un golpe de nieve al cambiar. */
const zapping: Draw = (g, W, H, t, c) => {
  const T = tempo(c.p, t);
  const step = c.p.bpm > 150 ? 2 : 1, ch = Math.floor(T.beat / step), phc = ((T.beat % step) + T.ph) / step;
  const kind = Math.floor(rnd(ch, 31) * 6);
  const pics = [...SESION.slice(0, 6), ...DIRECTO.slice(0, 6)];
  fill(g, W, H, PAL.noche);
  if (kind === 0) drawNoise(g, 0, 0, W, H, t, 0.8);
  else if (kind === 1) { bars(g, 0, 0, W, H); g.globalAlpha = 0.25; fill(g, W, H, PAL.noche); g.globalAlpha = 1; }
  else if (kind === 2) logoAt(g, c, W / 2, H / 2, H * 0.8);
  else {
    const im = photo(pics[(((ch * 5) % pics.length) + pics.length) % pics.length], c.tint, rnd(ch, 9) < 0.67 ? "duo" : "trama", c);
    if (im) cover(g, im, W, H, 1.08 + 0.05 * phc);
  }
  if (phc < 0.12) drawNoise(g, 0, 0, W, H, t, 1 - phc / 0.12);
  // número de canal
  g.fillStyle = PAL.crema; g.font = `500 ${Math.round(H * 0.06)}px "DM Mono", monospace`; g.textAlign = "right"; g.textBaseline = "top";
  g.globalAlpha = phc < 0.5 ? 1 : 0.35;
  g.fillText(`CH ${String(Math.floor(rnd(ch, 5) * 98) + 1).padStart(2, "0")}`, W * 0.95, H * 0.06);
  g.globalAlpha = 1;
  scanlines(g, 0, 0, W, H);
};

/* La tele se enciende al empezar el tramo y se apaga al acabar. */
const encendido: Draw = (g, W, H, t, c) => {
  fill(g, W, H, "#000");
  const T = tempo(c.p, t);
  const s0 = c.clip?.start ?? 0, s1 = c.clip?.end ?? 1e9;
  const on = clamp((t - s0) / 0.7), off = clamp((s1 - t) / 0.6);
  const k = Math.min(on, off);
  if (k <= 0) return;
  // el contenido: la foto de grupo en dos tintas, latiendo un poco
  const L = cached(`enc-layer|${W}|${H}`, W, H, () => {})!;
  const lg = L.getContext("2d")!;
  fill(lg, W, H, PAL.noche);
  const im = photo(GRUPO, c.tint, "duo", c);
  if (im) cover(lg, im, W, H, 1.05 + 0.02 * T.kick);
  drawNoise(lg, 0, 0, W, H, t, 0.05);
  scanlines(lg, 0, 0, W, H);
  // 0 → punto, → línea, → pantalla entera
  const hx = k < 0.35 ? clamp(k / 0.35) : 1, vy = k < 0.35 ? 0.004 : easeOut((k - 0.35) / 0.65);
  const w = Math.max(W * 0.01, W * hx), h = Math.max(H * 0.004, H * vy);
  g.save(); g.beginPath(); g.rect((W - w) / 2, (H - h) / 2, w, h); g.clip();
  g.drawImage(L, 0, 0);
  if (k < 0.6) { g.globalAlpha = 1 - k / 0.6; fill(g, W, H, PAL.crema); }
  g.restore();
  g.globalAlpha = 1;
};

/* Pared de teles con fotos del directo, cada una cambia en su pulso. */
const pared: Draw = (g, W, H, t, c) => {
  const T = tempo(c.p, t);
  fill(g, W, H, PAL.noche);
  const cols = 4, rows = 3, gap = H * 0.03;
  const cw = (W - gap * (cols + 1)) / cols, chh = (H - gap * (rows + 1)) / rows;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const i = y * cols + x, px = gap + x * (cw + gap), py = gap + y * (chh + gap);
    const lag = Math.floor(rnd(i, 11) * 4);                                  // desfase: cada tele cambia en un pulso distinto
    const n = Math.floor((T.beat + lag) / 4), age = ((T.beat + lag) % 4 + T.ph);
    g.fillStyle = PAL.marco; g.beginPath(); g.roundRect(px - gap * 0.35, py - gap * 0.35, cw + gap * 0.7, chh + gap * 0.7, gap); g.fill();
    g.save(); g.beginPath(); g.roundRect(px, py, cw, chh, gap * 0.7); g.clip();
    const st = Math.floor(rnd(n, i, 3) * 12);
    if (st === 0) drawNoise(g, px, py, cw, chh, t + i, 0.7);
    else if (st === 1) { g.fillStyle = c.tint; g.globalAlpha = 0.6; g.fillRect(px, py, cw, chh); g.globalAlpha = 1; }
    else {
      const im = photo(DIRECTO[(i * 4 + n * 7) % DIRECTO.length], c.tint, "duo", c, 480);
      if (im) { const s = Math.max(cw / im.width, chh / im.height) * (1.05 + 0.04 * T.kick); g.drawImage(im, px + (cw - im.width * s) / 2, py + (chh - im.height * s) / 2, im.width * s, im.height * s); }
    }
    if (age < 0.15) drawNoise(g, px, py, cw, chh, t + i, 1 - age / 0.15);
    scanlines(g, px, py, cw, chh, 0.25);
    g.restore();
  }
};

/* =========================================================
   BANDA
   ========================================================= */
/* Fotos de la sesión: una cada 2 compases, zoom lento, corte con fallo de señal. */
const fotos: Draw = (g, W, H, t, c) => {
  const T = tempo(c.p, t);
  const n = Math.floor(T.bar / 2), k = ((T.bar % 2) * 4 + T.inBar + T.ph) / 8;
  fill(g, W, H, PAL.noche);
  const im = photo(SESION[(((n * 5) % SESION.length) + SESION.length) % SESION.length], c.tint, n % 3 === 2 ? "trama" : "duo", c);
  if (im) {
    const dir = n % 2 ? 1 : -1;
    cover(g, im, W, H, 1.06 + 0.08 * k, dir * (k - 0.5) * 0.03, 0);
    if (k < 0.03) {                                                // el corte: franjas desplazadas
      for (let s = 0; s < 8; s++) { const y = rnd(n, s) * H, h = H * (0.02 + rnd(n, s, 2) * 0.08); g.drawImage(g.canvas, 0, y, W, h, (rnd(n, s, 3) - 0.5) * W * 0.12, y, W, h); }
    }
  }
};

/* Directo: una foto por compás, golpe de zoom en cada pulso y destello al cambiar. */
const directo: Draw = (g, W, H, t, c) => {
  const T = tempo(c.p, t);
  fill(g, W, H, PAL.noche);
  const im = photo(DIRECTO[(((T.bar * 7) % DIRECTO.length) + DIRECTO.length) % DIRECTO.length], c.tint, "duo", c);
  if (im) cover(g, im, W, H, 1.04 + 0.05 * T.kick + 0.02 * T.inBar);
  if (T.inBar === 0 && T.ph < 0.25) { g.globalAlpha = 0.55 * (1 - T.ph / 0.25); fill(g, W, H, PAL.crema); g.globalAlpha = 1; }
};

/* Un dibujo de la banda, grande, con el temblor de la animación a mano. */
const dibujo: Draw = (g, W, H, t, c) => {
  const T = tempo(c.p, t);
  const light = c.tint === PAL.crema;
  fill(g, W, H, light ? PAL.crema : PAL.noche);
  const b = BUILTIN_ICONS.find(x => x.id === (c.opt || "corazon-roto")) ?? BUILTIN_ICONS[0];
  const im = c.image(b.url);
  if (!im) return;
  const bo = boil(t, 1.4), h = H * 0.72 * bo.s * (1 + 0.04 * T.kick), w = (im.naturalWidth / im.naturalHeight) * h;
  g.save(); g.translate(W / 2 + bo.dx * W, H / 2 + bo.dy * H); g.rotate(bo.rot);
  // sombra que tiembla a destiempo, como un segundo trazo
  const b2 = boil(t + 0.06, 1.4);
  g.globalAlpha = 0.25; g.drawImage(im, -w / 2 + b2.dx * W * 2, -h / 2 + b2.dy * H * 2, w, h);
  g.globalAlpha = 1; g.drawImage(im, -w / 2, -h / 2, w, h);
  g.restore();
};

/* El logo, enorme, temblando y con ecos que salen en cada compás. */
const logo: Draw = (g, W, H, t, c) => {
  const T = tempo(c.p, t);
  fill(g, W, H, PAL.noche);
  const im = c.image(LOGO); if (!im) return;
  const k = (T.inBar + T.ph) / 4;
  for (let e = 2; e >= 1; e--) {
    const s = H * (0.9 + (k + e * 0.12) * 0.7);
    g.globalAlpha = 0.18 * (1 - k) / e;
    g.drawImage(im, W / 2 - s / 2, H / 2 - s / 2, s, s);
  }
  g.globalAlpha = 1;
  const bo = boil(t), s = H * 0.95 * bo.s * (1 + 0.035 * T.kick);
  g.save(); g.translate(W / 2 + bo.dx * W, H / 2 + bo.dy * H); g.rotate(bo.rot);
  g.drawImage(im, -s / 2, -s / 2, s, s);
  g.restore();
  g.globalAlpha = 0.12; g.fillStyle = c.tint; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
};

/* =========================================================
   CAÑA
   ========================================================= */
/* Palabras gigantes cruzando en filas, cada fila en un sentido; avanzan una palabra por compás. */
const marquesina: Draw = (g, W, H, t, c) => {
  const T = tempo(c.p, t);
  fill(g, W, H, PAL.noche);
  const word = ((c.opt || "BESTA").trim().toUpperCase() || "BESTA") + "  ";
  const rows = 4, rh = H / rows, px = rh * 0.95;
  g.font = `800 ${Math.round(px)}px Jost, system-ui, sans-serif`; g.textBaseline = "middle"; g.textAlign = "left";
  const ww = g.measureText(word).width;
  const pos = (T.beat + easeOut(T.ph * 1.6)) / 4;                // avanza a saltos, en cada pulso
  for (let r = 0; r < rows; r++) {
    const dir = r % 2 ? 1 : -1, off = ((pos * ww * dir) % ww + ww) % ww, y = rh * (r + 0.5);
    const outline = r % 2 === 1;
    g.lineWidth = Math.max(2, px * 0.025);
    g.strokeStyle = r % 4 === 1 ? c.tint : PAL.crema; g.fillStyle = r % 4 === 0 ? c.tint : PAL.crema;
    g.globalAlpha = outline ? 0.55 : 0.3 + 0.1 * T.kick;
    for (let x = -ww + off - ww; x < W + ww; x += ww) {
      if (!outline) { g.fillText(word, x, y); continue; }
      // contorno limpio: trazo doble y relleno del fondo encima (la letra tiene contornos que se solapan)
      g.lineWidth = Math.max(4, px * 0.05); g.strokeText(word, x, y);
      const a0 = g.globalAlpha; g.globalAlpha = 1; g.fillStyle = PAL.noche; g.fillText(word, x, y); g.globalAlpha = a0;
    }
  }
  g.globalAlpha = 1;
};

/* Campos de color que cambian en cada pulso y se apagan enseguida. Nunca más de 3 por segundo. */
const estrobo: Draw = (g, W, H, t, c) => {
  const T = tempo(c.p, t);
  const step = c.p.bpm > 170 ? 2 : 1, n = Math.floor(T.beat / step), ph = ((T.beat % step) + T.ph) / step;
  fill(g, W, H, PAL.noche);
  const a = 0.15 + 0.7 * Math.exp(-ph * 4);
  const kind = Math.floor(rnd(n, 13) * 5), other = c.tint === PAL.crema ? PAL.senal : PAL.crema;
  g.globalAlpha = a;
  if (kind === 0) fill(g, W, H, c.tint);
  else if (kind === 1) { g.fillStyle = c.tint; g.fillRect(0, 0, W / 2, H); g.fillStyle = other; g.fillRect(W / 2, 0, W / 2, H); }
  else if (kind === 2) for (let k = 0; k < 3; k++) { g.fillStyle = k === 1 ? other : c.tint; g.fillRect(0, (k * H) / 3, W, H / 3 + 1); }
  else if (kind === 3) { g.fillStyle = c.tint; for (let k = 0; k < 8; k++) if (k % 2 === n % 2) g.fillRect((k * W) / 8, 0, W / 8 + 1, H); }
  else { const r = H * 0.45; g.fillStyle = c.tint; g.beginPath(); g.arc(W / 2, H / 2, r * (1 + 0.3 * (1 - ph)), 0, Math.PI * 2); g.fill(); }
  g.globalAlpha = 1;
};

/* Formas grandes: una por pulso; al final del compás se parte en dos. */
const formas: Draw = (g, W, H, t, c) => {
  const T = tempo(c.p, t);
  fill(g, W, H, PAL.noche);
  const kind = Math.floor(rnd(T.beat, 17) * 4), other = c.tint === PAL.crema ? PAL.senal : PAL.crema;
  const x = W * (0.3 + rnd(T.beat, 1) * 0.4), y = H * (0.35 + rnd(T.beat, 2) * 0.3);
  const s = H * (0.32 + rnd(T.beat, 3) * 0.18) * (1 + 0.25 * T.kick), rot = rnd(T.beat, 4) * Math.PI + T.ph * 0.3;
  const filled = rnd(T.beat, 5) < 0.33;
  const path = () => {
    g.beginPath();
    if (kind === 0) g.arc(0, 0, s, 0, Math.PI * 2);
    else if (kind === 1) for (let k = 0; k < 3; k++) { const a = -Math.PI / 2 + (k * 2 * Math.PI) / 3; k ? g.lineTo(Math.cos(a) * s * 1.2, Math.sin(a) * s * 1.2) : g.moveTo(Math.cos(a) * s * 1.2, Math.sin(a) * s * 1.2); }
    else if (kind === 2) g.rect(-s, -s, s * 2, s * 2);
    else { g.rect(-s * 1.2, -s * 0.18, s * 2.4, s * 0.36); g.rect(-s * 0.18, -s * 1.2, s * 0.36, s * 2.4); }
    g.closePath();
  };
  const split = T.inBar === 3 ? easeOut(T.ph) : 0;
  for (const side of split ? [-1, 1] : [0]) {
    g.save(); g.translate(x + side * split * W * 0.12, y + side * split * H * 0.05); g.rotate(rot + side * split * 0.4);
    if (side) { g.beginPath(); g.rect(side < 0 ? -s * 2 : 0, -s * 2, s * 2, s * 4); g.clip(); }
    path();
    g.globalAlpha = 0.85 * (1 - split * 0.6);
    if (filled) { g.fillStyle = other; g.fill(); }
    g.lineWidth = H * 0.025; g.strokeStyle = c.tint; g.stroke();
    g.restore();
  }
  // la forma anterior, como un eco que se queda
  g.globalAlpha = 0.15; g.strokeStyle = PAL.crema; g.lineWidth = H * 0.008;
  g.beginPath(); g.arc(W * (0.3 + rnd(T.beat - 1, 1) * 0.4), H * (0.35 + rnd(T.beat - 1, 2) * 0.3), H * 0.5 * (1 + T.ph), 0, Math.PI * 2); g.stroke();
  g.globalAlpha = 1;
};

/* Túnel: marcos que vienen hacia ti, uno nuevo en cada pulso. */
const tunel: Draw = (g, W, H, t, c) => {
  const T = tempo(c.p, t);
  fill(g, W, H, PAL.noche);
  const n = 9, other = c.tint === PAL.crema ? PAL.senal : PAL.crema;
  for (let k = n; k >= 0; k--) {
    const z = (k + T.ph) / n, s = 0.04 + z * z * 1.25, i = T.beat - k;
    const w = W * s, h = H * s;
    g.globalAlpha = clamp(z * 1.4) * (k === 0 ? 0.4 + 0.6 * T.kick : 0.8);
    g.strokeStyle = i % 2 ? c.tint : other; g.lineWidth = Math.max(2, H * 0.02 * z * 1.6);
    g.beginPath(); g.roundRect(W / 2 - w / 2, H / 2 - h / 2, w, h, Math.min(w, h) * 0.08); g.stroke();
  }
  g.globalAlpha = 1;
};

/* =========================================================
   CALMA
   ========================================================= */
/* Película: grano, polvo, una raya y fugas de luz cálida. */
const pelicula: Draw = (g, W, H, t, c) => {
  const T = tempo(c.p, t);
  fill(g, W, H, "#16100B");
  for (let k = 0; k < 3; k++) {
    const x = W * (0.5 + 0.55 * Math.sin(t * (0.07 + k * 0.03) + k * 2)), y = H * (0.5 + 0.5 * Math.cos(t * (0.05 + k * 0.02) + k));
    const r = H * (0.7 + 0.3 * Math.sin(t * 0.2 + k));
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, k === 1 ? PAL.crema : c.tint); gr.addColorStop(1, "rgba(22,16,11,0)");
    g.globalAlpha = (k === 1 ? 0.22 : 0.42) * (0.85 + 0.15 * Math.sin(t * 13 + k));
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
  }
  g.globalAlpha = 1;
  // grano fino: el ruido en mosaico a su tamaño, no ampliado
  const pat = g.createPattern(noise(t), "repeat");
  if (pat) {
    const sc = Math.max(1, H / 540), ox = rnd(Math.floor(t * 24), 6) * 160;
    g.save(); g.globalAlpha = 0.1; g.globalCompositeOperation = "screen"; g.scale(sc, sc); g.translate(-ox, 0);
    g.fillStyle = pat; g.fillRect(ox, 0, W / sc, H / sc); g.restore();
  }
  const f = Math.floor(t * 12);
  g.fillStyle = PAL.crema;
  for (let k = 0; k < 6; k++) { g.globalAlpha = 0.25 * rnd(f, k, 9); g.beginPath(); g.arc(rnd(f, k) * W, rnd(f, k, 2) * H, H * 0.002 * (1 + rnd(f, k, 3) * 2), 0, Math.PI * 2); g.fill(); }
  if (Math.floor(t * 2) % 5 !== 0) { g.globalAlpha = 0.15; g.fillRect(W * (0.2 + rnd(Math.floor(t * 2)) * 0.6), 0, Math.max(1, W / 900), H); }
  g.globalAlpha = 0.04 * T.kick; fill(g, W, H, PAL.crema);
  g.globalAlpha = 1;
};

/* Luces de ciudad desenfocadas (se pintan una vez, pequeñas, y se amplían). */
function bokehCanvas(W: number, H: number, tint: string, seed: number) {
  const w = Math.round(W / 4), h = Math.round(H / 4);
  return cached(`bokeh|${w}|${h}|${tint}|${seed}`, w, h, g => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, "#0B0907"); gr.addColorStop(1, "#24170F");
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    const r = rng(seed);
    g.filter = `blur(${Math.round(h * 0.025)}px)`;
    for (let k = 0; k < 70; k++) {
      const x = r() * w, y = h * (0.35 + r() * 0.65), rad = h * (0.015 + r() * 0.05);
      g.globalAlpha = 0.25 + r() * 0.5; g.fillStyle = r() < 0.6 ? tint : r() < 0.5 ? PAL.crema : "#8FB8DE";
      g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
    }
    g.filter = "none"; g.globalAlpha = 1;
  });
}

/* Lluvia en un cristal, con la ciudad detrás. */
const lluvia: Draw = (g, W, H, t, c) => {
  const bk = bokehCanvas(W, H, c.tint, 5);
  if (bk) { g.imageSmoothingEnabled = true; g.drawImage(bk, -W * 0.02 + Math.sin(t * 0.1) * W * 0.01, -H * 0.02, W * 1.04, H * 1.04); }
  // gotas quietas
  const r = rng(91);
  g.fillStyle = "rgba(246,230,204,.18)";
  for (let k = 0; k < 140; k++) { const x = r() * W, y = r() * H, s = H * (0.002 + r() * 0.005); g.beginPath(); g.ellipse(x, y, s, s * 1.2, 0, 0, Math.PI * 2); g.fill(); }
  // regueros que bajan
  for (let k = 0; k < 26; k++) {
    const sp = 0.06 + rnd(k, 1) * 0.12, ph = (t * sp + rnd(k, 2)) % 1.3;
    if (ph > 1) continue;
    const x = rnd(k, 3) * W + Math.sin(ph * 9 + k) * W * 0.003, y = ph * H, len = H * (0.04 + rnd(k, 4) * 0.08), s = H * (0.003 + rnd(k, 5) * 0.004);
    const gr = g.createLinearGradient(x, y - len, x, y);
    gr.addColorStop(0, "rgba(246,230,204,0)"); gr.addColorStop(1, "rgba(246,230,204,.35)");
    g.strokeStyle = gr; g.lineWidth = s; g.beginPath(); g.moveTo(x, y - len); g.lineTo(x, y); g.stroke();
    g.fillStyle = "rgba(246,230,204,.45)"; g.beginPath(); g.arc(x, y, s * 1.3, 0, Math.PI * 2); g.fill();
  }
};

/* Cielo al atardecer con nubes que pasan despacio y alguna estrella. */
function cloudCanvas(W: number, H: number, seed: number, tint: string) {
  const w = Math.round(W / 2), h = Math.round(H / 4);
  return cached(`nubes|${w}|${h}|${seed}|${tint}`, w * 2, h, g => {
    const r = rng(seed);
    g.filter = `blur(${Math.round(h * 0.06)}px)`;
    for (let k = 0; k < 60; k++) {
      const x = r() * w, y = h * (0.3 + r() * 0.5), rx = w * (0.04 + r() * 0.08), ry = rx * (0.35 + r() * 0.2);
      g.globalAlpha = 0.25 + r() * 0.35; g.fillStyle = r() < 0.5 ? "#3A2A20" : r() < 0.5 ? tint : PAL.crema;
      for (const ox of [0, w]) { g.beginPath(); g.ellipse(x + ox, y, rx, ry, 0, 0, Math.PI * 2); g.fill(); }   // se repite: sin costura
    }
    g.filter = "none"; g.globalAlpha = 1;
  });
}
const cielo: Draw = (g, W, H, t, c) => {
  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, "#0B0907"); gr.addColorStop(0.55, "#2A1B12"); gr.addColorStop(0.85, c.tint); gr.addColorStop(1, PAL.crema);
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  // estrellas
  const r = rng(33);
  for (let k = 0; k < 50; k++) { const x = r() * W, y = r() * H * 0.45, tw = 0.5 + 0.5 * Math.sin(t * (1 + r() * 2) + k); g.globalAlpha = 0.5 * tw * (1 - y / (H * 0.45)); g.fillStyle = PAL.crema; g.fillRect(x, y, Math.max(1, H / 540), Math.max(1, H / 540)); }
  g.globalAlpha = 1;
  // dos capas de nubes a distinta velocidad
  for (const [seed, speed, y, sc, a] of [[7, 0.006, 0.4, 0.8, 0.55], [8, 0.012, 0.6, 1.1, 0.7]] as const) {
    const cl = cloudCanvas(W, H, seed, c.tint); if (!cl) continue;
    const w = W * sc * 2, h = H * 0.5 * sc, off = ((t * speed) % 1) * (w / 2);
    g.globalAlpha = a;
    g.drawImage(cl, -off, H * y - h / 2, w, h);
    g.drawImage(cl, -off + w, H * y - h / 2, w, h);
  }
  g.globalAlpha = 1;
};

/* Luces desenfocadas que flotan y respiran. */
const luces: Draw = (g, W, H, t, c) => {
  const T = tempo(c.p, t);
  fill(g, W, H, PAL.noche);
  for (let k = 0; k < 22; k++) {
    const sp = 0.01 + rnd(k, 1) * 0.025;
    const x = ((rnd(k, 2) + t * sp * (k % 2 ? 1 : -1)) % 1.2 + 1.2) % 1.2 - 0.1, y = rnd(k, 3) + Math.sin(t * 0.3 + k) * 0.03;
    const rad = H * (0.05 + rnd(k, 4) * 0.14) * (1 + 0.04 * Math.sin(t * 0.8 + k));
    const gr = g.createRadialGradient(x * W, y * H, 0, x * W, y * H, rad);
    const col = k % 3 === 0 ? PAL.crema : c.tint;
    gr.addColorStop(0, col); gr.addColorStop(0.7, col); gr.addColorStop(1, "rgba(15,11,8,0)");
    g.globalAlpha = (0.12 + rnd(k, 5) * 0.2) * (0.9 + 0.1 * T.kick);
    g.fillStyle = gr; g.beginPath(); g.arc(x * W, y * H, rad, 0, Math.PI * 2); g.fill();
  }
  g.globalAlpha = 1;
};

export const LOOPS: Record<string, Loop> = {
  carta: { name: "carta de ajuste", family: "tele", hint: "la carta de ajuste con el logo; salta cada 2 compases", draw: carta },
  zapping: { name: "zapping", family: "tele", hint: "un canal por pulso: fotos, nieve, barras, el logo", draw: zapping },
  encendido: { name: "tele que se enciende", family: "tele", hint: "se enciende al empezar el tramo y se apaga al acabar: para abrir o cerrar", draw: encendido },
  pared: { name: "pared de teles", family: "tele", hint: "doce teles con fotos del directo, cada una a su pulso", draw: pared },
  fotos: { name: "fotos de la sesión", family: "banda", hint: "una foto cada 2 compases, en dos tintas o en trama", draw: fotos },
  directo: { name: "fotos del directo", family: "banda", hint: "una por compás, con golpe de zoom en cada pulso", draw: directo },
  dibujo: { name: "dibujo a mano", family: "banda", opt: "dibujo", hint: "un dibujo vuestro, grande y temblando como animación a mano", draw: dibujo },
  logo: { name: "logo", family: "banda", hint: "el logo enorme, temblando, con ecos en cada compás", draw: logo },
  marquesina: { name: "marquesina", family: "caña", opt: "texto", hint: "una palabra gigante cruzando en filas, a saltos de pulso", draw: marquesina },
  estrobo: { name: "golpes de color", family: "caña", hint: "un campo de color por pulso (nunca más de 3 por segundo)", draw: estrobo },
  formas: { name: "formas", family: "caña", hint: "una forma grande por pulso; se parte al final del compás", draw: formas },
  tunel: { name: "túnel", family: "caña", hint: "marcos que vienen hacia ti, uno por pulso", draw: tunel },
  pelicula: { name: "película", family: "calma", hint: "grano, polvo y fugas de luz cálida", draw: pelicula },
  lluvia: { name: "lluvia en el cristal", family: "calma", hint: "gotas sobre luces de ciudad desenfocadas", draw: lluvia },
  cielo: { name: "cielo", family: "calma", hint: "atardecer con nubes despacio y estrellas", draw: cielo },
  luces: { name: "luces", family: "calma", hint: "luces desenfocadas que flotan", draw: luces },
};
export const LOOP_FAMILIES: { id: LoopFamily; label: string }[] = [
  { id: "tele", label: "tele" }, { id: "banda", label: "vuestro material" }, { id: "caña", label: "caña" }, { id: "calma", label: "calma" },
];
export const isLoop = (id: string) => id in LOOPS;
export function drawLoop(g: CanvasRenderingContext2D, W: number, H: number, t: number, id: string, c: LoopCtx) {
  g.save();
  LOOPS[id].draw(g, W, H, t, c);
  g.restore();
  g.globalAlpha = 1;
}

/* Vídeos de serie (8 s en bucle, en public/video/editor). */
export const SERIES_VIDEOS = [
  { name: "nmso-mar", label: "el mar (No me sale olvidarte)" },
  { name: "persianas", label: "persianas" },
  { name: "ventanas", label: "ventanas de noche" },
  { name: "aeropuerto", label: "panel de salidas" },
  { name: "vhs", label: "cinta VHS" },
];
