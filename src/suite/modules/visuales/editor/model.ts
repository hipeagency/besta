/* Editor de vídeo: el proyecto de cada canción, sus valores por defecto,
   el tempo y el generador de «letra dinámica» (palabras que cambian de
   sitio, tamaño, tipografía y entrada). Sin React ni canvas. */
import type { LyricSync, Song, VPClip, VPFont, VPIcon, VPLyricStyle, VPMark, VPText, VideoProject } from "@/data/types";
import { hash, rng } from "../lyric/engine/style";
import { lineEnd, lyricSections, wordTimes } from "../lyric/sync";

export const uid = () => crypto.randomUUID();
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/* Dibujos de la banda que vienen de serie (public/img/editor). */
export const BUILTIN_ICONS: { id: string; name: string; url: string; group: string }[] = [
  { id: "corazon-roto", name: "corazón roto", url: "/img/editor/corazon-roto.png", group: "No me sale olvidarte" },
  { id: "estrella-1", name: "estrella", url: "/img/editor/estrella-1.png", group: "No me sale olvidarte" },
  { id: "estrella-2", name: "estrella pequeña", url: "/img/editor/estrella-2.png", group: "No me sale olvidarte" },
  { id: "estrella-3", name: "estrella larga", url: "/img/editor/estrella-3.png", group: "No me sale olvidarte" },
  { id: "reloj-arena", name: "reloj de arena", url: "/img/editor/reloj-arena.png", group: "No me sale olvidarte" },
  { id: "avion-papel", name: "avión de papel", url: "/img/editor/avion-papel.png", group: "No me sale olvidarte" },
  { id: "nmso-no-me-sale", name: "«NO ME SALE» a mano", url: "/img/editor/nmso-no-me-sale.png", group: "No me sale olvidarte" },
  { id: "nmso-olvidarte", name: "«OLVIDARTE» a mano", url: "/img/editor/nmso-olvidarte.png", group: "No me sale olvidarte" },
  { id: "nmso-no-me-sale-crema", name: "«NO ME SALE» a mano, crema", url: "/img/editor/nmso-no-me-sale-crema.png", group: "No me sale olvidarte" },
  { id: "nmso-olvidarte-crema", name: "«OLVIDARTE» a mano, crema", url: "/img/editor/nmso-olvidarte-crema.png", group: "No me sale olvidarte" },
  { id: "ibiza-estrella", name: "la estrella con maleta", url: "/img/editor/ibiza-estrella.png", group: "Ibiza" },
  { id: "mariposa", name: "mariposa", url: "/img/editor/mariposa.png", group: "Mariposas" },
  { id: "llamada", name: "llamada entrante", url: "/img/editor/llamada.png", group: "Perdido" },
  { id: "en-directo", name: "EN DIRECTO", url: "/img/editor/en-directo.png", group: "Que le den por culo" },
  { id: "hola-me-llamo", name: "hola, me llamo", url: "/img/editor/hola-me-llamo.png", group: "Que nos vuelva a presentar" },
  { id: "ventana-luz", name: "ventana encendida", url: "/img/editor/ventana-luz.png", group: "Apaga el llum" },
  { id: "qbm-madrid", name: "corazones en Madrid", url: "/img/editor/qbm-madrid.png", group: "Que Bonito Madrid" },
];
export const builtinUrl = (id: string) => BUILTIN_ICONS.find(i => i.id === id)?.url;

/* ---------- tempo ---------- */
export const beatLen = (p: Pick<VideoProject, "bpm">) => 60 / Math.max(30, p.bpm || 120);
/* 1 justo en cada pulso, cae a 0 en ~0.2 s: para que las cosas «latan». */
export function pulse(p: Pick<VideoProject, "bpm" | "offsetSec">, t: number) {
  const b = beatLen(p), x = (((t - p.offsetSec) % b) + b) % b;
  return Math.exp(-x / 0.09);
}
/* Ajustar un tiempo a la rejilla (div = partes por pulso). */
export function snap(p: Pick<VideoProject, "bpm" | "offsetSec">, t: number, div = 1) {
  const s = beatLen(p) / div;
  return r3(p.offsetSec + Math.round((t - p.offsetSec) / s) * s);
}

export function parseClock(s?: string) {
  const m = s?.match(/^(\d+):(\d{1,2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

/* ---------- proyecto nuevo ---------- */
export function newProject(song: Song, trackDuration = 0): VideoProject {
  const durationSec = trackDuration || song.lyricSync?.durationSec || parseClock(song.duration) || 210;
  const p: VideoProject = {
    durationSec, bpm: song.bpm || 120, offsetSec: 0,
    width: 1920, height: 1080, fps: 30,
    clips: [], texts: [], icons: [], marks: [],
    overlay: { scan: false, grain: true, vignette: true },
    seed: 1, updatedAt: new Date().toISOString(),
  };
  p.clips = [{ id: uid(), start: 0, end: durationSec, src: { kind: "gen", id: "respira", tint: "senal" }, move: "fijo", dim: 0 }];
  return p;
}

/* Un proyecto guardado con versiones anteriores del editor: rellenar lo que falte. */
export function normalize(p: VideoProject): VideoProject {
  return {
    ...p,
    clips: p.clips ?? [], texts: p.texts ?? [], icons: p.icons ?? [], marks: p.marks ?? [],
    overlay: p.overlay ?? { scan: false, grain: true, vignette: true },
    offsetSec: p.offsetSec ?? 0, seed: p.seed ?? 1,
  };
}

/* ---------- letra dinámica ---------- */
export interface SrcLine { section: string; words: string[]; times: number[]; end: number }

/* Las líneas con sus tiempos: de la letra sincronizada si la hay; si no,
   repartidas por compases según el tempo, para ir diseñando antes de
   tener la pista (luego se reajusta al sincronizar). */
export function sourceLines(song: Song, p: VideoProject): { lines: SrcLine[]; synced: boolean } {
  const sync: LyricSync | undefined = song.lyricSync;
  if (sync?.lines.some(l => l.t != null)) {
    const out: SrcLine[] = [];
    sync.lines.forEach((l, i) => {
      if (l.t == null) return;
      const end = lineEnd(sync.lines, i, sync.durationSec) ?? l.t + 4;
      out.push({ section: l.section ?? "", words: l.words.map(w => w.text), times: wordTimes(l, end), end });
    });
    return { lines: out, synced: true };
  }
  return { lines: barLines(song, p), synced: false };
}

/* La letra repartida por compases (igual que el montador de proyectos):
   dos de entrada, dos por línea, uno entre secciones y dos por cada
   sección instrumental. */
export function barLines(song: Song, p: Pick<VideoProject, "bpm" | "offsetSec">): SrcLine[] {
  const b = beatLen(p), bar = b * 4;
  let t = p.offsetSec + bar * 2;          // dos compases de entrada
  const out: SrcLine[] = [];
  for (const sec of lyricSections(song)) {
    const ls = sec.lines.map(l => l.text);
    if (!ls.length) { t += bar * 2; continue; }
    for (const text of ls) {
      const words = text.split(/\s+/);
      const span = bar * 2;
      const step = Math.min(b, (span * 0.75) / words.length);
      out.push({ section: sec.name, words, times: words.map((_, i) => t + i * step), end: t + span });
      t += span;
    }
    t += bar;                            // respiro entre secciones
  }
  return out;
}

const SHORT = /^(y|e|o|u|a|de|del|la|el|lo|los|las|en|con|por|que|se|me|te|tu|mi|un|una|ni|si|no|ya|al|pa|na)$/i;
const isChorus = (s: string) => /estrib|coro|chorus/i.test(s);

/* Trocear una línea en golpes de 1-3 palabras: las cortas van con la siguiente. */
function chunks(words: string[], times: number[]) {
  const out: { text: string; t: number; wt: number[] }[] = [];
  let buf: string[] = [], wt: number[] = [], t0 = 0;
  words.forEach((w, i) => {
    if (!buf.length) t0 = times[i];
    buf.push(w); wt.push(times[i]);
    const clean = w.replace(/[.,;:!?¿¡"«»]/g, "");
    if (!SHORT.test(clean) || buf.length >= 3 || i === words.length - 1) { out.push({ text: buf.join(" ").replace(/[,;.]$/, ""), t: t0, wt }); buf = []; wt = []; }
  });
  return out;
}

const INS = ["golpe", "desliza", "golpe", "desenfoque", "caida", "golpe", "maquina"] as const;

/* Genera la pista de letra: cada golpe en su sitio, con su tamaño y entrada.
   Determinista por semilla. Todo queda editable después.
   Estilo «dinámica»: golpes de 1-3 palabras repartidos por la pantalla.
   Estilos karaoke: la línea entera y, palabra a palabra, el efecto elegido. */
const MIX_FONTS: VPFont[] = ["mano", "gruesa", "rotulador"];
export function generateTexts(song: Song, p: VideoProject, seed = p.seed): VPText[] {
  const { lines } = sourceLines(song, p);
  const style: VPLyricStyle = p.lyricStyle ?? "dinamica";
  const fixed = p.lyricFont && p.lyricFont !== "mezcla" ? p.lyricFont : null;
  const out: VPText[] = [];
  if (style !== "dinamica") {
    lines.forEach((ln, li) => {
      const r = rng(hash(seed, li, 53));
      const chorus = isChorus(ln.section);
      const next = lines[li + 1]?.times[0] ?? ln.end;
      const end = Math.min(ln.end, next);
      const font = fixed ?? (chorus ? (r() < 0.6 ? "rotulador" : "gruesa") : r() < 0.7 ? "mano" : "gruesa");
      out.push({
        id: uid(), start: r3(Math.max(0, ln.times[0] - 0.25)), end: r3(Math.max(ln.times[0] + 0.8, end)),
        text: chorus ? ln.words.join(" ").toLocaleUpperCase("es") : ln.words.join(" "),
        font, size: r3(chorus ? 0.2 : 0.15), x: 0.5, y: r3(chorus ? 0.5 : li % 2 ? 0.4 : 0.6), rot: chorus ? Math.round((r() - 0.5) * 6) : 0,
        color: "crema", band: chorus && li % 3 === 0 ? "senal" : "no",
        in: chorus ? "golpe" : "desliza", out: style === "borra" ? "corte" : "fundido", pulse: chorus,
        wt: ln.times.map(r3), karaoke: style,
      });
    });
    return out;
  }
  lines.forEach((ln, li) => {
    const r = rng(hash(seed, li, 31));
    const chorus = isChorus(ln.section);
    const cs = chunks(ln.words, ln.times);
    const n = cs.length;
    // el golpe más largo de la línea es el protagonista
    let hero = 0;
    cs.forEach((c, i) => { if (c.text.length >= cs[hero].text.length) hero = i; });
    const side = r() < 0.5 ? -1 : 1;
    cs.forEach((c, i) => {
      const isHero = i === hero;
      const yBand = n === 1 ? 0.5 : 0.2 + (0.6 * i) / Math.max(1, n - 1);
      const x = 0.5 + side * (i % 2 ? -1 : 1) * (0.08 + r() * 0.14) * (isHero ? 0.4 : 1);
      const big = chorus ? (isHero ? 0.3 : 0.2) : isHero ? 0.24 : 0.14 + r() * 0.04;
      const caps = chorus || (isHero && r() < 0.6);
      const mixed: VPFont = chorus ? (r() < 0.5 ? "mano" : r() < 0.6 ? "rotulador" : "gruesa") : isHero ? (r() < 0.55 ? "mano" : r() < 0.5 ? "rotulador" : "gruesa") : (r() < 0.75 ? "mano" : "fina");
      out.push({
        id: uid(), start: r3(c.t), end: r3(Math.max(c.t + 0.6, ln.end)),
        text: caps ? c.text.toLocaleUpperCase("es") : c.text,
        font: fixed ?? mixed, size: r3(big), x: r3(Math.min(0.8, Math.max(0.2, x))), y: r3(yBand + (r() - 0.5) * 0.06),
        rot: Math.round((r() - 0.5) * (isHero ? 10 : 6)),
        color: "crema",
        band: chorus && isHero && li % 2 === 0 ? "senal" : "no",
        in: chorus && isHero ? "caida" : INS[Math.floor(r() * INS.length)],
        out: chorus && isHero ? "rompe" : r() < 0.7 ? "fundido" : "sube",
        pulse: chorus || isHero,
        wt: c.wt.map(r3),
      });
    });
  });
  return out;
}

/* ---------- añadir cosas en un instante ---------- */
export const newText = (t: number, p: VideoProject): VPText => ({
  id: uid(), start: r3(t), end: r3(Math.min(p.durationSec, t + beatLen(p) * 4)), text: "texto",
  font: "mano", size: 0.2, x: 0.5, y: 0.5, rot: 0, color: "crema", band: "no", in: "golpe", out: "fundido", pulse: false,
});
export const newIcon = (t: number, p: VideoProject, id = "corazon-roto"): VPIcon => ({
  id: uid(), start: r3(t), end: r3(Math.min(p.durationSec, t + beatLen(p) * 4)), src: { kind: "builtin", id },
  x: 0.85, y: 0.22, size: 0.28, rot: 0, anim: "aparece",
});
export const newClip = (t: number, p: VideoProject): VPClip => ({
  id: uid(), start: r3(t), end: r3(Math.min(p.durationSec, t + beatLen(p) * 16)), src: { kind: "gen", id: "pulso", tint: "senal" }, move: "fijo", dim: 0,
});
export const newMark = (t: number): VPMark => ({ id: uid(), t: r3(t), dur: 0.5, kind: "negro" });

/* Salpicar dibujos: uno en una esquina o abajo en cada línea de los
   estribillos (y uno de cada cuatro en el resto), sin cruzar la pantalla. */
const SPOTS = [[0.12, 0.18], [0.88, 0.18], [0.12, 0.82], [0.88, 0.82], [0.5, 0.86], [0.9, 0.5], [0.1, 0.5]];
export function generateIcons(song: Song, p: VideoProject, ids: string[], seed = p.seed): VPIcon[] {
  if (!ids.length) return [];
  const { lines } = sourceLines(song, p);
  const out: VPIcon[] = [];
  lines.forEach((ln, i) => {
    const r = rng(hash(seed, i, 77));
    if (!isChorus(ln.section) && i % 4) return;
    const [x, y] = SPOTS[Math.floor(r() * SPOTS.length)];
    const t = ln.times[Math.min(ln.times.length - 1, 1)] ?? ln.times[0];
    out.push({
      id: uid(), start: r3(t), end: r3(Math.min(ln.end, t + beatLen(p) * 6)),
      src: { kind: "builtin", id: ids[Math.floor(r() * ids.length)] },
      x, y, size: r3(0.18 + r() * 0.12), rot: Math.round((r() - 0.5) * 24),
      anim: r() < 0.6 ? "late" : "aparece",
    });
  });
  return out;
}
