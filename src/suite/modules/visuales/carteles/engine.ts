/* Carteles: el motor que pinta un cartel en un <canvas>.
   La vista previa y el PNG que se descarga salen de la misma función,
   así que lo que se ve es lo que se exporta. Sin librerías: Canvas 2D,
   las fuentes de la marca (Jost y DM Mono) y el logo.

   Todo se mide en «u»: 1 u = 1 px de un cartel de 1080 de lado corto.
   Así una plantilla vale igual para post, story, pantalla o cartel A3. */

export type Format = "post" | "story" | "cuadrado" | "pantalla" | "cartel";
export type Layout = "bolo" | "gira" | "soldout" | "anuncio" | "tipo";
export type Tone = "noche" | "senal" | "crema";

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
};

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
  photo?: string;     // url (pública) o blob: mientras no se guarda
  fx: { x: number; y: number; zoom: number };   // encuadre de la foto: centro 0–1 y zoom ≥ 1
  bw: boolean;        // blanco y negro
  darken: number;     // 0–1
  grain: boolean;
  tone: Tone;         // color del panel / fondo
  gigId?: string;
  updatedAt?: string;
  by?: string;
}

const C = { noche: "#0F0B08", tubo: "#1C1510", crema: "#F6E6CC", senal: "#E8662C" };
const TONE_BG: Record<Tone, string> = { noche: C.noche, senal: C.senal, crema: C.crema };
const TONE_FG: Record<Tone, string> = { noche: C.crema, senal: C.noche, crema: C.noche };
const TONE_ACC: Record<Tone, string> = { noche: C.senal, senal: C.crema, crema: C.senal };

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
  const key = img.src;
  const hit = bwCache.get(key);
  if (hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = img.naturalWidth; cv.height = img.naturalHeight;
  const x = cv.getContext("2d")!;
  x.drawImage(img, 0, 0);
  try {
    const d = x.getImageData(0, 0, cv.width, cv.height), p = d.data;
    for (let i = 0; i < p.length; i += 4) {
      // luminancia con un poco más de contraste
      let l = 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
      l = Math.max(0, Math.min(255, (l - 128) * 1.12 + 128));
      p[i] = p[i + 1] = p[i + 2] = l;
    }
    x.putImageData(d, 0, 0);
  } catch { /* imagen sin CORS: se queda en color */ }
  bwCache.set(key, cv);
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

// ---------- utilidades de dibujo ----------
type Ctx = CanvasRenderingContext2D;
const font = (w: number, px: number, mono = false) => `${w} ${Math.round(px)}px ${mono ? "'DM Mono', ui-monospace, monospace" : "Jost, system-ui, sans-serif"}`;

/** Tamaño de letra que hace caber `text` en `maxW` (sin pasar de `max`). */
function fit(ctx: Ctx, text: string, maxW: number, max: number, weight = 800, min = 10) {
  let px = max;
  ctx.font = font(weight, px);
  const w = ctx.measureText(text || " ").width;
  if (w > maxW) px = Math.max(min, Math.floor(px * maxW / w));
  return px;
}

/** Corta en líneas que quepan en `maxW`. */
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

/** Texto con tracking (letterSpacing no existe en todos los navegadores). */
function spaced(ctx: Ctx, text: string, x: number, y: number, track: number, align: "left" | "center" | "right" = "left") {
  const chars = [...text];
  const total = chars.reduce((s, c) => s + ctx.measureText(c).width, 0) + track * Math.max(0, chars.length - 1);
  let cx = align === "left" ? x : align === "center" ? x - total / 2 : x - total;
  const prev = ctx.textAlign;
  ctx.textAlign = "left";
  for (const c of chars) { ctx.fillText(c, cx, y); cx += ctx.measureText(c).width + track; }
  ctx.textAlign = prev;
  return total;
}

function cover(ctx: Ctx, src: CanvasImageSource & { width: number; height: number }, x: number, y: number, w: number, h: number, fx: PosterDesign["fx"]) {
  const iw = src.width, ih = src.height;
  const k = Math.max(w / iw, h / ih) * Math.max(1, fx.zoom || 1);
  const sw = w / k, sh = h / k;
  const sx = Math.min(iw - sw, Math.max(0, fx.x * iw - sw / 2));
  const sy = Math.min(ih - sh, Math.max(0, fx.y * ih - sh / 2));
  ctx.drawImage(src, sx, sy, sw, sh, x, y, w, h);
}

function logo(ctx: Ctx, img: HTMLImageElement | null, x: number, y: number, w: number, dark: boolean, align: "left" | "center" = "left") {
  if (!img) return;
  // logo-crema.png es un cuadrado con margen: se recorta a la palabra (906×277)
  const crop = dark ? { sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight } : { sx: 105, sy: 361, sw: 906, sh: 277 };
  const h = w * crop.sh / crop.sw;
  const dx = align === "center" ? x - w / 2 : x;
  ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, dx, y, w, h);
  return h;
}

function photoLayer(ctx: Ctx, d: PosterDesign, img: HTMLImageElement | null, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = C.tubo;
  ctx.fillRect(x, y, w, h);
  if (!img) {
    ctx.fillStyle = "rgba(246,230,204,.25)";
    ctx.font = font(500, Math.min(w, h) * 0.04, true);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("elige o sube una foto", x + w / 2, y + h / 2);
    return;
  }
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  cover(ctx, d.bw ? grayscale(img) : img, x, y, w, h, d.fx);
  if (d.darken > 0) { ctx.fillStyle = `rgba(15,11,8,${d.darken})`; ctx.fillRect(x, y, w, h); }
  ctx.restore();
}

function grainLayer(ctx: Ctx, W: number, H: number) {
  ctx.save();
  ctx.globalAlpha = 0.07;
  ctx.globalCompositeOperation = "overlay";
  ctx.fillStyle = ctx.createPattern(noise(), "repeat")!;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

function gradient(ctx: Ctx, x: number, y0: number, y1: number, w: number, from = 0, to = 0.92) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, `rgba(15,11,8,${from})`);
  g.addColorStop(1, `rgba(15,11,8,${to})`);
  ctx.fillStyle = g;
  ctx.fillRect(x, y0, w, y1 - y0);
}

/* ---------- dibujo ---------- */
export interface Assets { photo: HTMLImageElement | null; logoCrema: HTMLImageElement | null; logoTinta: HTMLImageElement | null }

export function render(cv: HTMLCanvasElement, d: PosterDesign, a: Assets) {
  const { w: W, h: H } = FORMATS[d.format];
  if (cv.width !== W) cv.width = W;
  if (cv.height !== H) cv.height = H;
  const ctx = cv.getContext("2d")!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  const u = Math.min(W, H) / 1080;
  const wide = W > H;
  const pad = 72 * u;
  const L = { ctx, d, a, W, H, u, pad, wide };
  ({ bolo, gira, soldout, anuncio, tipo } as Record<Layout, (l: typeof L) => void>)[d.layout](L);
  if (d.grain) grainLayer(ctx, W, H);
}

type L = { ctx: Ctx; d: PosterDesign; a: Assets; W: number; H: number; u: number; pad: number; wide: boolean };

function kickerTop(l: L, color = C.crema) {
  const { ctx, d, W, u, pad } = l;
  if (!d.kicker) return;
  ctx.fillStyle = color;
  ctx.font = font(500, 30 * u, true);
  ctx.textBaseline = "top";
  spaced(ctx, d.kicker.toUpperCase(), W - pad, pad + 8 * u, 6 * u, "right");
  ctx.textBaseline = "alphabetic";
}

function footerLine(l: L, y: number, color = C.crema, dot = C.senal, align: "left" | "center" = "left") {
  const { ctx, d, W, u, pad } = l;
  if (!d.footer) return;
  ctx.font = font(500, 30 * u, true);
  const r = 9 * u;
  const tx = align === "left" ? pad + r * 2 + 14 * u : W / 2;
  if (align === "left") { ctx.fillStyle = dot; ctx.beginPath(); ctx.arc(pad + r, y - 10 * u, r, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = color;
  spaced(ctx, d.footer.toUpperCase(), tx, y, 4 * u, align);
}

function bolo(l: L) {
  const { ctx, d, a, W, H, u, pad, wide } = l;
  if (wide) {
    // pantalla: foto a la derecha, texto sobre noche a la izquierda
    const split = W * 0.46;
    ctx.fillStyle = TONE_BG[d.tone]; ctx.fillRect(0, 0, W, H);
    photoLayer(ctx, d, a.photo, split, 0, W - split, H);
    const fg = TONE_FG[d.tone], acc = TONE_ACC[d.tone];
    logo(ctx, d.tone === "crema" ? a.logoTinta : a.logoCrema, pad, pad, 260 * u, d.tone === "crema");
    const maxW = split - pad * 2;
    let y = H - pad - 60 * u;
    footerLine(l, y + 40 * u, fg, acc);
    ctx.fillStyle = fg; ctx.font = font(500, fit(ctx, d.subtitle, maxW, 48 * u, 500)); ctx.fillText(d.subtitle, pad, y - 10 * u);
    const tp = fit(ctx, d.title.toLowerCase(), maxW, 190 * u);
    ctx.font = font(800, tp); ctx.fillText(d.title.toLowerCase(), pad, y - 74 * u);
    const dp = fit(ctx, d.date, maxW, 230 * u);
    ctx.fillStyle = acc; ctx.font = font(800, dp); ctx.fillText(d.date, pad, y - 74 * u - tp * 0.95);
    return;
  }
  photoLayer(ctx, d, a.photo, 0, 0, W, H);
  gradient(ctx, 0, H * 0.38, H, W, 0, 0.94);
  gradient(ctx, 0, 0, H * 0.22, W, 0.55, 0);
  logo(ctx, a.logoCrema, pad, pad, 250 * u, false);
  kickerTop(l);
  const maxW = W - pad * 2;
  const footY = H - pad;
  footerLine(l, footY);
  ctx.fillStyle = C.crema;
  const sp = fit(ctx, d.subtitle, maxW, 50 * u, 500);
  ctx.font = font(500, sp);
  const subY = footY - 70 * u;
  ctx.fillText(d.subtitle, pad, subY);
  const tp = fit(ctx, d.title.toLowerCase(), maxW, 200 * u);
  ctx.font = font(800, tp);
  const titleY = subY - sp * 0.9 - 14 * u;
  ctx.fillText(d.title.toLowerCase(), pad, titleY);
  const dp = fit(ctx, d.date, maxW, 260 * u);
  ctx.fillStyle = C.senal; ctx.font = font(800, dp);
  ctx.fillText(d.date, pad - dp * 0.04, titleY - tp * 0.92);
}

function gira(l: L) {
  const { ctx, d, a, W, H, u, pad, wide } = l;
  const lines = d.lines.filter(x => x.trim());
  const bg = TONE_BG[d.tone], fg = TONE_FG[d.tone], acc = TONE_ACC[d.tone];
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // foto arriba (o a la izquierda en pantalla)
  const photoBox = wide ? { x: 0, y: 0, w: W * 0.42, h: H } : { x: 0, y: 0, w: W, h: H * (lines.length > 8 ? 0.42 : 0.5) };
  photoLayer(ctx, d, a.photo, photoBox.x, photoBox.y, photoBox.w, photoBox.h);
  if (!wide) gradient(ctx, 0, photoBox.h * 0.45, photoBox.h, W, 0, 0.75);
  logo(ctx, a.logoCrema, pad, pad, 230 * u, false);
  kickerTop(l);
  // título sobre la foto (abajo) o arriba del panel en pantalla
  const tx = wide ? photoBox.w + pad : pad;
  const maxW = (wide ? W - photoBox.w : W) - pad * 2;
  const tp = fit(ctx, d.title.toLowerCase(), wide ? maxW : W - pad * 2, 170 * u);
  ctx.font = font(800, tp);
  ctx.fillStyle = wide ? fg : C.crema;
  const titleY = wide ? pad + tp * 0.85 : photoBox.h - 36 * u;
  ctx.fillText(d.title.toLowerCase(), tx, titleY);
  if (d.subtitle) {
    ctx.font = font(500, 40 * u); ctx.fillStyle = wide ? acc : C.crema;
    ctx.fillText(d.subtitle, tx, wide ? titleY + 60 * u : titleY - tp * 0.92);
  }
  // lista de fechas
  const top = wide ? titleY + (d.subtitle ? 120 : 70) * u : photoBox.h + pad * 0.8;
  const bottom = H - pad - (d.footer ? 70 * u : 0);
  const n = Math.max(1, lines.length);
  const rowH = Math.min(96 * u, (bottom - top) / n);
  const px = Math.min(52 * u, rowH * 0.62);
  lines.forEach((raw, i) => {
    const [date, ...rest] = raw.split(/\s*[·|]\s*/);
    const y = top + rowH * i + rowH * 0.72;
    ctx.fillStyle = acc; ctx.font = font(500, px * 0.82, true);
    const dw = ctx.measureText("00.00 ").width;
    ctx.fillText((date || "").toUpperCase(), tx, y);
    const [city, ...more] = rest;
    ctx.fillStyle = fg; ctx.font = font(700, px);
    const cityTxt = (city || "").toLowerCase();
    ctx.fillText(cityTxt, tx + dw + 18 * u, y);
    if (more.length) {
      const cw = ctx.measureText(cityTxt + " ").width;
      ctx.font = font(400, px * 0.8); ctx.globalAlpha = 0.72;
      const room = maxW - dw - 18 * u - cw;
      let t = more.join(" · ");
      while (t.length > 3 && ctx.measureText(t).width > room) t = t.slice(0, -2);
      if (t !== more.join(" · ")) t = t.trimEnd() + "…";
      ctx.fillText(t, tx + dw + 18 * u + cw, y);
      ctx.globalAlpha = 1;
    }
    if (i < lines.length - 1) { ctx.fillStyle = fg; ctx.globalAlpha = 0.12; ctx.fillRect(tx, top + rowH * (i + 1), maxW, Math.max(1, 2 * u)); ctx.globalAlpha = 1; }
  });
  if (!lines.length) { ctx.fillStyle = fg; ctx.globalAlpha = 0.5; ctx.font = font(500, 36 * u, true); ctx.fillText("añade fechas a la gira", tx, top + 60 * u); ctx.globalAlpha = 1; }
  if (d.footer) footerLineAt(l, tx, H - pad, fg, acc);
}
function footerLineAt(l: L, x: number, y: number, color: string, dot: string) {
  const { ctx, d, u } = l;
  ctx.font = font(500, 30 * u, true);
  const r = 9 * u;
  ctx.fillStyle = dot; ctx.beginPath(); ctx.arc(x + r, y - 10 * u, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = color;
  spaced(ctx, d.footer.toUpperCase(), x + r * 2 + 14 * u, y, 4 * u);
}

function soldout(l: L) {
  const { ctx, d, a, W, H, u, pad } = l;
  photoLayer(ctx, { ...d, darken: Math.max(d.darken, 0.25) }, a.photo, 0, 0, W, H);
  gradient(ctx, 0, H * 0.55, H, W, 0, 0.85);
  logo(ctx, a.logoCrema, W / 2, pad, 230 * u, false, "center");
  // franja inclinada
  const band = (d.title || "sold out").toLowerCase();
  ctx.save();
  ctx.translate(W / 2, H * 0.47);
  ctx.rotate(-7 * Math.PI / 180);
  const bw = Math.hypot(W, H) * 1.2;
  const bp = fit(ctx, band, W * 0.86, 230 * u);
  const bh = bp * 1.25;
  ctx.fillStyle = TONE_BG[d.tone === "noche" ? "senal" : d.tone];
  ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
  ctx.fillStyle = d.tone === "crema" ? C.noche : d.tone === "noche" ? C.noche : C.noche;
  ctx.font = font(800, bp);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(band, 0, bp * 0.04);
  ctx.restore();
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
  ctx.fillStyle = C.crema;
  if (d.kicker) { ctx.font = font(500, 30 * u, true); spaced(ctx, d.kicker.toUpperCase(), W / 2, H * 0.47 - bp * 1.1, 6 * u, "center"); }
  const maxW = W - pad * 2;
  const dp = fit(ctx, d.date, maxW, 120 * u);
  ctx.font = font(800, dp); ctx.fillStyle = C.senal; ctx.textAlign = "center";
  ctx.fillText(d.date, W / 2, H - pad - 140 * u);
  ctx.fillStyle = C.crema; ctx.font = font(500, fit(ctx, d.subtitle, maxW, 48 * u, 500));
  ctx.fillText(d.subtitle, W / 2, H - pad - 70 * u);
  ctx.textAlign = "left";
  footerLine(l, H - pad, C.crema, C.senal, "center");
}

function anuncio(l: L) {
  const { ctx, d, a, W, H, u, pad } = l;
  photoLayer(ctx, d, a.photo, 0, 0, W, H);
  gradient(ctx, 0, H * 0.3, H, W, 0, 0.9);
  gradient(ctx, 0, 0, H * 0.25, W, 0.5, 0);
  logo(ctx, a.logoCrema, pad, pad, 230 * u, false);
  kickerTop(l, C.senal);
  const maxW = W - pad * 2;
  ctx.fillStyle = C.crema;
  let px = 170 * u;
  ctx.font = font(800, px);
  let lines = wrap(ctx, d.title.toLowerCase(), maxW);
  while ((lines.length > 3 || lines.some(t => ctx.measureText(t).width > maxW)) && px > 40 * u) { px *= 0.92; ctx.font = font(800, px); lines = wrap(ctx, d.title.toLowerCase(), maxW); }
  const footY = H - pad;
  footerLine(l, footY);
  let y = footY - (d.footer ? 80 * u : 0);
  if (d.date) { ctx.font = font(700, 60 * u); ctx.fillStyle = C.senal; ctx.fillText(d.date, pad, y); y -= 80 * u; }
  if (d.subtitle) { ctx.font = font(500, fit(ctx, d.subtitle, maxW, 48 * u, 500)); ctx.fillStyle = C.crema; ctx.fillText(d.subtitle, pad, y); y -= 70 * u; }
  ctx.font = font(800, px); ctx.fillStyle = C.crema;
  for (let i = lines.length - 1; i >= 0; i--) { ctx.fillText(lines[i], pad - px * 0.03, y); y -= px * 0.95; }
}

function tipo(l: L) {
  const { ctx, d, a, W, H, u, pad } = l;
  const bg = TONE_BG[d.tone], fg = TONE_FG[d.tone], acc = TONE_ACC[d.tone];
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  logo(ctx, d.tone === "crema" ? a.logoTinta : d.tone === "senal" ? a.logoTinta : a.logoCrema, pad, pad, 250 * u, d.tone !== "noche");
  kickerTop(l, acc);
  const maxW = W - pad * 2;
  const words = d.title.toLowerCase().split(/\s+/).filter(Boolean);
  // cada palabra en su línea, tan grande como quepa
  const avail = H - pad * 2 - 260 * u;
  let px = Math.min(320 * u, avail / Math.max(1, words.length) / 0.92);
  ctx.font = font(800, px);
  const widest = Math.max(...words.map(w => ctx.measureText(w).width), 1);
  if (widest > maxW) px *= maxW / widest;
  ctx.font = font(800, px); ctx.fillStyle = fg;
  let y = pad + 230 * u + px * 0.8;
  words.forEach((w, i) => { if (i === words.length - 1) ctx.fillStyle = acc; ctx.fillText(w, pad - px * 0.03, y); y += px * 0.92; });
  ctx.fillStyle = fg;
  const footY = H - pad;
  footerLine(l, footY, fg, acc);
  if (d.subtitle) { ctx.font = font(500, fit(ctx, d.subtitle, maxW, 48 * u, 500)); ctx.fillText(d.subtitle, pad, footY - 70 * u); }
  if (d.date) { ctx.font = font(700, fit(ctx, d.date, maxW, 64 * u, 700)); ctx.fillStyle = acc; ctx.fillText(d.date, pad, footY - (d.subtitle ? 140 : 70) * u); }
}

export async function exportPng(d: PosterDesign, a: Assets): Promise<Blob> {
  const cv = document.createElement("canvas");
  render(cv, d, a);
  const blob = await new Promise<Blob | null>(r => cv.toBlob(r, "image/png"));
  if (!blob) throw new Error("No se pudo exportar");
  return blob;
}
