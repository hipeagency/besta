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

export const FONTS: Record<VPText["font"], { css: (px: number) => string; label: string; scale: number }> = {
  mano: { css: px => `400 ${px}px "Shadows Into Light", cursive`, label: "a mano", scale: 1.15 },
  gruesa: { css: px => `800 ${px}px Jost, system-ui, sans-serif`, label: "gruesa", scale: 1 },
  fina: { css: px => `400 ${px}px Jost, system-ui, sans-serif`, label: "fina", scale: 1 },
  maquina: { css: px => `500 ${px}px "DM Mono", ui-monospace, monospace`, label: "máquina", scale: 0.9 },
};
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
function drawText(g: CanvasRenderingContext2D, W: number, H: number, t: number, tx: VPText, p: VideoProject) {
  const dt = t - tx.start, left = tx.end - t;
  if (dt < 0 || left <= 0) return;
  const F = FONTS[tx.font];
  let px = tx.size * H * F.scale;
  g.font = F.css(px);
  // que nunca se salga: encoger hasta el 92 % del ancho
  const full = g.measureText(tx.text).width;
  if (full > W * 0.92) { px *= (W * 0.92) / full; g.font = F.css(px); }
  let text = tx.text, scale = 1, alpha = 1, dx = 0, dy = 0, blur = 0, shake = 0;
  const pin = clamp(dt / 0.18);
  switch (tx.in) {
    case "golpe": scale = 1 + 0.35 * (1 - easeOut(pin)) ** 2; alpha = pin; break;
    case "caida": scale = 1.8 - 0.8 * clamp(dt / 0.12); shake = Math.exp(-dt * 7); break;
    case "desliza": dx = -W * 0.05 * (1 - easeOut(pin)); alpha = pin; break;
    case "desenfoque": blur = (1 - easeOut(pin)) * H * 0.02; alpha = pin; break;
    case "maquina": { const dur = Math.min(1.2, (tx.end - tx.start) * 0.4); text = tx.text.slice(0, Math.max(1, Math.ceil(tx.text.length * clamp(dt / dur)))); break; }
  }
  const pout = clamp(1 - left / 0.25);
  if (pout > 0) switch (tx.out) {
    case "fundido": alpha *= 1 - pout; break;
    case "sube": alpha *= 1 - pout; dy -= H * 0.05 * pout; break;
    case "rompe": alpha *= 1 - pout; scale *= 1 + 0.4 * pout; blur += pout * H * 0.01; break;
  }
  if (tx.pulse) scale *= 1 + 0.035 * pulse(p, t);
  if (alpha <= 0.01) return;
  // que quepa entero: el centro se aparta del borde lo que haga falta
  const half = (g.measureText(tx.text).width / 2) * Math.abs(Math.cos((tx.rot * Math.PI) / 180)) + px * 0.1;
  const mx = W * 0.04, my = H * 0.04;
  const bx = half * 2 + mx * 2 >= W ? W / 2 : Math.min(W - mx - half, Math.max(mx + half, tx.x * W));
  const by = Math.min(H - my - px * 0.55, Math.max(my + px * 0.55, tx.y * H));
  const cx = bx + dx + (shake ? (noise(Math.floor(t * 60), 1) - 0.5) * H * 0.02 * shake : 0);
  const cy = by + dy;
  g.save();
  g.globalAlpha = alpha;
  g.translate(cx, cy); g.rotate((tx.rot * Math.PI) / 180); g.scale(scale, scale);
  g.textAlign = "center"; g.textBaseline = "middle";
  if (blur > 0.5) g.filter = `blur(${blur}px)`;
  const tw = g.measureText(text).width;
  if (tx.band !== "no") {
    const bw = g.measureText(tx.text).width;
    g.fillStyle = tx.band === "senal" ? PAL.senal : PAL.crema;
    g.fillRect(-bw / 2 - px * 0.3, -px * 0.62, bw + px * 0.6, px * 1.24);
    // sobre la franja, el texto en oscuro salvo que se pida naranja sobre crema
    g.fillStyle = tx.band === "crema" && tx.color === "senal" ? PAL.senal : PAL.noche;
  } else {
    // sombra suave para que el crema se lea sobre cualquier fondo (el naranja y el oscuro van sobre fondos claros, sin sombra)
    if (tx.color === "crema") { g.shadowColor = "rgba(15,11,8,.85)"; g.shadowBlur = px * 0.18; g.shadowOffsetY = px * 0.04; }
    g.fillStyle = COLOR[tx.color];
  }
  // con la «máquina», que el texto crezca desde la izquierda del renglón final
  g.fillText(text, tx.in === "maquina" ? -(g.measureText(tx.text).width - tw) / 2 : 0, 0);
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
