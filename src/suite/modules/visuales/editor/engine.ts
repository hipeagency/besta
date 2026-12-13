/* Un fotograma del proyecto: fondos (con su movimiento y fundido entre
   tramos), momentos, iconos y letra, y la textura de época encima.
   Función del tiempo y nada más: la vista previa y la exportación pintan
   exactamente lo mismo. */
import type { VPClip, VPIcon, VPSource, VPText, VideoProject } from "@/data/types";
import type { AudioFeat } from "../lyric/track";
import { drawBg, drawOverlay, type MediaSource } from "../lyric/engine/backgrounds";
import { PAL } from "../lyric/engine/text";
import { hash } from "../lyric/engine/style";
import { beatLen, builtinUrl, pulse } from "./model";
import { drawLoop, isLoop } from "./loops";

export interface Ctx {
  media: MediaSource;                                  // biblioteca de este ordenador
  feat: AudioFeat;                                     // nivel y golpes de la pista
  image: (url: string) => HTMLImageElement | null;     // dibujos de serie, ya cargados
}

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const easeOut = (p: number) => 1 - (1 - p) ** 3;
const noise = (...xs: number[]) => (hash(...xs) % 10000) / 10000;

export const FONTS: Record<VPText["font"], { css: (px: number) => string; label: string; scale: number; outline?: boolean }> = {
  mano: { css: px => `400 ${px}px "Shadows Into Light", cursive`, label: "a mano", scale: 1.15 },
  rotulador: { css: px => `400 ${px}px "Permanent Marker", cursive`, label: "rotulador", scale: 0.95 },
  brocha: { css: px => `400 ${px}px "Caveat Brush", cursive`, label: "brocha", scale: 1.15 },
  gruesa: { css: px => `800 ${px}px Jost, system-ui, sans-serif`, label: "gruesa", scale: 1 },
  cursiva: { css: px => `italic 800 ${px}px Jost, system-ui, sans-serif`, label: "cursiva", scale: 1 },
  contorno: { css: px => `800 ${px}px Jost, system-ui, sans-serif`, label: "contorno", scale: 1, outline: true },
  fina: { css: px => `400 ${px}px Jost, system-ui, sans-serif`, label: "fina", scale: 1 },
  maquina: { css: px => `500 ${px}px "DM Mono", ui-monospace, monospace`, label: "máquina", scale: 0.9 },
};
/* Para tener las tipografías listas antes de pintar o exportar. */
export const FONT_LOADS = ['800 40px Jost', 'italic 800 40px Jost', '400 40px Jost', '400 40px "Shadows Into Light"', '400 40px "Permanent Marker"', '400 40px "Caveat Brush"', '500 40px "DM Mono"'];
const COLOR = { crema: PAL.crema, senal: PAL.senal, noche: PAL.noche };

/* ---------- capas ---------- */
const layers = new Map<string, HTMLCanvasElement>();
function layer(name: string, W: number, H: number) {
  let c = layers.get(name);
  if (!c) { c = document.createElement("canvas"); layers.set(name, c); }
  if (c.width !== W) c.width = W;
  if (c.height !== H) c.height = H;
  return c;
}

/* ---------- fondos ---------- */
function drawSource(g: CanvasRenderingContext2D, W: number, H: number, t: number, src: VPSource, p: VideoProject, c: Ctx, clip?: VPClip) {
  if (src.kind === "color") { g.fillStyle = src.color; g.fillRect(0, 0, W, H); return; }
  if (src.kind === "gen" && isLoop(src.id)) { drawLoop(g, W, H, t, src.id, { p, clip, tint: src.tint === "crema" ? PAL.crema : PAL.senal, opt: src.opt, image: c.image }); return; }
  if (src.kind === "gen") { drawBg(g, W, H, t, src, { seed: p.seed, feat: c.feat, media: c.media }); return; }
  g.fillStyle = PAL.noche; g.fillRect(0, 0, W, H);
  const f = c.media.frame(src.id, t);
  if (!f) return;
  const s = src.fit === "cover" ? Math.max(W / f.w, H / f.h) : Math.min(W / f.w, H / f.h);
  g.drawImage(f.img, (W - f.w * s) / 2, (H - f.h * s) / 2, f.w * s, f.h * s);
}

function drawClip(g: CanvasRenderingContext2D, W: number, H: number, t: number, clip: VPClip, p: VideoProject, c: Ctx) {
  const L = layer("clip", W, H), lg = L.getContext("2d")!;
  lg.save(); lg.clearRect(0, 0, W, H);
  drawSource(lg, W, H, t, clip.src, p, c, clip);
  lg.restore();
  const k = clamp((t - clip.start) / Math.max(0.01, clip.end - clip.start));
  let s = 1, dx = 0, dy = 0;
  if (clip.move === "acercar") s = 1 + 0.12 * k;
  else if (clip.move === "alejar") s = 1.12 - 0.12 * k;
  else if (clip.move === "deriva") { s = 1.1; dx = (k - 0.5) * W * 0.06; dy = Math.sin(k * Math.PI) * H * 0.015; }
  else if (clip.move === "latido") s = 1.02 + 0.035 * pulse(p, t);
  g.save();
  g.translate(W / 2 + dx, H / 2 + dy); g.scale(s, s); g.translate(-W / 2, -H / 2);
  g.drawImage(L, 0, 0);
  g.restore();
  if (clip.dim > 0) { g.globalAlpha = clamp(clip.dim); g.fillStyle = PAL.noche; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
}

const XFADE = 0.35;
function drawClips(g: CanvasRenderingContext2D, W: number, H: number, t: number, p: VideoProject, c: Ctx) {
  g.fillStyle = PAL.noche; g.fillRect(0, 0, W, H);
  const on = p.clips.filter(k => k.start <= t && t < k.end).sort((a, b) => a.start - b.start);
  if (!on.length) return;
  const cur = on[on.length - 1];
  const prev = on.length > 1 ? on[on.length - 2] : p.clips.find(k => k !== cur && Math.abs(k.end - cur.start) < 0.02);
  const age = t - cur.start;
  if (prev && age < XFADE) {
    drawClip(g, W, H, t, prev, p, c);
    g.globalAlpha = age / XFADE;
    const L = layer("xfade", W, H), lg = L.getContext("2d")!;
    lg.clearRect(0, 0, W, H); drawClip(lg, W, H, t, cur, p, c);
    g.drawImage(L, 0, 0); g.globalAlpha = 1;
  } else drawClip(g, W, H, t, cur, p, c);
}

/* ---------- iconos ---------- */
function iconImage(ic: VPIcon, t: number, c: Ctx): { img: CanvasImageSource; w: number; h: number } | null {
  if (ic.src.kind === "media") return c.media.frame(ic.src.id, t);
  const url = builtinUrl(ic.src.id);
  const im = url ? c.image(url) : null;
  return im && im.naturalWidth ? { img: im, w: im.naturalWidth, h: im.naturalHeight } : null;
}

function drawIcon(g: CanvasRenderingContext2D, W: number, H: number, t: number, ic: VPIcon, p: VideoProject, c: Ctx) {
  const f = iconImage(ic, t, c);
  if (!f) return;
  const dt = t - ic.start, left = ic.end - t;
  const h = ic.size * H, w = (f.w / f.h) * h;
  const pin = clamp(dt / 0.25);
  let k = (1 + 0.25 * Math.sin(pin * Math.PI)) * pin;          // aparece con rebote
  let rot = ic.rot, alpha = 1;
  if (ic.anim === "late") k *= 1 + 0.07 * pulse(p, t);
  if (ic.anim === "gira") rot += dt * 40;
  if (ic.anim !== "rompe" && left < 0.2) { k *= left / 0.2; }
  if (k <= 0.01) return;
  const cx = ic.x * W, cy = ic.y * H;
  // romper: las dos mitades salen despedidas en el último medio segundo
  const breakT = 0.6;
  if (ic.anim === "rompe" && left < breakT) {
    const e = easeOut(1 - left / breakT);
    alpha = 1 - 0.8 * e;
    for (const side of [-1, 1]) {
      g.save(); g.globalAlpha = alpha;
      g.translate(cx + side * e * w * 0.9, cy + e * h * 0.4); g.rotate(((rot + side * 28 * e) * Math.PI) / 180);
      const sx = side < 0 ? 0 : f.w / 2;
      g.drawImage(f.img, sx, 0, f.w / 2, f.h, side < 0 ? -w / 2 : 0, -h / 2, w / 2, h);
      g.restore();
    }
    return;
  }
  if (ic.anim === "rompe") k *= 1 + 0.05 * pulse(p, t);
  g.save(); g.globalAlpha = alpha;
  g.translate(cx, cy); g.rotate((rot * Math.PI) / 180); g.scale(k, k);
  g.drawImage(f.img, -w / 2, -h / 2, w, h);
  g.restore();
}

/* ---------- letra ---------- */
/* Repartir el texto en renglones: uno si cabe; si no, dos o tres
   equilibrados; y si aun así no cabe, más pequeño. */
interface Laid { px: number; lineH: number; lines: { words: { text: string; w: number; gi: number }[]; width: number }[]; width: number; height: number; space: number }
function layout(g: CanvasRenderingContext2D, tx: VPText, W: number, H: number, sizeK = 1): Laid {
  const F = FONTS[tx.font];
  let px = tx.size * H * F.scale * sizeK;
  const words = tx.text.split(/\s+/).filter(Boolean);
  const maxW = W * 0.88;
  const build = () => {
    g.font = F.css(px);
    const ws = words.map(w => g.measureText(w).width), space = g.measureText(" ").width + px * 0.05;   // un poco más de aire: las letras a mano se salen de su caja
    const width = (a: number, b: number) => ws.slice(a, b).reduce((x, y) => x + y, 0) + space * Math.max(0, b - a - 1);
    let cuts: number[] = [];
    if (width(0, words.length) > maxW && words.length > 1) {
      // dos renglones: el corte que deja el más largo más corto
      let best = 1, bw = Infinity;
      for (let c = 1; c < words.length; c++) { const m = Math.max(width(0, c), width(c, words.length)); if (m < bw) { bw = m; best = c; } }
      cuts = [best];
      if (bw > maxW && words.length > 2) {
        let b3: number[] = [], m3 = Infinity;
        for (let a = 1; a < words.length - 1; a++) for (let b = a + 1; b < words.length; b++) {
          const m = Math.max(width(0, a), width(a, b), width(b, words.length)); if (m < m3) { m3 = m; b3 = [a, b]; }
        }
        cuts = b3;
      }
    }
    const bounds = [0, ...cuts, words.length];
    const lines = bounds.slice(0, -1).map((a, i) => ({ words: words.slice(a, bounds[i + 1]).map((text, k) => ({ text, w: ws[a + k], gi: a + k })), width: width(a, bounds[i + 1]) }));
    return { lines, space, width: Math.max(...lines.map(l => l.width), 1) };
  };
  let r = build();
  if (r.width > maxW) { px *= maxW / r.width; r = build(); }
  const lineH = px * (tx.font === "maquina" ? 1.15 : 1.02);
  if (lineH * r.lines.length > H * 0.8) { px *= (H * 0.8) / (lineH * r.lines.length); r = build(); }
  const lh = px * (tx.font === "maquina" ? 1.15 : 1.02);
  return { px, lineH: lh, lines: r.lines, width: r.width, height: lh * r.lines.length, space: r.space };
}

/* Cuándo se canta cada palabra: lo guardado si cuadra con el texto; si no, repartido. */
function wordStarts(tx: VPText, n: number): number[] {
  if (tx.wt && tx.wt.length === n) return tx.wt;
  const span = Math.min(tx.end - tx.start, Math.max(0.6, n * 0.32)) * 0.85;
  return Array.from({ length: n }, (_, i) => tx.start + (span * i) / Math.max(1, n));
}

/* Colocación sin solapes: cada texto se mira contra los que ya estaban en
   pantalla durante su tiempo; si choca, se aparta (arriba o abajo, o a un
   lado) y, si no hay sitio, se encoge. Se calcula una vez por proyecto y
   tamaño, así que un texto no salta de sitio mientras está en pantalla. */
interface Place { x: number; y: number; k: number }
let placeCache: { key: unknown; W: number; H: number; epoch: number; map: Map<string, Place> } | null = null;
let fontEpoch = 0;
if (typeof document !== "undefined" && document.fonts) document.fonts.addEventListener("loadingdone", () => { fontEpoch++; });
function placements(g: CanvasRenderingContext2D, p: VideoProject, W: number, H: number) {
  if (placeCache && placeCache.key === p.texts && placeCache.W === W && placeCache.H === H && placeCache.epoch === fontEpoch) return placeCache.map;
  const map = new Map<string, Place>();
  const placed: { s: number; e: number; x0: number; x1: number; y0: number; y1: number }[] = [];
  const mx = W * 0.04, my = H * 0.04, gap = H * 0.015;
  const box = (tx: VPText, k: number, cx: number, cy: number) => {
    const L = layout(g, tx, W, H, k);
    const rot = Math.abs((tx.rot * Math.PI) / 180);
    const w = L.width * Math.cos(rot) + L.height * Math.sin(rot) + L.px * 0.2, h = L.height * Math.cos(rot) + L.width * Math.sin(rot) * 0.6;
    const x = w + mx * 2 >= W ? W / 2 : Math.min(W - mx - w / 2, Math.max(mx + w / 2, cx));
    const y = h + my * 2 >= H ? H / 2 : Math.min(H - my - h / 2, Math.max(my + h / 2, cy));
    return { x, y, x0: x - w / 2, x1: x + w / 2, y0: y - h / 2, y1: y + h / 2 };
  };
  const hits = (b: { x0: number; x1: number; y0: number; y1: number }, s: number, e: number) => {
    let o = 0;
    for (const q of placed) {
      if (q.s >= e - 0.05 || s >= q.e - 0.05) continue;   // no coinciden en el tiempo
      const ox = Math.min(b.x1, q.x1) - Math.max(b.x0, q.x0) + gap, oy = Math.min(b.y1, q.y1) - Math.max(b.y0, q.y0) + gap;
      if (ox > 0 && oy > 0) o += ox * oy;
    }
    return o;
  };
  for (const tx of [...p.texts].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))) {
    let best: { b: ReturnType<typeof box>; k: number; o: number } | null = null;
    search: for (const k of [1, 0.85, 0.72, 0.6]) {
      const dys = [0, 0.1, -0.1, 0.2, -0.2, 0.3, -0.3, 0.42, -0.42, 0.55, -0.55];
      const dxs = [0, -0.22, 0.22];
      for (const dx of dxs) for (const dy of dys) {
        const b = box(tx, k, (tx.x + dx) * W, (tx.y + dy) * H);
        const o = hits(b, tx.start, tx.end);
        if (!best || o < best.o) best = { b, k, o };
        if (o === 0) break search;
      }
    }
    const b = best!.b;
    map.set(tx.id, { x: b.x / W, y: b.y / H, k: best!.k });
    placed.push({ s: tx.start, e: tx.end, x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 });
  }
  placeCache = { key: p.texts, W, H, epoch: fontEpoch, map };
  return map;
}

/* Dónde se ve un texto (centro y tamaño, 0..1): para tocarlo en la vista previa. */
export function placeOf(g: CanvasRenderingContext2D, p: VideoProject, W: number, H: number, id: string) {
  const tx = p.texts.find(x => x.id === id);
  const pl = placements(g, p, W, H).get(id);
  if (!tx || !pl) return { x: tx?.x ?? 0.5, y: tx?.y ?? 0.5, w: 0.1, h: 0.1 };
  const L = layout(g, tx, W, H, pl.k);
  return { x: pl.x, y: pl.y, w: L.width / W, h: L.height / H };
}

/* Contorno limpio (la letra tiene contornos internos que se ven si se traza sin más). */
const outlineCache = new Map<string, HTMLCanvasElement>();
function outlined(text: string, font: string, px: number, color: string) {
  const key = `${text}|${font}|${Math.round(px)}|${color}`;
  let cv = outlineCache.get(key);
  if (cv) return cv;
  cv = document.createElement("canvas");
  const c = cv.getContext("2d")!;
  c.font = font;
  const lw = Math.max(2, px * 0.045), w = Math.ceil(c.measureText(text).width + lw * 4), h = Math.ceil(px * 1.5 + lw * 4);
  cv.width = w; cv.height = h;
  c.font = font; c.textAlign = "center"; c.textBaseline = "middle"; c.lineJoin = "round";
  c.strokeStyle = color; c.lineWidth = lw * 2; c.strokeText(text, w / 2, h / 2);
  c.globalCompositeOperation = "destination-out"; c.fillText(text, w / 2, h / 2);
  if (outlineCache.size > 400) outlineCache.delete(outlineCache.keys().next().value!);
  outlineCache.set(key, cv);
  return cv;
}

function drawText(g: CanvasRenderingContext2D, W: number, H: number, t: number, tx: VPText, p: VideoProject) {
  const dt = t - tx.start, left = tx.end - t;
  if (dt < 0 || left <= 0) return;
  const F = FONTS[tx.font];
  const place = placements(g, p, W, H).get(tx.id) ?? { x: tx.x, y: tx.y, k: 1 };
  const L = layout(g, tx, W, H, place.k);
  const px = L.px;
  g.font = F.css(px);
  let scale = 1, alpha = 1, dx = 0, dy = 0, blur = 0, shake = 0, chars = Infinity;
  const pin = clamp(dt / 0.18);
  switch (tx.in) {
    case "golpe": scale = 1 + 0.35 * (1 - easeOut(pin)) ** 2; alpha = pin; break;
    case "caida": scale = 1.8 - 0.8 * clamp(dt / 0.12); shake = Math.exp(-dt * 7); break;
    case "desliza": dx = -W * 0.05 * (1 - easeOut(pin)); alpha = pin; break;
    case "desenfoque": blur = (1 - easeOut(pin)) * H * 0.02; alpha = pin; break;
    case "maquina": { const dur = Math.min(1.2, (tx.end - tx.start) * 0.4); chars = Math.max(1, Math.ceil(tx.text.length * clamp(dt / dur))); break; }
  }
  const pout = clamp(1 - left / 0.25);
  if (pout > 0) switch (tx.out) {
    case "fundido": alpha *= 1 - pout; break;
    case "sube": alpha *= 1 - pout; dy -= H * 0.05 * pout; break;
    case "rompe": alpha *= 1 - pout; scale *= 1 + 0.4 * pout; blur += pout * H * 0.01; break;
  }
  if (tx.pulse) scale *= 1 + 0.035 * pulse(p, t);
  if (alpha <= 0.01) return;
  const cx = place.x * W + dx + (shake ? (noise(Math.floor(t * 60), 1) - 0.5) * H * 0.02 * shake : 0);
  const cy = place.y * H + dy;
  const nWords = L.lines.reduce((a, l) => a + l.words.length, 0);
  const kar = tx.karaoke && tx.karaoke !== "no" ? tx.karaoke : null;
  const ts = kar ? wordStarts(tx, nWords) : [];
  const wEnd = (i: number) => Math.min(ts[i + 1] ?? tx.end, ts[i] + 1.2);
  // palabra que suena ahora (para «salta» y «subraya»)
  let cur = -1;
  if (kar) for (let i = 0; i < nWords; i++) if (t >= ts[i]) cur = i;

  g.save();
  g.globalAlpha = alpha;
  g.translate(cx, cy); g.rotate((tx.rot * Math.PI) / 180); g.scale(scale, scale);
  g.textAlign = "center"; g.textBaseline = "middle";
  if (blur > 0.5) g.filter = `blur(${blur}px)`;
  const onBand = tx.band !== "no";
  const ink = onBand ? (tx.band === "crema" && tx.color === "senal" ? PAL.senal : PAL.noche) : COLOR[tx.color];
  if (onBand) {
    g.fillStyle = tx.band === "senal" ? PAL.senal : PAL.crema;
    L.lines.forEach((ln, li) => {
      const y = (li - (L.lines.length - 1) / 2) * L.lineH;
      g.fillRect(-ln.width / 2 - px * 0.3, y - px * 0.6, ln.width + px * 0.6, Math.min(L.lineH, px * 1.2) + (li < L.lines.length - 1 ? 1 : 0));
    });
  }
  const shadow = () => { if (!onBand && tx.color === "crema") { g.shadowColor = "rgba(15,11,8,.85)"; g.shadowBlur = px * 0.18; g.shadowOffsetY = px * 0.04; } };
  const noShadow = () => { g.shadowColor = "transparent"; g.shadowBlur = 0; g.shadowOffsetY = 0; };
  const paint = (text: string, x: number, y: number, color: string) => {
    if (F.outline) { const o = outlined(text, F.css(px), px, color); g.drawImage(o, x - o.width / 2, y - o.height / 2); }
    else { g.fillStyle = color; g.fillText(text, x, y); }
  };
  let shown = 0;
  let ulFrom: { x: number; y: number; w: number } | null = null, ulTo: { x: number; y: number; w: number } | null = null;
  L.lines.forEach((ln, li) => {
    const y = (li - (L.lines.length - 1) / 2) * L.lineH;
    let x = -ln.width / 2;
    for (const wd of ln.words) {
      const wx = x + wd.w / 2;
      x += wd.w + L.space;
      // la «máquina» escribe letra a letra
      let text = wd.text;
      if (chars !== Infinity) { const left = chars - shown; shown += wd.text.length + 1; if (left <= 0) continue; text = wd.text.slice(0, left); }
      const tx0 = wx - wd.w / 2;
      const i = wd.gi;
      if (!kar) { shadow(); paint(text, text === wd.text ? wx : tx0 + g.measureText(text).width / 2, y, ink); continue; }
      const s0 = ts[i], s1 = wEnd(i);
      const prog = clamp((t - s0) / Math.max(0.05, s1 - s0));
      g.save();
      if (kar === "relleno") {
        // la palabra está apagada y se va llenando mientras se canta
        g.globalAlpha = alpha * 0.32; paint(text, wx, y, ink);
        if (prog > 0) {
          g.globalAlpha = alpha; shadow();
          g.beginPath(); g.rect(tx0 - px * 0.1, y - px, (wd.w + px * 0.2) * prog, px * 2); g.clip();
          paint(text, wx, y, ink);
        }
      } else if (kar === "borra") {
        // ya cantada: sube, se desenfoca y se va
        const gone = clamp((t - s1) / 0.3);
        if (gone < 1) {
          g.globalAlpha = alpha * (1 - gone); shadow();
          g.translate(wx, y - px * 0.35 * easeOut(gone)); g.scale(1 - 0.15 * gone, 1 - 0.15 * gone);
          if (gone > 0) g.filter = `blur(${gone * px * 0.06}px)`;
          paint(text, 0, 0, ink);
        }
      } else if (kar === "aparece") {
        if (t >= s0) {
          const k = clamp((t - s0) / 0.15);
          g.globalAlpha = alpha * k; shadow();
          g.translate(wx, y + px * 0.15 * (1 - k)); const sc = 0.6 + 0.4 * easeOut(k) + 0.12 * Math.sin(k * Math.PI);
          g.scale(sc, sc); paint(text, 0, 0, ink);
        }
      } else if (kar === "salta") {
        const on = i === cur && t < s1 + 0.15;
        const k = on ? Math.sin(clamp((t - s0) / 0.22) * Math.PI * 0.5) : 0;
        g.globalAlpha = alpha * (t < s0 ? 0.55 : on ? 1 : 0.8); shadow();
        g.translate(wx, y - px * 0.18 * k); g.scale(1 + 0.12 * k, 1 + 0.12 * k);
        paint(text, 0, 0, on && !onBand && tx.color === "crema" ? PAL.crema : ink);
      } else if (kar === "subraya") {
        g.globalAlpha = alpha * (t < s0 ? 0.6 : 1); shadow(); paint(text, wx, y, ink);
        if (i === cur - 1) ulFrom = { x: tx0, y, w: wd.w };
        if (i === cur) ulTo = { x: tx0, y, w: wd.w };
      }
      g.restore();
    }
  });
  if (kar === "subraya" && ulTo && cur >= 0 && t < wEnd(cur) + 0.2) {
    const to = ulTo as { x: number; y: number; w: number }, from = (ulFrom as { x: number; y: number; w: number } | null) ?? to;
    const k = easeOut(clamp((t - ts[cur]) / 0.14));
    const bx = from.x + (to.x - from.x) * k, bw = from.w + (to.w - from.w) * k, by = (from.y + (to.y - from.y) * k) + px * 0.55;
    noShadow(); g.fillStyle = onBand ? PAL.noche : PAL.senal; g.fillRect(bx, by, bw, Math.max(3, px * 0.08));
  }
  g.restore();
}

/* ---------- momentos ---------- */
function markAlpha(t: number, m: { t: number; dur: number }) {
  const d = t - m.t;
  if (d < 0 || d > m.dur) return 0;
  const edge = Math.min(0.08, m.dur / 4);
  return Math.min(clamp(d / edge), clamp((m.dur - d) / edge));
}

export function renderProject(g: CanvasRenderingContext2D, W: number, H: number, t: number, p: VideoProject, c: Ctx) {
  g.save();
  g.globalAlpha = 1; g.filter = "none";
  // temblor: mueve todo el cuadro
  const shake = p.marks.filter(m => m.kind === "temblor").reduce((a, m) => Math.max(a, markAlpha(t, m)), 0);
  if (shake > 0) g.translate((noise(Math.floor(t * 50), 5) - 0.5) * H * 0.03 * shake, (noise(Math.floor(t * 50), 9) - 0.5) * H * 0.03 * shake);
  drawClips(g, W, H, t, p, c);
  for (const m of p.marks) {
    if (m.kind !== "negro") continue;
    const a = markAlpha(t, m);
    if (a > 0) { g.globalAlpha = 0.88 * a; g.fillStyle = PAL.noche; g.fillRect(-W, -H, W * 3, H * 3); g.globalAlpha = 1; }
  }
  for (const ic of p.icons) if (ic.start <= t && t < ic.end) drawIcon(g, W, H, t, ic, p, c);
  for (const tx of p.texts) if (tx.start <= t && t < tx.end) drawText(g, W, H, t, tx, p);
  for (const m of p.marks) {
    if (m.kind !== "flash") continue;
    const d = t - m.t;
    if (d >= 0 && d < m.dur) { g.globalAlpha = 0.85 * (1 - d / m.dur) ** 2; g.fillStyle = PAL.crema; g.fillRect(-W, -H, W * 3, H * 3); g.globalAlpha = 1; }
  }
  g.restore();
  g.save(); drawOverlay(g, W, H, t, p.overlay); g.restore();
}

export const beats = (p: VideoProject) => {
  const b = beatLen(p), out: number[] = [];
  for (let x = p.offsetSec; x < p.durationSec; x += b) out.push(x);
  return out;
};
