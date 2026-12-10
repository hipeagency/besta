/* Carteles: el motor que pinta un cartel en un <canvas>.
   La vista previa y el PNG que se descarga salen de la misma función,
   así que lo que se ve es lo que se exporta. Sin librerías de dibujo:
   Canvas 2D, las fuentes de la marca (Jost y DM Mono), el logo y
   `qrcode` para el código QR.

   Todo se mide en «u»: 1 u = 1 px de un cartel de 1080 de lado corto.
   Así una plantilla vale igual para post, story, pantalla o cartel A3.

   Dos tipos de piezas:
   · las de la plantilla (logo, fecha, título…): la plantilla les da su
     sitio y el cartel guarda solo lo que se ha tocado (moverla, tamaño,
     color, esconderla);
   · las añadidas (texto libre, foto, logo, bloque de color): viven en
     `extras`, en orden de capas (la última, encima).
   `render` devuelve dónde quedó cada pieza para poder seleccionarla y
   arrastrarla en la vista previa. */
import QRCode from "qrcode";

export type Format = "post" | "story" | "cuadrado" | "pantalla" | "cartel";
export type Layout = "bolo" | "gira" | "soldout" | "anuncio" | "tipo" | "libre";
export type Tone = "noche" | "senal" | "crema";
export type ElId = "logo" | "kicker" | "date" | "title" | "subtitle" | "footer" | "band" | "lines" | "qr";
export type ElColor = "crema" | "noche" | "senal";
export interface ElOverride { dx?: number; dy?: number; scale?: number; hidden?: boolean; color?: ElColor }
export interface Box { x: number; y: number; w: number; h: number }

export type ExtraKind = "text" | "image" | "logo" | "block";
export interface Extra {
  id: string;
  kind: ExtraKind;
  x: number; y: number;        // centro, en fracción del ancho / alto
  w: number;                   // ancho en fracción del ancho (imagen, logo, bloque)
  h?: number;                  // alto en fracción del alto (bloque)
  text?: string;
  size?: number;               // cuerpo del texto en u
  weight?: 400 | 500 | 700 | 800;
  mono?: boolean;
  align?: "left" | "center" | "right";
  color?: ElColor;
  opacity?: number;            // 0–1
  src?: string;                // imagen
  bw?: boolean;
  hidden?: boolean;
}

export const FORMATS: Record<Format, { w: number; h: number; label: string; hint: string }> = {
  post: { w: 1080, h: 1350, label: "post", hint: "Instagram 4:5" },
  story: { w: 1080, h: 1920, label: "story", hint: "stories y reels 9:16" },
  cuadrado: { w: 1080, h: 1080, label: "cuadrado", hint: "1:1" },
  pantalla: { w: 1920, h: 1080, label: "pantalla", hint: "16:9, YouTube o pantallas" },
  cartel: { w: 2480, h: 3508, label: "cartel A4/A3", hint: "para imprimir (300 ppp en A4)" },
};

export const LAYOUTS: Record<Layout, { name: string; desc: string; photo: boolean }> = {
  bolo: { name: "bolo", desc: "fecha grande, ciudad y sala", photo: true },
  gira: { name: "gira", desc: "todas las fechas en lista", photo: true },
  soldout: { name: "sold out", desc: "franja de entradas agotadas", photo: true },
  anuncio: { name: "anuncio", desc: "single, videoclip, aviso", photo: true },
  tipo: { name: "solo texto", desc: "sin foto, tipografía grande", photo: false },
  libre: { name: "en blanco", desc: "fondo liso y lo montas tú", photo: false },
};

export const EL_NAMES: Record<ElId, string> = {
  logo: "logo", kicker: "línea de arriba", date: "fecha", title: "título", subtitle: "subtítulo",
  footer: "pie", band: "franja", lines: "fechas de la gira", qr: "código QR",
};
/** Qué piezas tiene cada plantilla (el QR, cuando hay enlace). */
export const LAYOUT_ELS: Record<Layout, ElId[]> = {
  bolo: ["logo", "kicker", "date", "title", "subtitle", "footer", "qr"],
  gira: ["logo", "kicker", "title", "subtitle", "lines", "footer", "qr"],
  soldout: ["logo", "kicker", "band", "date", "subtitle", "footer", "qr"],
  anuncio: ["logo", "kicker", "title", "subtitle", "date", "footer", "qr"],
  tipo: ["logo", "kicker", "title", "date", "subtitle", "footer", "qr"],
  libre: ["qr"],
};
export const EXTRA_NAMES: Record<ExtraKind, string> = { text: "texto", image: "foto", logo: "logo", block: "bloque" };

export interface PosterDesign {
  id: string;
  name: string;
  layout: Layout;
  format: Format;
  kicker: string;     // línea pequeña de arriba (mono)
  title: string;      // lo grande: ciudad, «gira 2027», título del single
  subtitle: string;   // sala · hora, fecha de salida…
  date: string;       // «12.12» en bolo; texto libre
  lines: string[];    // gira: una fecha por línea «12.12 · barcelona · sala x»
  footer: string;     // «entradas en besta.es»
  qr?: string;        // enlace del código QR (vacío: sin QR)
  photo?: string;     // url (pública) o blob: mientras no se guarda
  fx: { x: number; y: number; zoom: number };   // encuadre de la foto: centro 0–1 y zoom ≥ 1
  bw: boolean;        // blanco y negro
  darken: number;     // 0–1
  grain: boolean;
  tone: Tone;         // color del panel / fondo
  els?: Partial<Record<ElId, ElOverride>>;   // lo que se ha cambiado de cada pieza de la plantilla
  extras?: Extra[];                           // piezas añadidas, en orden de capas
  gigId?: string;
  updatedAt?: string;
  by?: string;
}

export const COLORS = { noche: "#0F0B08", tubo: "#1C1510", crema: "#F6E6CC", senal: "#DB7E4E" };
const C = COLORS;
const TONE_BG: Record<Tone, string> = { noche: C.noche, senal: C.senal, crema: C.crema };
const TONE_FG: Record<Tone, string> = { noche: C.crema, senal: C.noche, crema: C.noche };
const TONE_ACC: Record<Tone, string> = { noche: C.senal, senal: C.crema, crema: C.senal };
export const fade = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

// ---------- recursos ----------
const imgCache = new Map<string, Promise<HTMLImageElement>>();
export function loadImage(src: string): Promise<HTMLImageElement> {
  let p = imgCache.get(src);
  if (!p) {
    p = new Promise((ok, ko) => {
      const im = new Image();
      if (!src.startsWith("blob:") && !src.startsWith("data:") && !src.startsWith("/")) im.crossOrigin = "anonymous";
      im.onload = () => ok(im);
      im.onerror = () => { imgCache.delete(src); ko(new Error("No se pudo cargar la imagen")); };
      im.src = src;
    });
    imgCache.set(src, p);
  }
  return p;
}
/** Carga las fotos de las piezas añadidas. */
export async function loadExtraImages(d: PosterDesign): Promise<Record<string, HTMLImageElement>> {
  const srcs = [...new Set((d.extras ?? []).filter(x => x.kind === "image" && x.src).map(x => x.src!))];
  const out: Record<string, HTMLImageElement> = {};
  await Promise.all(srcs.map(s => loadImage(s).then(im => { out[s] = im; }).catch(() => undefined)));
  return out;
}

let fontsReady: Promise<void> | null = null;
export function loadFonts() {
  fontsReady ??= Promise.all([
    "400 40px Jost", "500 40px Jost", "600 40px Jost", "700 40px Jost", "800 40px Jost",
    "400 40px 'DM Mono'", "500 40px 'DM Mono'",
  ].map(f => document.fonts.load(f))).then(() => undefined).catch(() => undefined);
  return fontsReady;
}

/* B/N a mano (ctx.filter no existe en todos los Safari). */
const bwCache = new Map<string, HTMLCanvasElement>();
function grayscale(img: HTMLImageElement): HTMLCanvasElement {
  const hit = bwCache.get(img.src);
  if (hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = img.naturalWidth; cv.height = img.naturalHeight;
  const x = cv.getContext("2d")!;
  x.drawImage(img, 0, 0);
  try {
    const d = x.getImageData(0, 0, cv.width, cv.height), p = d.data;
    for (let i = 0; i < p.length; i += 4) {
      let l = 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
      l = Math.max(0, Math.min(255, (l - 128) * 1.12 + 128));
      p[i] = p[i + 1] = p[i + 2] = l;
    }
    x.putImageData(d, 0, 0);
  } catch { /* imagen sin CORS: se queda en color */ }
  bwCache.set(img.src, cv);
  return cv;
}

let noiseTile: HTMLCanvasElement | null = null;
function noise() {
  if (noiseTile) return noiseTile;
  const cv = document.createElement("canvas");
  cv.width = cv.height = 256;
  const x = cv.getContext("2d")!;
  const d = x.createImageData(256, 256);
  for (let i = 0; i < d.data.length; i += 4) {
    const v = Math.random() * 255;
    d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255;
  }
  x.putImageData(d, 0, 0);
  return (noiseTile = cv);
}

const qrCache = new Map<string, { size: number; data: ArrayLike<number | boolean> }>();
function qrModules(text: string) {
  let m = qrCache.get(text);
  if (!m) {
    const q = QRCode.create(text, { errorCorrectionLevel: "M" });
    m = { size: q.modules.size, data: q.modules.data as unknown as ArrayLike<number> };
    qrCache.set(text, m);
  }
  return m;
}

// ---------- utilidades de dibujo ----------
type Ctx = CanvasRenderingContext2D;
const font = (w: number, px: number, mono = false) => `${w} ${Math.round(px)}px ${mono ? "'DM Mono', ui-monospace, monospace" : "Jost, system-ui, sans-serif"}`;

function fit(ctx: Ctx, text: string, maxW: number, max: number, weight = 800, min = 10) {
  let px = max;
  ctx.font = font(weight, px);
  const w = ctx.measureText(text || " ").width;
  if (w > maxW) px = Math.max(min, Math.floor(px * maxW / w));
  return px;
}

function wrap(ctx: Ctx, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of (text || "").split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const t = line ? `${line} ${word}` : word;
      if (ctx.measureText(t).width > maxW && line) { out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out;
}

/** Una línea de texto. Devuelve su caja. */
function text(ctx: Ctx, s: string, x: number, y: number, px: number, weight: number, color: string, align: CanvasTextAlign = "left", mono = false): Box {
  ctx.font = font(weight, px, mono);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(s, x, y);
  const w = ctx.measureText(s).width;
  ctx.textAlign = "left";
  return { x: align === "left" ? x : align === "center" ? x - w / 2 : x - w, y: y - px * 0.8, w, h: px * 1.02 };
}

/** Texto con tracking (letterSpacing no existe en todos los navegadores). */
function spacedW(ctx: Ctx, s: string, px: number, track: number) {
  ctx.font = font(500, px, true);
  const chars = [...s];
  return chars.reduce((t, c) => t + ctx.measureText(c).width, 0) + track * Math.max(0, chars.length - 1);
}
function spaced(ctx: Ctx, s: string, x: number, y: number, px: number, track: number, color: string, align: "left" | "center" | "right" = "left"): Box {
  const total = spacedW(ctx, s, px, track);
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const x0 = align === "left" ? x : align === "center" ? x - total / 2 : x - total;
  let cx = x0;
  for (const c of s) { ctx.fillText(c, cx, y); cx += ctx.measureText(c).width + track; }
  return { x: x0, y: y - px * 0.8, w: total, h: px };
}

function cover(ctx: Ctx, src: CanvasImageSource & { width: number; height: number }, x: number, y: number, w: number, h: number, fx: PosterDesign["fx"]) {
  const iw = src.width, ih = src.height;
  const k = Math.max(w / iw, h / ih) * Math.max(1, fx.zoom || 1);
  const sw = w / k, sh = h / k;
  const sx = Math.min(iw - sw, Math.max(0, fx.x * iw - sw / 2));
  const sy = Math.min(ih - sh, Math.max(0, fx.y * ih - sh / 2));
  ctx.drawImage(src, sx, sy, sw, sh, x, y, w, h);
}

function photoLayer(l: L, x: number, y: number, w: number, h: number, minDarken = 0) {
  const { ctx, d, a } = l;
  ctx.fillStyle = C.tubo;
  ctx.fillRect(x, y, w, h);
  if (!a.photo) {
    ctx.fillStyle = "rgba(246,230,204,.25)";
    ctx.font = font(500, Math.min(w, h) * 0.04, true);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("elige o sube una foto", x + w / 2, y + h / 2);
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    return;
  }
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  cover(ctx, d.bw ? grayscale(a.photo) : a.photo, x, y, w, h, d.fx);
  const dk = Math.max(d.darken, minDarken);
  if (dk > 0) { ctx.fillStyle = `rgba(15,11,8,${dk})`; ctx.fillRect(x, y, w, h); }
  ctx.restore();
}

function gradient(ctx: Ctx, x: number, y0: number, y1: number, w: number, from = 0, to = 0.92) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, `rgba(15,11,8,${from})`);
  g.addColorStop(1, `rgba(15,11,8,${to})`);
  ctx.fillStyle = g;
  ctx.fillRect(x, y0, w, y1 - y0);
}

// ---------- piezas de la plantilla ----------
export interface Assets {
  photo: HTMLImageElement | null; logoCrema: HTMLImageElement | null; logoTinta: HTMLImageElement | null;
  images?: Record<string, HTMLImageElement>;
}
export type Boxes = Record<string, Box>;
type L = { ctx: Ctx; d: PosterDesign; a: Assets; W: number; H: number; u: number; pad: number; wide: boolean; boxes: Boxes };
type Col = (def: string) => string;

/* Pinta una pieza con lo que el cartel haya cambiado de ella: primero se
   mide sin pintar (transparente) para saber su centro, luego se pinta
   movida y escalada alrededor de ese centro. */
function el(l: L, id: ElId, draw: (col: Col) => Box | undefined) {
  const o = l.d.els?.[id] ?? {};
  if (o.hidden) return;
  const { ctx, W, H } = l;
  const col: Col = def => (o.color ? C[o.color] : def);
  ctx.save(); ctx.globalAlpha = 0; const b = draw(col); ctx.restore();
  if (!b) return;
  const s = o.scale ?? 1, tx = (o.dx ?? 0) * W, ty = (o.dy ?? 0) * H;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  ctx.save();
  ctx.translate(cx + tx, cy + ty); ctx.scale(s, s); ctx.translate(-cx, -cy);
  draw(col);
  ctx.restore();
  l.boxes[id] = { x: cx + tx - (b.w * s) / 2, y: cy + ty - (b.h * s) / 2, w: b.w * s, h: b.h * s };
}

/** El logo de la banda en crema, tinta (noche) o señal. */
function drawLogo(l: L, x: number, y: number, w: number, color: ElColor, alpha = 1): Box | undefined {
  const img = color === "crema" ? l.a.logoCrema : l.a.logoTinta;
  if (!img) return undefined;
  const crop = color === "crema" ? { sx: 105, sy: 361, sw: 906, sh: 277 } : { sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight };
  const h = w * crop.sh / crop.sw;
  const { ctx } = l;
  ctx.save();
  ctx.globalAlpha *= alpha;
  if (color === "senal") {
    const t = document.createElement("canvas");
    t.width = Math.max(1, Math.round(w)); t.height = Math.max(1, Math.round(h));
    const tc = t.getContext("2d")!;
    tc.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, t.width, t.height);
    tc.globalCompositeOperation = "source-in"; tc.fillStyle = C.senal; tc.fillRect(0, 0, t.width, t.height);
    ctx.drawImage(t, x, y, w, h);
  } else ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, x, y, w, h);
  ctx.restore();
  return { x, y, w, h };
}

function logoEl(l: L, x: number, y: number, w: number, dark: boolean, align: "left" | "center" = "left") {
  el(l, "logo", () => {
    const color: ElColor = l.d.els?.logo?.color ?? (dark ? "noche" : "crema");
    const img = color === "crema" ? l.a.logoCrema : l.a.logoTinta;
    if (!img) return undefined;
    const ratio = color === "crema" ? 277 / 906 : img.naturalHeight / img.naturalWidth;
    return drawLogo(l, align === "center" ? x - w / 2 : x, y, w, color) ?? { x, y, w, h: w * ratio };
  });
}

function kickerEl(l: L, x: number, y: number, color: string, align: "left" | "center" | "right" = "right") {
  if (!l.d.kicker) return;
  el(l, "kicker", col => spaced(l.ctx, l.d.kicker.toUpperCase(), x, y, 30 * l.u, 6 * l.u, col(color), align));
}

function footerEl(l: L, x: number, y: number, color: string, dot: string, align: "left" | "center" = "left") {
  if (!l.d.footer) return;
  el(l, "footer", col => {
    const { ctx, u } = l;
    const r = 9 * u;
    if (align === "center") return spaced(ctx, l.d.footer.toUpperCase(), x, y, 30 * u, 4 * u, col(color), "center");
    ctx.fillStyle = dot; ctx.beginPath(); ctx.arc(x + r, y - 10 * u, r, 0, Math.PI * 2); ctx.fill();
    const b = spaced(ctx, l.d.footer.toUpperCase(), x + r * 2 + 14 * u, y, 30 * u, 4 * u, col(color));
    return { x, y: b.y, w: b.x + b.w - x, h: b.h };
  });
}

function qrEl(l: L) {
  const { d, W, u, pad } = l;
  if (!d.qr?.trim()) return;
  el(l, "qr", col => {
    const { ctx } = l;
    const size = 190 * u, x = W - pad - size, y = pad + 84 * u;
    let m: { size: number; data: ArrayLike<number | boolean> };
    try { m = qrModules(d.qr!.trim()); } catch { return undefined; }
    const q = 12 * u, inner = size - q * 2, cell = inner / m.size;
    const bg = col(C.crema);
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.roundRect(x, y, size, size, 14 * u); ctx.fill();
    ctx.fillStyle = bg === C.noche ? C.crema : C.noche;
    for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.data[r * m.size + c]) ctx.fillRect(x + q + c * cell, y + q + r * cell, cell + 0.5, cell + 0.5);
    return { x, y, w: size, h: size };
  });
}

// ---------- piezas añadidas ----------
/** Caja de una pieza añadida, sin pintar. */
function extraBox(l: L, x: Extra): Box | undefined {
  const { ctx, W, H, u } = l;
  const cx = x.x * W, cy = x.y * H;
  if (x.kind === "text") {
    const px = (x.size ?? 80) * u, lines = (x.text || " ").split("\n");
    const ws = lines.map(t => (x.mono ? spacedW(ctx, t.toUpperCase(), px, px * 0.18) : (ctx.font = font(x.weight ?? 700, px), ctx.measureText(t).width)));
    const w = Math.max(...ws, px * 0.5), h = px * 1.08 * lines.length;
    return { x: cx - w / 2, y: cy - h / 2, w, h };
  }
  const w = x.w * W;
  let h = (x.h ?? 0.1) * H;
  if (x.kind === "image") { const im = x.src ? l.a.images?.[x.src] : undefined; h = im ? w * im.naturalHeight / im.naturalWidth : w * 0.75; }
  if (x.kind === "logo") h = w * 277 / 906;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

function drawExtra(l: L, x: Extra) {
  if (x.hidden) return;
  const b = extraBox(l, x);
  if (!b) return;
  const { ctx, u } = l;
  const color = C[x.color ?? "crema"], op = x.opacity ?? 1;
  if (x.kind === "block") {
    ctx.fillStyle = fade(color, op);
    ctx.fillRect(b.x, b.y, b.w, b.h);
  } else if (x.kind === "image") {
    const im = x.src ? l.a.images?.[x.src] : undefined;
    ctx.save(); ctx.globalAlpha = op;
    if (im) ctx.drawImage(x.bw ? grayscale(im) : im, b.x, b.y, b.w, b.h);
    else { ctx.fillStyle = C.tubo; ctx.fillRect(b.x, b.y, b.w, b.h); }
    ctx.restore();
  } else if (x.kind === "logo") {
    drawLogo(l, b.x, b.y, b.w, x.color ?? "crema", op);
  } else {
    const px = (x.size ?? 80) * u, lines = (x.text || "").split("\n"), lh = px * 1.08;
    const al = x.align ?? "center";
    const ax = al === "left" ? b.x : al === "center" ? b.x + b.w / 2 : b.x + b.w;
    lines.forEach((t, i) => {
      const y = b.y + lh * i + px * 0.86;
      if (x.mono) spaced(ctx, t.toUpperCase(), ax, y, px, px * 0.18, fade(color, op), al);
      else text(ctx, t, ax, y, px, x.weight ?? 700, fade(color, op), al);
    });
  }
  l.boxes[`x:${x.id}`] = b;
}

/* ---------- dibujo ---------- */
export function render(cv: HTMLCanvasElement, d: PosterDesign, a: Assets): Boxes {
  const { w: W, h: H } = FORMATS[d.format];
  if (cv.width !== W) cv.width = W;
  if (cv.height !== H) cv.height = H;
  const ctx = cv.getContext("2d")!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.clearRect(0, 0, W, H);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  const u = Math.min(W, H) / 1080;
  const l: L = { ctx, d, a, W, H, u, pad: 72 * u, wide: W > H, boxes: {} };
  ({ bolo, gira, soldout, anuncio, tipo, libre } as Record<Layout, (l: L) => void>)[d.layout]?.(l);
  qrEl(l);
  for (const x of d.extras ?? []) drawExtra(l, x);
  if (d.grain) {
    ctx.save(); ctx.globalAlpha = 0.07; ctx.globalCompositeOperation = "overlay";
    ctx.fillStyle = ctx.createPattern(noise(), "repeat")!; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  return l.boxes;
}

function libre(l: L) {
  l.ctx.fillStyle = TONE_BG[l.d.tone];
  l.ctx.fillRect(0, 0, l.W, l.H);
}

function bolo(l: L) {
  const { ctx, d, W, H, u, pad, wide } = l;
  if (wide) {
    const split = W * 0.46;
    ctx.fillStyle = TONE_BG[d.tone]; ctx.fillRect(0, 0, W, H);
    photoLayer(l, split, 0, W - split, H);
    const fg = TONE_FG[d.tone], acc = TONE_ACC[d.tone];
    logoEl(l, pad, pad, 260 * u, d.tone === "crema");
    const maxW = split - pad * 2;
    const y = H - pad - 60 * u;
    footerEl(l, pad, y + 40 * u, fg, acc);
    const sp = fit(ctx, d.subtitle, maxW, 48 * u, 500);
    el(l, "subtitle", col => text(ctx, d.subtitle, pad, y - 10 * u, sp, 500, col(fg)));
    const t = d.title.toLowerCase(), tp = fit(ctx, t, maxW, 190 * u);
    el(l, "title", col => text(ctx, t, pad, y - 74 * u, tp, 800, col(fg)));
    const dp = fit(ctx, d.date, maxW, 230 * u);
    el(l, "date", col => text(ctx, d.date, pad, y - 74 * u - tp * 0.95, dp, 800, col(acc)));
    return;
  }
  photoLayer(l, 0, 0, W, H);
  gradient(ctx, 0, H * 0.38, H, W, 0, 0.94);
  gradient(ctx, 0, 0, H * 0.22, W, 0.55, 0);
  logoEl(l, pad, pad, 250 * u, false);
  kickerEl(l, W - pad, pad + 32 * u, C.crema);
  const maxW = W - pad * 2, footY = H - pad;
  footerEl(l, pad, footY, C.crema, C.senal);
  const sp = fit(ctx, d.subtitle, maxW, 50 * u, 500), subY = footY - 70 * u;
  el(l, "subtitle", col => text(ctx, d.subtitle, pad, subY, sp, 500, col(C.crema)));
  const t = d.title.toLowerCase(), tp = fit(ctx, t, maxW, 200 * u), titleY = subY - sp * 0.9 - 14 * u;
  el(l, "title", col => text(ctx, t, pad, titleY, tp, 800, col(C.crema)));
  const dp = fit(ctx, d.date, maxW, 260 * u);
  el(l, "date", col => text(ctx, d.date, pad - dp * 0.04, titleY - tp * 0.92, dp, 800, col(C.senal)));
}

function gira(l: L) {
  const { ctx, d, W, H, u, pad, wide } = l;
  const lines = d.lines.filter(x => x.trim());
  const bg = TONE_BG[d.tone], fg = TONE_FG[d.tone], acc = TONE_ACC[d.tone];
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const pb = wide ? { x: 0, y: 0, w: W * 0.42, h: H } : { x: 0, y: 0, w: W, h: H * (lines.length > 8 ? 0.42 : 0.5) };
  photoLayer(l, pb.x, pb.y, pb.w, pb.h);
  if (!wide) gradient(ctx, 0, pb.h * 0.45, pb.h, W, 0, 0.75);
  logoEl(l, pad, pad, 230 * u, false);
  kickerEl(l, W - pad, pad + 32 * u, C.crema);
  const tx = wide ? pb.w + pad : pad;
  const maxW = (wide ? W - pb.w : W) - pad * 2;
  const t = d.title.toLowerCase(), tp = fit(ctx, t, maxW, 170 * u);
  const titleY = wide ? pad + tp * 0.85 : pb.h - 36 * u;
  el(l, "title", col => text(ctx, t, tx, titleY, tp, 800, col(wide ? fg : C.crema)));
  if (d.subtitle) el(l, "subtitle", col => text(ctx, d.subtitle, tx, wide ? titleY + 60 * u : titleY - tp * 0.92, 40 * u, 500, col(wide ? acc : C.crema)));
  const top = wide ? titleY + (d.subtitle ? 120 : 70) * u : pb.h + pad * 0.8;
  const bottom = H - pad - (d.footer ? 70 * u : 0);
  const n = Math.max(1, lines.length);
  const rowH = Math.min(96 * u, (bottom - top) / n);
  const px = Math.min(52 * u, rowH * 0.62);
  el(l, "lines", col => {
    const cfg = col(fg), cacc = l.d.els?.lines?.color ? cfg : acc;
    ctx.font = font(500, px * 0.82, true);
    const dw = ctx.measureText("00.00 ").width;
    if (!lines.length) return text(ctx, "añade fechas a la gira", tx, top + 60 * u, 36 * u, 500, fade(cfg, 0.5), "left", true);
    lines.forEach((raw, i) => {
      const [date, city, ...more] = raw.split(/\s*[·|]\s*/);
      const y = top + rowH * i + rowH * 0.72;
      text(ctx, (date || "").toUpperCase(), tx, y, px * 0.82, 500, cacc, "left", true);
      const cb = text(ctx, (city || "").toLowerCase(), tx + dw + 18 * u, y, px, 700, cfg);
      if (more.length) {
        ctx.font = font(400, px * 0.8);
        const room = maxW - dw - 18 * u - cb.w - 14 * u;
        let s = more.join(" · ");
        const full = s;
        while (s.length > 3 && ctx.measureText(s).width > room) s = s.slice(0, -2);
        if (s !== full) s = s.trimEnd() + "…";
        text(ctx, s, cb.x + cb.w + 14 * u, y, px * 0.8, 400, fade(cfg, 0.72));
      }
      if (i < lines.length - 1) { ctx.fillStyle = fade(cfg, 0.12); ctx.fillRect(tx, top + rowH * (i + 1), maxW, Math.max(1, 2 * u)); }
    });
    return { x: tx, y: top, w: maxW, h: rowH * lines.length };
  });
  footerEl(l, tx, H - pad, fg, acc);
}

function soldout(l: L) {
  const { ctx, d, W, H, u, pad } = l;
  photoLayer(l, 0, 0, W, H, 0.25);
  gradient(ctx, 0, H * 0.55, H, W, 0, 0.85);
  logoEl(l, W / 2, pad, 230 * u, false, "center");
  const band = (d.title || "sold out").toLowerCase();
  const bp = fit(ctx, band, W * 0.86, 230 * u), bh = bp * 1.25, cy = H * 0.47;
  if (d.kicker) el(l, "kicker", col => spaced(ctx, d.kicker.toUpperCase(), W / 2, cy - bp * 1.1, 30 * u, 6 * u, col(C.crema), "center"));
  el(l, "band", col => {
    ctx.save();
    ctx.translate(W / 2, cy);
    ctx.rotate(-7 * Math.PI / 180);
    const bw = Math.hypot(W, H) * 1.2;
    const fill = col(d.tone === "crema" ? C.crema : C.senal);
    ctx.fillStyle = fill;
    ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
    ctx.fillStyle = fill === C.noche ? C.crema : C.noche;
    ctx.font = font(800, bp); ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(band, 0, bp * 0.04);
    ctx.restore();
    return { x: 0, y: cy - bh * 0.95, w: W, h: bh * 1.9 };
  });
  const maxW = W - pad * 2;
  const dp = fit(ctx, d.date, maxW, 120 * u);
  el(l, "date", col => text(ctx, d.date, W / 2, H - pad - 140 * u, dp, 800, col(C.senal), "center"));
  const sp = fit(ctx, d.subtitle, maxW, 48 * u, 500);
  el(l, "subtitle", col => text(ctx, d.subtitle, W / 2, H - pad - 70 * u, sp, 500, col(C.crema), "center"));
  footerEl(l, W / 2, H - pad, C.crema, C.senal, "center");
}

function anuncio(l: L) {
  const { ctx, d, W, H, u, pad } = l;
  photoLayer(l, 0, 0, W, H);
  gradient(ctx, 0, H * 0.3, H, W, 0, 0.9);
  gradient(ctx, 0, 0, H * 0.25, W, 0.5, 0);
  logoEl(l, pad, pad, 230 * u, false);
  kickerEl(l, W - pad, pad + 32 * u, C.senal);
  const maxW = W - pad * 2;
  let px = 170 * u;
  ctx.font = font(800, px);
  let lines = wrap(ctx, d.title.toLowerCase(), maxW);
  while ((lines.length > 3 || lines.some(t => ctx.measureText(t).width > maxW)) && px > 40 * u) { px *= 0.92; ctx.font = font(800, px); lines = wrap(ctx, d.title.toLowerCase(), maxW); }
  const footY = H - pad;
  footerEl(l, pad, footY, C.crema, C.senal);
  let y = footY - (d.footer ? 80 * u : 0);
  if (d.date) { const yy = y; el(l, "date", col => text(ctx, d.date, pad, yy, 60 * u, 700, col(C.senal))); y -= 80 * u; }
  if (d.subtitle) { const yy = y, sp = fit(ctx, d.subtitle, maxW, 48 * u, 500); el(l, "subtitle", col => text(ctx, d.subtitle, pad, yy, sp, 500, col(C.crema))); y -= 70 * u; }
  const last = y, fpx = px;
  el(l, "title", col => {
    let yy = last, box: Box | null = null;
    for (let i = lines.length - 1; i >= 0; i--) {
      const b = text(ctx, lines[i], pad - fpx * 0.03, yy, fpx, 800, col(C.crema));
      box = box ? union(box, b) : b;
      yy -= fpx * 0.95;
    }
    return box ?? undefined;
  });
}

const union = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

function tipo(l: L) {
  const { ctx, d, W, H, u, pad } = l;
  const bg = TONE_BG[d.tone], fg = TONE_FG[d.tone], acc = TONE_ACC[d.tone];
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  logoEl(l, pad, pad, 250 * u, d.tone !== "noche");
  kickerEl(l, W - pad, pad + 32 * u, acc);
  const maxW = W - pad * 2;
  const words = d.title.toLowerCase().split(/\s+/).filter(Boolean);
  const avail = H - pad * 2 - 260 * u;
  let px = Math.min(320 * u, avail / Math.max(1, words.length) / 0.92);
  ctx.font = font(800, px);
  const widest = Math.max(...words.map(w => ctx.measureText(w).width), 1);
  if (widest > maxW) px *= maxW / widest;
  const fpx = px, recolor = !!d.els?.title?.color;
  el(l, "title", col => {
    let y = pad + 230 * u + fpx * 0.8, box: Box | null = null;
    words.forEach((w, i) => {
      const b = text(ctx, w, pad - fpx * 0.03, y, fpx, 800, i === words.length - 1 && !recolor ? acc : col(fg));
      box = box ? union(box, b) : b;
      y += fpx * 0.92;
    });
    return box ?? undefined;
  });
  const footY = H - pad;
  footerEl(l, pad, footY, fg, acc);
  if (d.subtitle) { const sp = fit(ctx, d.subtitle, maxW, 48 * u, 500); el(l, "subtitle", col => text(ctx, d.subtitle, pad, footY - 70 * u, sp, 500, col(fg))); }
  if (d.date) { const dp = fit(ctx, d.date, maxW, 64 * u, 700); el(l, "date", col => text(ctx, d.date, pad, footY - (d.subtitle ? 140 : 70) * u, dp, 700, col(acc))); }
}

export async function exportPng(d: PosterDesign, a: Assets): Promise<Blob> {
  const cv = document.createElement("canvas");
  const images = { ...(a.images ?? {}), ...(await loadExtraImages(d)) };
  render(cv, d, { ...a, images });
  const blob = await new Promise<Blob | null>(r => cv.toBlob(r, "image/png"));
  if (!blob) throw new Error("No se pudo exportar");
  return blob;
}
